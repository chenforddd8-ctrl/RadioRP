import type { Server, Socket } from 'socket.io';
import type { z } from 'zod';
import {
  TEMPO_MAX_FALA_MS,
  esqCanalRef,
  esqEncerrarEmergencia,
  esqEntrar,
  esqStatus,
  esqVazio,
  type AcessoVoz,
  type CanalAdmin,
  type CanalRadio,
  type Emergencia,
  type Eu,
  type EventosCliente,
  type EventosServidor,
  type Resposta,
  type Status,
  type Vez,
} from '@radio/shared';
import type { Contas } from './contas';
import { Erro, calcularAcessos, type Acesso, type Dados } from './dados';
import type { Midia } from './midia';
import { ControleVez } from './vez';

type Sock = Socket<EventosCliente, EventosServidor>;
interface Conexao {
  socket: Sock;
  token: string;
  eu: Eu;
  acessos: Map<number, Acesso>;
  principal: number | null;
  secundarios: number[];
}

const LIMITE_EMERGENCIA = { intervaloMs: 30_000, max: 3, janelaMs: 5 * 60_000 };

export class Radio {
  readonly vez: ControleVez;
  private conexoes = new Map<number, Conexao>();
  private status = new Map<number, Status>();
  private emergencias = new Map<number, Map<number, Emergencia>>();
  private acionamentos = new Map<number, number[]>();
  /** Salas de voz para as quais a pessoa recebeu acesso e das quais ainda pode precisar ser retirada. */
  private salas = new Map<number, Set<number>>();
  private canais: CanalAdmin[] = [];
  private envioMarcado = false;
  private relogios: NodeJS.Timeout[] = [];

  constructor(
    private io: Server<EventosCliente, EventosServidor>,
    private dados: Dados,
    private contas: Contas,
    private midia: Midia,
  ) {
    this.canais = dados.canais();
    this.vez = new ControleVez({
      mudou: (canalId) => this.enviarVez(canalId),
      perdeu: (canalId, uid, motivo) => this.conexoes.get(uid)?.socket.emit('vez:perdida', { canalId, motivo }),
      aviso: (canalId, uid) => this.conexoes.get(uid)?.socket.emit('vez:aviso', { canalId, restamMs: 10_000 }),
    });
    this.relogios.push(setInterval(() => this.vez.conferir(), 250));
    this.relogios.push(setInterval(() => this.conferirSessoes(), 60_000));
    io.use((socket, next) => {
      try {
        const { usuario } = contas.autenticar(this.tokenDe(socket));
        if (usuario.trocarSenha) throw new Erro(403, 'TROCAR_SENHA', 'Troque a senha temporária antes de usar o rádio.');
        next();
      } catch (e) {
        const erro = new Error(e instanceof Erro ? e.message : 'Não foi possível entrar no rádio.') as Error & { data?: unknown };
        erro.data = { codigo: e instanceof Erro ? e.codigo : 'ERRO' };
        next(erro);
      }
    });
    io.on('connection', (s) => this.conectar(s));
  }

  private tokenDe(socket: Socket): string | undefined {
    const t = socket.handshake.auth?.token;
    return typeof t === 'string' ? t : undefined;
  }

  fechar() {
    this.relogios.forEach(clearInterval);
  }
  online(usuarioId: number) {
    return this.conexoes.has(usuarioId);
  }

