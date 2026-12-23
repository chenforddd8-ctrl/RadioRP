import type { CanalAdmin, Convite, Corporacao, Eu, CopiaBanco, Papel, Patente, Pessoa, Regra, Usuario } from '@radio/shared';
import type { Banco, Valor } from './db';

/** Erro previsto, com texto pronto para mostrar à pessoa. */
export class Erro extends Error {
  constructor(
    readonly status: number,
    readonly codigo: string,
    mensagem: string,
  ) {
    super(mensagem);
  }
}
export const proibido = (m = 'Você não tem permissão para fazer isso.') => new Erro(403, 'PROIBIDO', m);
export const naoAchei = (o: string) => new Erro(404, 'NAO_ENCONTRADO', `${o} não existe mais. Atualize a tela e tente de novo.`);
export const invalido = (m: string) => new Erro(400, 'INVALIDO', m);

interface LinhaUsuario {
  id: number;
  usuario: string;
  senha_hash: string;
  nome_rp: string;
  ident: string;
  papel: Papel;
  corp_id: number | null;
  patente_id: number | null;
  suspenso: number;
  trocar_senha: number;
}
interface LinhaCorp {
  id: number;
  nome: string;
  sigla: string;
  cor: string;
  logo: string | null;
  ativa: number;
  membros?: number;
}

/** Tabelas do backup, na ordem em que podem ser recriadas. Sessões e tentativas de login ficam de fora. */
const TABELAS = {
  corporacoes: ['id', 'nome', 'sigla', 'cor', 'logo', 'ativa', 'criada_em'],
  patentes: ['id', 'corp_id', 'nome', 'posicao'],
  usuarios: ['id', 'usuario', 'senha_hash', 'nome_rp', 'ident', 'papel', 'corp_id', 'patente_id', 'suspenso', 'trocar_senha', 'criado_em'],
  canais: ['id', 'nome', 'integrado', 'criado_em'],
  canal_corporacoes: ['canal_id', 'corp_id'],
  canal_permissoes: ['id', 'canal_id', 'corp_id', 'patente_id', 'usuario_id', 'ouvir', 'falar'],
  convites: ['id', 'codigo', 'corp_id', 'patente_id', 'limite_usos', 'usos', 'expira_em', 'revogado', 'criado_por', 'criado_em'],
  registro: ['id', 'em', 'autor_id', 'autor', 'corp_id', 'acao', 'alvo', 'detalhes'],
};

const usuarioDe = (l: LinhaUsuario): Usuario => ({
  id: l.id,
  usuario: l.usuario,
  nomeRp: l.nome_rp,
  ident: l.ident,
  papel: l.papel,
  corpId: l.corp_id,
  patenteId: l.patente_id,
  suspenso: !!l.suspenso,
  trocarSenha: !!l.trocar_senha,
});
const corpDe = (l: LinhaCorp): Corporacao => ({ ...l, ativa: !!l.ativa });

export class Dados {
  constructor(
    readonly db: Banco,
    private botLigado = false,
  ) {}

  usuario(id: number): Usuario | null {
    const l = this.db.um<LinhaUsuario>('SELECT * FROM usuarios WHERE id = ?', id);
    return l ? usuarioDe(l) : null;
  }
  senhaDe(usuario: string): { id: number; hash: string } | null {
    const l = this.db.um<LinhaUsuario>('SELECT * FROM usuarios WHERE usuario = ?', usuario);
    return l ? { id: l.id, hash: l.senha_hash } : null;
  }
  usuarios(corpId?: number): Usuario[] {
    const base = `SELECT u.* FROM usuarios u LEFT JOIN patentes p ON p.id = u.patente_id`;
    const ordem = `ORDER BY p.posicao IS NULL, p.posicao, u.ident`;
    return (
      corpId === undefined
        ? this.db.todos<LinhaUsuario>(`${base} ${ordem}`)
        : this.db.todos<LinhaUsuario>(`${base} WHERE u.corp_id = ? ${ordem}`, corpId)
    ).map(usuarioDe);
  }
  totalGeraisAtivos(): number {
    return this.db.um<{ n: number }>(`SELECT COUNT(*) n FROM usuarios WHERE papel = 'geral' AND suspenso = 0`)!.n;
  }

