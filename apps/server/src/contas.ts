import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Usuario } from '@radio/shared';
import type { Banco } from './db';
import { Dados, Erro, invalido } from './dados';
import { conferirSenha, gerarHash } from './senha';

const DIA = 86_400_000;
const DURACAO_MANTER = 30 * DIA;
const DURACAO_CURTA = DIA;

let hashFalso: string | null = null;

const resumo = (token: string) => createHash('sha256').update(token).digest('hex');

// Sem 0/O e 1/I/L, para não confundir quem digita.
const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const codigoAleatorio = (n: number) =>
  Array.from({ length: n }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
export const codigoConvite = () => `${codigoAleatorio(4)}-${codigoAleatorio(4)}-${codigoAleatorio(4)}`;

/** Conta falhas por chave e bloqueia por um tempo. Fica no banco, para valer mesmo se o servidor reiniciar. */
export class Limitador {
  constructor(
    private db: Banco,
    private nome: string,
    private max: number,
    private janelaMs: number,
  ) {}
  private ler(chave: string) {
    return this.db.um<{ n: number; ate: number }>('SELECT n, ate FROM tentativas WHERE chave = ? AND ate > ?', `${this.nome}|${chave}`, Date.now());
  }
  verificar(chave: string) {
    const r = this.ler(chave);
    if (r && r.n >= this.max) {
      const min = Math.max(1, Math.ceil((r.ate - Date.now()) / 60_000));
      throw new Erro(429, 'MUITAS_TENTATIVAS', `Muitas tentativas. Aguarde ${min} min e tente de novo.`);
    }
  }
  falhou(chave: string) {
    const agora = Date.now();
    const r = this.ler(chave);
    if (!r) this.db.exec('DELETE FROM tentativas WHERE ate <= ?', agora);
    this.db.exec('INSERT OR REPLACE INTO tentativas (chave, n, ate) VALUES (?,?,?)', `${this.nome}|${chave}`, (r?.n ?? 0) + 1, r?.ate ?? agora + this.janelaMs);
  }
  limpar(chave: string) {
    this.db.exec('DELETE FROM tentativas WHERE chave = ?', `${this.nome}|${chave}`);
  }
}

export class Contas {
  private porConta: Limitador;
  private porIp: Limitador;
  private cadastros: Limitador;
  private dono: Limitador;

  constructor(
    private dados: Dados,
    private codigoAdmin: string,
  ) {
    this.porConta = new Limitador(dados.db, 'conta', 5, 15 * 60_000);
    this.porIp = new Limitador(dados.db, 'ip', 40, 15 * 60_000);
    this.cadastros = new Limitador(dados.db, 'cadastro', 20, 60 * 60_000);
    this.dono = new Limitador(dados.db, 'dono', 5, 15 * 60_000);
  }

  /**
   * Cria (ou recupera a senha de) um Administrador Geral. Exige o CODIGO_ADMIN, que só quem
   * controla o servidor na Cloudflare conhece. Sem esse segredo definido, a função fica desligada.
   */
  async criarGeral(d: { codigo: string; usuario: string; senha: string; nomeRp: string; ident: string }, ip: string) {
    if (this.codigoAdmin.length < 12)
      throw new Erro(403, 'DESLIGADO', 'Defina o segredo CODIGO_ADMIN na Cloudflare, com 12 caracteres ou mais, e tente de novo.');
    this.dono.verificar(ip);
    this.dono.falhou(ip);
    const b = (s: string) => createHash('sha256').update(s).digest();
    if (!timingSafeEqual(b(d.codigo), b(this.codigoAdmin))) throw new Erro(403, 'CODIGO', 'O código do servidor está incorreto.');
    this.dono.limpar(ip);
    const h = gerarHash(d.senha);
    const db = this.dados.db;
    const c = this.dados.senhaDe(d.usuario);
    const existente = c && this.dados.usuario(c.id);
    if (existente && existente.papel !== 'geral') throw new Erro(409, 'USUARIO_EM_USO', 'Este nome de usuário já existe. Escolha outro.');
    if (existente) {
      db.exec('UPDATE usuarios SET senha_hash = ?, trocar_senha = 0, suspenso = 0 WHERE id = ?', h, existente.id);
      this.encerrarSessoes(existente.id);
      this.dados.registrar(null, null, 'Recuperou a conta do Administrador Geral', `${existente.ident} ${existente.nomeRp}`);
    } else {
      db.exec(
        `INSERT INTO usuarios (usuario, senha_hash, nome_rp, ident, papel, criado_em) VALUES (?,?,?,?,'geral',?)`,
        d.usuario, h, d.nomeRp, d.ident, Date.now(),
      );
      this.dados.registrar(null, null, 'Criou Administrador Geral', `${d.ident} ${d.nomeRp}`);
    }
    const u = this.dados.usuario(this.dados.senhaDe(d.usuario)!.id)!;
    return { token: this.criarSessao(u.id, false), usuario: u };
  }

  criarSessao(usuarioId: number, manter: boolean): string {
    const token = randomBytes(32).toString('base64url');
    const agora = Date.now();
    this.dados.db.exec('DELETE FROM sessoes WHERE expira_em < ?', agora);
    this.dados.db.exec(
      'INSERT INTO sessoes (usuario_id, token_hash, manter, criada_em, expira_em) VALUES (?,?,?,?,?)',
      usuarioId,
      resumo(token),
      manter ? 1 : 0,
      agora,
      agora + (manter ? DURACAO_MANTER : DURACAO_CURTA),
    );
    return token;
  }

  /** Confere o token e renova o prazo enquanto a pessoa usa o app. */
  autenticar(token: string | undefined): { usuario: Usuario; sessaoId: number } {
    const s = token
      ? this.dados.db.um<{ id: number; usuario_id: number; manter: number; expira_em: number }>(
          'SELECT id, usuario_id, manter, expira_em FROM sessoes WHERE token_hash = ?',
          resumo(token),
        )
      : undefined;
    const agora = Date.now();
    const u = s && s.expira_em > agora ? this.dados.usuario(s.usuario_id) : null;
    if (!s || !u) throw new Erro(401, 'SESSAO', 'Sua sessão terminou. Entre de novo.');
    this.exigirAtiva(u);
    const prazo = agora + (s.manter ? DURACAO_MANTER : DURACAO_CURTA);
    if (prazo - s.expira_em > 10 * 60_000) this.dados.db.exec('UPDATE sessoes SET expira_em = ? WHERE id = ?', prazo, s.id);
    return { usuario: u, sessaoId: s.id };
  }

  private exigirAtiva(u: Usuario) {
    if (u.suspenso) throw new Erro(401, 'SUSPENSO', 'Sua conta está suspensa. Fale com o administrador da sua corporação.');
    if (u.papel !== 'geral' && u.corpId && !this.dados.corp(u.corpId)?.ativa)
      throw new Erro(401, 'CORP_INATIVA', 'Sua corporação está desativada. Fale com o Administrador Geral.');
  }

  async entrar(usuario: string, senha: string, manter: boolean, ip: string) {
    const chave = `${ip}|${usuario}`;
    this.porConta.verificar(chave);
    this.porIp.verificar(ip);
    // A tentativa conta antes da conferência, para que pedidos simultâneos não furem o limite.
    this.porConta.falhou(chave);
    this.porIp.falhou(ip);
    const c = this.dados.senhaDe(usuario);
    hashFalso ??= gerarHash(randomBytes(16).toString('hex'));
    const certo = conferirSenha(c?.hash ?? hashFalso, senha);
    if (!c || !certo)
      throw new Erro(401, 'LOGIN', 'Usuário ou senha incorretos. Confira se o Caps Lock está ligado e tente de novo.');
    this.porConta.limpar(chave);
    const u = this.dados.usuario(c.id)!;
    this.exigirAtiva(u);
    return { token: this.criarSessao(u.id, manter), usuario: u };
  }

  /** Consome um uso do convite. Chame sempre dentro de uma transação. */
  private consumirConvite(codigo: string) {
    const c = this.dados.db.um<{
      id: number;
      corp_id: number;
      patente_id: number | null;
      limite_usos: number;
      usos: number;
      expira_em: number;
      revogado: number;
    }>('SELECT * FROM convites WHERE codigo = ?', codigo);
    const pede = 'Peça um novo ao administrador da corporação.';
    if (!c) throw new Erro(400, 'CONVITE', 'Código de convite não encontrado. Confira se digitou tudo certo.');
    if (c.revogado) throw new Erro(400, 'CONVITE', `Este convite foi cancelado. ${pede}`);
    if (c.expira_em <= Date.now()) throw new Erro(400, 'CONVITE', `Este convite venceu. ${pede}`);
    if (c.usos >= c.limite_usos) throw new Erro(400, 'CONVITE', `Este convite já atingiu o limite de usos. ${pede}`);
    if (!this.dados.corp(c.corp_id)?.ativa) throw new Erro(400, 'CONVITE', 'Esta corporação está desativada.');
    this.dados.db.exec('UPDATE convites SET usos = usos + 1 WHERE id = ?', c.id);
    return c;
  }

  async cadastrar(
    d: { codigo: string; usuario: string; senha: string; nomeRp: string; ident: string; manter: boolean },
    ip: string,
  ) {
    this.cadastros.verificar(ip);
    this.cadastros.falhou(ip);
    const h = gerarHash(d.senha);
    const id = this.dados.db.transacao(() => {
      const c = this.consumirConvite(d.codigo);
      this.exigirLivres(d.usuario, d.ident, c.corp_id);
      const id = this.dados.db.inserir(
        `INSERT INTO usuarios (usuario, senha_hash, nome_rp, ident, papel, corp_id, patente_id, criado_em)
         VALUES (?,?,?,?,'membro',?,?,?)`,
        d.usuario,
        h,
        d.nomeRp,
        d.ident,
        c.corp_id,
        c.patente_id,
        Date.now(),
      );
      const u = this.dados.usuario(id)!;
      this.dados.registrar(u, c.corp_id, 'Entrou com convite', `${d.ident} ${d.nomeRp}`, `Código ${d.codigo}`);
      return id;
    });
    return { token: this.criarSessao(id, d.manter), usuario: this.dados.usuario(id)! };
  }

  usarConvite(u: Usuario, codigo: string, ident: string | undefined, ip: string) {
    if (u.corpId) throw invalido('Você já pertence a uma corporação. Peça para sair dela antes de usar outro convite.');
    this.cadastros.verificar(ip);
    this.cadastros.falhou(ip);
    this.dados.db.transacao(() => {
      const c = this.consumirConvite(codigo);
      const novo = ident ?? u.ident;
      this.exigirLivres(null, novo, c.corp_id, u.id);
      this.dados.db.exec('UPDATE usuarios SET corp_id = ?, patente_id = ?, ident = ? WHERE id = ?', c.corp_id, c.patente_id, novo, u.id);
      this.dados.registrar(u, c.corp_id, 'Entrou com convite', `${novo} ${u.nomeRp}`, `Código ${codigo}`);
    });
  }

  exigirLivres(usuario: string | null, ident: string | null, corpId: number | null, menosId = 0) {
    if (usuario && this.dados.db.um('SELECT 1 FROM usuarios WHERE usuario = ? AND id <> ?', usuario, menosId))
      throw new Erro(409, 'USUARIO_EM_USO', 'Este nome de usuário já existe. Escolha outro.');
    if (
      ident &&
      corpId &&
      this.dados.db.um('SELECT 1 FROM usuarios WHERE ident = ? AND corp_id = ? AND id <> ?', ident, corpId, menosId)
    )
      throw new Erro(409, 'IDENT_EM_USO', `A identificação ${ident} já é usada nesta corporação. Escolha outra.`);
  }

  async trocarSenha(u: Usuario, sessaoId: number, atual: string, nova: string, ip: string) {
    const chave = `${ip}|senha|${u.id}`;
    this.porConta.verificar(chave);
    this.porConta.falhou(chave);
    if (!conferirSenha(this.dados.senhaDe(u.usuario)!.hash, atual))
      throw new Erro(400, 'SENHA_ATUAL', 'A senha atual está incorreta.');
    if (atual === nova) throw invalido('A nova senha precisa ser diferente da atual.');
    this.porConta.limpar(chave);
    const h = gerarHash(nova);
    this.dados.db.exec('UPDATE usuarios SET senha_hash = ?, trocar_senha = 0 WHERE id = ?', h, u.id);
    this.dados.db.exec('DELETE FROM sessoes WHERE usuario_id = ? AND id <> ?', u.id, sessaoId);
    this.dados.registrar(u, u.corpId, 'Trocou a própria senha', `${u.ident} ${u.nomeRp}`);
  }

  encerrarSessoes(usuarioId: number) {
    this.dados.db.exec('DELETE FROM sessoes WHERE usuario_id = ?', usuarioId);
  }
}