  // ------------------------------------------------------------ Conexão
  private conectar(socket: Sock) {
    const token = this.tokenDe(socket)!;
    let eu: Eu;
    try {
      // Confere de novo: algo pode ter mudado entre o aperto de mão e a conexão.
      eu = this.dados.eu(this.contas.autenticar(token).usuario);
    } catch {
      socket.disconnect(true);
      return;
    }
    const antiga = this.conexoes.get(eu.id);
    if (antiga) {
      this.vez.soltarTudo(eu.id, 'conexao');
      antiga.socket.emit('sessao:fim', { codigo: 'SUBSTITUIDA', motivo: 'Sua conta entrou no rádio em outra janela ou computador.' });
      antiga.socket.disconnect(true);
    }
    const c: Conexao = { socket, token, eu, acessos: calcularAcessos(eu, this.canais), principal: null, secundarios: [] };
    this.conexoes.set(eu.id, c);
    if (!this.status.has(eu.id)) this.status.set(eu.id, 'disponivel');

    // Limite geral de eventos por conexão, contra abuso.
    let creditos = 60;
    let ultimo = Date.now();
    socket.use((_e, next) => {
      const t = Date.now();
      creditos = Math.min(60, creditos + ((t - ultimo) / 1000) * 20);
      ultimo = t;
      if (creditos < 1) return; // descarta
      creditos--;
      next();
    });

    const tratar =
      <S extends z.ZodType, R extends object>(esquema: S, fn: (d: z.output<S>) => R | Promise<R>) =>
      async (dados: unknown, cb?: unknown) => {
        const responder = (r: Resposta<R>) => typeof cb === 'function' && cb(r);
        try {
          if (this.conexoes.get(eu.id) !== c) throw new Erro(401, 'SESSAO', 'Conexão encerrada.');
          const v = esquema.safeParse(dados);
          if (!v.success) throw new Erro(400, 'INVALIDO', v.error.issues[0]?.message ?? 'Dados inválidos.');
          responder({ ok: true, ...(await fn(v.data)) });
        } catch (e) {
          if (!(e instanceof Erro)) console.error(e);
          responder({
            ok: false,
            codigo: e instanceof Erro ? e.codigo : 'ERRO',
            erro: e instanceof Erro ? e.message : 'O servidor teve um problema. Tente de novo.',
          });
        }
      };

    socket.on('radio:entrar', tratar(esqEntrar, (d) => this.entrar(c, d.principal, d.secundarios)));
    socket.on('radio:ping', tratar(esqVazio, () => ({})));
    socket.on('vez:pedir', tratar(esqCanalRef, (d) => this.pedirVez(c, d.canalId)));
    socket.on('vez:soltar', tratar(esqCanalRef, (d) => (this.vez.soltar(d.canalId, c.eu.id), {})));
    socket.on('vez:viva', tratar(esqCanalRef, (d) => (this.vez.viva(d.canalId, c.eu.id), {})));
    socket.on(
      'status:mudar',
      tratar(esqStatus, (d) => {
        this.status.set(c.eu.id, d.status);
        this.enviarCanais();
        return {};
      }),
    );
    socket.on('emergencia:iniciar', tratar(esqCanalRef, (d) => this.iniciarEmergencia(c, d.canalId)));
    socket.on(
      'emergencia:encerrar',
      tratar(esqEncerrarEmergencia, (d) => this.encerrarEmergencia(c.eu, d.canalId, d.usuarioId)),
    );
    socket.on('disconnect', () => {
      if (this.conexoes.get(eu.id) !== c) return;
      this.conexoes.delete(eu.id);
      this.vez.soltarTudo(eu.id, 'conexao');
      this.enviarCanais();
    });

    socket.emit('eu', eu);
    this.enviarCanais();
  }

  private conferirSessoes() {
    for (const c of [...this.conexoes.values()]) {
      try {
        this.contas.autenticar(c.token);
      } catch (e) {
        this.derrubar(c.eu.id, e instanceof Erro ? e.codigo : 'SESSAO', e instanceof Error ? e.message : 'Sua sessão terminou.');
      }
    }
  }