  corp(id: number): Corporacao | null {
    const l = this.db.um<LinhaCorp>('SELECT id, nome, sigla, cor, logo, ativa FROM corporacoes WHERE id = ?', id);
    return l ? corpDe(l) : null;
  }
  corps(): Corporacao[] {
    return this.db
      .todos<LinhaCorp>(
        `SELECT id, nome, sigla, cor, logo, ativa,
           (SELECT COUNT(*) FROM usuarios u WHERE u.corp_id = c.id) membros
         FROM corporacoes c ORDER BY nome`,
      )
      .map(corpDe);
  }

  patente(id: number): Patente | null {
    return this.db.um<Patente>('SELECT id, corp_id corpId, nome, posicao FROM patentes WHERE id = ?', id) ?? null;
  }
  patentes(corpId: number): Patente[] {
    return this.db.todos<Patente>(
      'SELECT id, corp_id corpId, nome, posicao FROM patentes WHERE corp_id = ? ORDER BY posicao, id',
      corpId,
    );
  }

  convites(corpId: number): Convite[] {
    return this.db
      .todos<Omit<Convite, 'revogado'> & { revogado: number }>(
        `SELECT id, codigo, corp_id corpId, patente_id patenteId, limite_usos limiteUsos, usos, expira_em expiraEm, revogado
         FROM convites WHERE corp_id = ? ORDER BY id DESC LIMIT 100`,
        corpId,
      )
      .map((c) => ({ ...c, revogado: !!c.revogado }));
  }

  canais(): CanalAdmin[] {
    const mapa = new Map<number, CanalAdmin>();
    for (const c of this.db.todos<{ id: number; nome: string; integrado: number }>(
      'SELECT id, nome, integrado FROM canais ORDER BY integrado, id',
    ))
      mapa.set(c.id, { id: c.id, nome: c.nome, integrado: !!c.integrado, corpIds: [], regras: [] });
    for (const c of this.db.todos<{ canal_id: number; corp_id: number }>('SELECT * FROM canal_corporacoes ORDER BY corp_id'))
      mapa.get(c.canal_id)!.corpIds.push(c.corp_id);
    for (const r of this.db.todos<{
      canal_id: number;
      corp_id: number;
      patente_id: number | null;
      usuario_id: number | null;
      ouvir: number;
      falar: number;
    }>('SELECT * FROM canal_permissoes ORDER BY id'))
      mapa.get(r.canal_id)!.regras.push({
        corpId: r.corp_id,
        patenteId: r.patente_id,
        usuarioId: r.usuario_id,
        ouvir: !!r.ouvir,
        falar: !!r.falar,
      });
    return [...mapa.values()];
  }
  canal(id: number): CanalAdmin | null {
    return this.canais().find((c) => c.id === id) ?? null;
  }
  gravarRegras(canalId: number, regras: Regra[]) {
    this.db.exec('DELETE FROM canal_permissoes WHERE canal_id = ?', canalId);
    for (const r of regras)
      this.db.exec(
        'INSERT INTO canal_permissoes (canal_id, corp_id, patente_id, usuario_id, ouvir, falar) VALUES (?,?,?,?,?,?)',
        canalId,
        r.corpId,
        r.patenteId,
        r.usuarioId,
        r.ouvir ? 1 : 0,
        r.falar ? 1 : 0,
      );
  }

  eu(u: Usuario): Eu {
    return {
      ...u,
      corp: u.corpId ? this.corp(u.corpId) : null,
      patente: u.patenteId ? (this.patente(u.patenteId)?.nome ?? null) : null,
      fichas: this.botLigado && podeFichas(u),
    };
  }
  pessoa(e: Eu): Pessoa {
    return {
      id: e.id,
      nomeRp: e.nomeRp,
      ident: e.ident,
      patente: e.patente ?? (e.papel === 'geral' && !e.corp ? 'Administração' : null),
      corpId: e.corpId,
      corpSigla: e.corp?.sigla ?? null,
      corpCor: e.corp?.cor ?? null,
    };
  }