  // ------------------------------------------------------------ Canais
  private async entrar(c: Conexao, principal: number | null, secundarios: number[]) {
    const sec = [...new Set(secundarios)].filter((x) => x !== principal);
    // Canais que deixaram de ser permitidos são ignorados, para a reconexão automática não travar.
    if (principal && !c.acessos.has(principal)) {
      if (!this.canais.some((x) => x.id === principal)) throw new Erro(404, 'NAO_ENCONTRADO', 'Este canal não existe mais.');
      throw new Erro(403, 'PROIBIDO', 'Você não tem permissão para entrar neste canal.');
    }
    const permitidos = sec.filter((x) => c.acessos.has(x));
    if (c.principal !== principal) this.vez.soltarTudo(c.eu.id, 'saiu');
    c.principal = principal;
    c.secundarios = permitidos;
    this.enviarCanais();

    const nome = `${c.eu.ident} ${c.eu.nomeRp}`;
    const lista = principal ? [principal, ...permitidos] : permitidos;
    const salas = this.salas.get(c.eu.id) ?? new Set();
    this.salas.set(c.eu.id, salas);
    const acessos = await Promise.all(
      lista.map(async (canalId): Promise<AcessoVoz> => {
        const falar = canalId === principal && c.acessos.get(canalId)!.falar;
        salas.add(canalId);
        return { canalId, url: this.midia.urlPublica, token: await this.midia.token(canalId, c.eu.id, nome, falar), podeFalar: falar };
      }),
    );
    // Se a permissão caiu enquanto o token era gerado, não entrega.
    return {
      principal: c.principal,
      secundarios: c.secundarios,
      acessos: acessos.filter((a) => c.acessos.has(a.canalId) && (!a.podeFalar || c.acessos.get(a.canalId)!.falar)),
    };
  }

  // ------------------------------------------------------------ Vez
  private pedirVez(c: Conexao, canalId: number) {
    if (c.principal !== canalId) throw new Erro(400, 'FORA_DO_CANAL', 'Você só pode falar no seu canal principal.');
    if (!c.acessos.get(canalId)?.falar) throw new Erro(403, 'SEM_FALA', 'Você só pode ouvir neste canal.');
    const emergencia = !!this.emergencias.get(canalId)?.has(c.eu.id);
    if (!this.vez.pedir(canalId, c.eu.id, emergencia)) throw new Erro(409, 'OCUPADO', 'Canal ocupado. Espere a pessoa terminar.');
    return { maxMs: TEMPO_MAX_FALA_MS };
  }

  // ------------------------------------------------------------ Emergência
  private iniciarEmergencia(c: Conexao, canalId: number) {
    if (c.principal !== canalId) throw new Erro(400, 'FORA_DO_CANAL', 'Entre em um canal antes de acionar a emergência.');
    if (!c.acessos.get(canalId)?.falar) throw new Erro(403, 'SEM_FALA', 'Você só pode ouvir neste canal.');
    const doCanal = this.emergencias.get(canalId) ?? new Map<number, Emergencia>();
    if (doCanal.has(c.eu.id)) return {};
    const agora = Date.now();
    const recentes = (this.acionamentos.get(c.eu.id) ?? []).filter((t) => agora - t < LIMITE_EMERGENCIA.janelaMs);
    const ultimo = recentes.at(-1) ?? 0;
    const espera =
      recentes.length >= LIMITE_EMERGENCIA.max
        ? recentes[0] + LIMITE_EMERGENCIA.janelaMs - agora
        : ultimo + LIMITE_EMERGENCIA.intervaloMs - agora;
    if (espera > 0)
      throw new Erro(429, 'ESPERE', `Emergência acionada há pouco. Aguarde ${Math.ceil(espera / 1000)} segundos para acionar de novo.`);
    this.acionamentos.set(c.eu.id, [...recentes, agora]);
    const pessoa: Emergencia = { ...this.dados.pessoa(c.eu), desde: agora };
    doCanal.set(c.eu.id, pessoa);
    this.emergencias.set(canalId, doCanal);
    if (this.vez.atual(canalId)?.usuarioId === c.eu.id) this.vez.pedir(canalId, c.eu.id, true);
    this.dados.registrar(c.eu, c.eu.corpId, 'Acionou emergência', this.nomeCanal(canalId));
    for (const o of this.conexoes.values()) if (this.estaNo(o, canalId)) o.socket.emit('emergencia', { canalId, pessoa });
    this.enviarCanais();
    return {};
  }

  private podeEncerrar(eu: Eu, canalId: number, em: Emergencia) {
    if (eu.id === em.id || eu.papel === 'geral') return true;
    if (eu.papel !== 'admin_corp' || !eu.corpId) return false;
    const canal = this.canais.find((x) => x.id === canalId);
    return em.corpId === eu.corpId || (!!canal && !canal.integrado && canal.corpIds[0] === eu.corpId);
  }
  private encerrarEmergencia(eu: Eu, canalId: number, usuarioId: number) {
    const em = this.emergencias.get(canalId)?.get(usuarioId);
    if (!em) return {};
    if (!this.podeEncerrar(eu, canalId, em))
      throw new Erro(403, 'PROIBIDO', 'Só quem acionou ou um administrador pode encerrar a emergência.');
    this.emergencias.get(canalId)!.delete(usuarioId);
    this.dados.registrar(eu, em.corpId, 'Encerrou emergência', `${em.ident} ${em.nomeRp}`, this.nomeCanal(canalId));
    this.enviarCanais();
    return {};
  }

  // ------------------------------------------------------------ Mudanças vindas dos painéis
  /**
   * Relê o banco e aplica na hora, para todos os conectados: quem perdeu acesso sai do canal,
   * quem perdeu a fala perde a vez. Chamado depois de toda alteração administrativa.
   */
  reconciliar() {
    this.canais = this.dados.canais();
    const existe = new Set(this.canais.map((c) => c.id));
    for (const id of [...this.emergencias.keys()]) if (!existe.has(id)) this.emergencias.delete(id);

    for (const c of [...this.conexoes.values()]) {
      try {
        const { usuario } = this.contas.autenticar(c.token);
        if (usuario.trocarSenha) throw new Erro(403, 'TROCAR_SENHA', 'Sua senha foi redefinida pelo administrador. Entre com a senha temporária.');
        c.eu = this.dados.eu(usuario);
      } catch (e) {
        this.derrubar(c.eu.id, e instanceof Erro ? e.codigo : 'SESSAO', e instanceof Error ? e.message : 'Sua sessão terminou.');
        continue;
      }
      const antes = c.acessos;
      c.acessos = calcularAcessos(c.eu, this.canais);
      let perdeu = false;
      for (const canalId of [...(this.salas.get(c.eu.id) ?? [])]) {
        const novo = c.acessos.get(canalId);
        if (!novo) {
          this.tirarDaSala(canalId, c.eu.id);
          this.vez.soltar(canalId, c.eu.id, 'permissao');
          if (c.principal === canalId) (c.principal = null), (perdeu = true);
          if (c.secundarios.includes(canalId)) (c.secundarios = c.secundarios.filter((x) => x !== canalId)), (perdeu = true);
        } else if (c.principal === canalId && novo.falar !== antes.get(canalId)?.falar) {
          if (!novo.falar) this.vez.soltar(canalId, c.eu.id, 'permissao');
          void this.midia.permitirFala(canalId, c.eu.id, novo.falar);
        }
      }
      c.socket.emit('eu', c.eu);
      if (perdeu)
        c.socket.emit('radio:acesso', {
          principal: c.principal,
          secundarios: c.secundarios,
          motivo: 'Seu acesso a um canal foi retirado pelo administrador.',
        });
    }
    // Pessoas desconectadas que perderam acesso também saem das salas de voz e das emergências.
    for (const [uid, salas] of [...this.salas]) {
      if (this.conexoes.has(uid)) continue;
      const u = this.dados.usuario(uid);
      const acessos = u ? calcularAcessos(this.dados.eu(u), this.canais) : new Map<number, Acesso>();
      for (const canalId of [...salas]) if (!acessos.has(canalId)) this.tirarDaSala(canalId, uid);
    }
    for (const [canalId, mapa] of this.emergencias)
      for (const uid of [...mapa.keys()]) {
        const u = this.dados.usuario(uid);
        if (!u || !calcularAcessos(this.dados.eu(u), this.canais).has(canalId)) mapa.delete(uid);
      }
    this.enviarCanais();
    this.io.emit('painel:mudou');
  }