  exportar(): CopiaBanco {
    const tabelas: CopiaBanco['tabelas'] = {};
    for (const [t, colunas] of Object.entries(TABELAS)) tabelas[t] = this.db.todos(`SELECT ${colunas.join(', ')} FROM ${t} ORDER BY rowid DESC LIMIT 20000`);
    return { formato: 'radio-rp', versao: this.db.versao, em: Date.now(), tabelas };
  }
  /** Troca tudo pelo conteúdo do backup. Ou entra inteiro, ou nada muda. Todos precisam entrar de novo. */
  importar(c: CopiaBanco) {
    if (c.versao > this.db.versao) throw invalido('Este backup é de uma versão mais nova do servidor. Atualize o servidor antes.');
    try {
      this.db.transacao(() => {
        this.db.exec('DELETE FROM sessoes');
        for (const t of Object.keys(TABELAS).reverse()) this.db.exec(`DELETE FROM ${t}`);
        for (const [t, colunas] of Object.entries(TABELAS)) {
          const sql = `INSERT INTO ${t} (${colunas.join(', ')}) VALUES (${colunas.map(() => '?').join(',')})`;
          for (const linha of c.tabelas[t] ?? []) this.db.exec(sql, ...colunas.map((k): Valor => linha[k] ?? null));
        }
        if (!this.totalGeraisAtivos()) throw invalido('Este backup não tem nenhum Administrador Geral ativo.');
      });
    } catch (e) {
      if (e instanceof Erro) throw e;
      throw invalido('Este arquivo de backup está danificado. Nada foi alterado.');
    }
  }

  registrar(autor: Usuario | null, corpId: number | null, acao: string, alvo = '', detalhes = '') {
    this.db.exec(
      'INSERT INTO registro (em, autor_id, autor, corp_id, acao, alvo, detalhes) VALUES (?,?,?,?,?,?,?)',
      Date.now(),
      autor?.id ?? null,
      autor ? `${autor.ident} ${autor.nomeRp}` : 'Servidor',
      corpId,
      acao,
      alvo,
      detalhes,
    );
  }
}

export interface Acesso {
  falar: boolean;
}

/**
 * Decide quais canais a pessoa pode ouvir e em quais pode falar.
 * A regra mais específica vence: pessoa > patente > corporação. Sem regra, não entra.
 */
export function calcularAcessos(eu: Eu, canais: CanalAdmin[]): Map<number, Acesso> {
  const r = new Map<number, Acesso>();
  if (eu.suspenso || eu.trocarSenha) return r;
  if (eu.papel === 'geral') {
    for (const c of canais) r.set(c.id, { falar: true });
    return r;
  }
  if (!eu.corpId || !eu.corp?.ativa) return r;
  for (const c of canais) {
    if (!c.corpIds.includes(eu.corpId)) continue;
    if (eu.papel === 'admin_corp' && !c.integrado) {
      r.set(c.id, { falar: true });
      continue;
    }
    const regras = c.regras.filter((x) => x.corpId === eu.corpId);
    const regra =
      regras.find((x) => x.usuarioId === eu.id) ??
      (eu.patenteId ? regras.find((x) => x.patenteId === eu.patenteId) : undefined) ??
      regras.find((x) => !x.usuarioId && !x.patenteId);
    if (regra?.ouvir) r.set(c.id, { falar: regra.falar });
  }
  return r;
}

/** Fichas, prisões e multas: qualquer membro de qualquer corporação, por escolha do dono do servidor. */
export const podeFichas = (u: Usuario) => u.papel === 'geral' || !!u.corpId;

/** Só o Administrador Geral ou o administrador da própria corporação passam daqui. */
export function exigirCorp(ator: Usuario, corpId: number) {
  if (ator.papel === 'geral') return;
  if (ator.papel === 'admin_corp' && ator.corpId === corpId) return;
  throw proibido('Você só pode administrar a sua própria corporação.');
}
export function exigirGeral(ator: Usuario) {
  if (ator.papel !== 'geral') throw proibido('Somente o Administrador Geral pode fazer isso.');
}