  /** Encerra a sessão ao vivo de alguém e corta o áudio imediatamente. */
  derrubar(usuarioId: number, codigo: string, motivo: string) {
    this.vez.soltarTudo(usuarioId, 'permissao');
    for (const canalId of [...(this.salas.get(usuarioId) ?? [])]) this.tirarDaSala(canalId, usuarioId);
    const c = this.conexoes.get(usuarioId);
    if (!c) return;
    this.conexoes.delete(usuarioId);
    c.socket.emit('sessao:fim', { codigo, motivo });
    c.socket.disconnect(true);
    this.enviarCanais();
  }

  private tirarDaSala(canalId: number, usuarioId: number) {
    this.salas.get(usuarioId)?.delete(canalId);
    void this.midia.remover(canalId, usuarioId);
    // O token de voz vale 2 minutos. Repete a retirada até ele vencer, caso alguém tente reaproveitá-lo.
    for (const ms of [3_000, 15_000, 45_000, 125_000])
      setTimeout(() => {
        const u = this.dados.db.aberto ? this.dados.usuario(usuarioId) : null;
        if (this.dados.db.aberto && !(u && calcularAcessos(this.dados.eu(u), this.canais).has(canalId)))
          void this.midia.remover(canalId, usuarioId);
      }, ms).unref();
  }

  // ------------------------------------------------------------ Envio do estado
  private nomeCanal(id: number) {
    return this.canais.find((c) => c.id === id)?.nome ?? '';
  }
  private estaNo(c: Conexao, canalId: number) {
    return c.principal === canalId || c.secundarios.includes(canalId);
  }

  private vezDe(canalId: number): Vez | null {
    const d = this.vez.atual(canalId);
    const dono = d ? this.conexoes.get(d.usuarioId) : undefined;
    return d && dono ? { ...this.dados.pessoa(dono.eu), desde: d.desde, emergencia: d.emergencia } : null;
  }
  private enviarVez(canalId: number) {
    const vez = this.vezDe(canalId);
    for (const c of this.conexoes.values()) if (c.acessos.has(canalId)) c.socket.emit('vez', { canalId, vez });
  }

  /** Junta várias mudanças próximas em um envio só. */
  private enviarCanais() {
    if (this.envioMarcado) return;
    this.envioMarcado = true;
    setTimeout(() => this.enviar(), 40);
  }
  private enviar() {
    this.envioMarcado = false;
    if (!this.dados.db.aberto) return; // servidor encerrando
    const siglas = new Map(this.dados.corps().map((c) => [c.id, c.sigla]));
    const base = new Map<number, CanalRadio>();
    for (const canal of this.canais) {
      const membros = [...this.conexoes.values()]
        .filter((c) => this.estaNo(c, canal.id))
        .map((c) => ({
          ...this.dados.pessoa(c.eu),
          status: this.status.get(c.eu.id) ?? 'disponivel',
          secundario: c.principal !== canal.id,
        }))
        .sort((a, b) => Number(a.secundario) - Number(b.secundario) || a.ident.localeCompare(b.ident));
      base.set(canal.id, {
        id: canal.id,
        nome: canal.nome,
        integrado: canal.integrado,
        siglas: canal.corpIds.map((id) => siglas.get(id) ?? '?'),
        podeFalar: false,
        pessoas: membros.length,
        vez: this.vezDe(canal.id),
        emergencias: [...(this.emergencias.get(canal.id)?.values() ?? [])],
        membros,
      });
    }
    for (const c of this.conexoes.values()) {
      const lista: CanalRadio[] = [];
      for (const [id, acesso] of c.acessos) {
        const b = base.get(id);
        if (!b) continue;
        const dentro = this.estaNo(c, id);
        lista.push({
          ...b,
          podeFalar: acesso.falar,
          membros: dentro ? b.membros : [],
          emergencias: b.emergencias.map((e) => ({ ...e, podeEncerrar: this.podeEncerrar(c.eu, id, e) })),
        });
      }
      c.socket.emit('canais', lista);
    }
  }
}
