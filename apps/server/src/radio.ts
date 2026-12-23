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
  type Resposta,
  type Status,
  type Vez,
} from '@radio/shared';
import { lerVozNoServidor, vozParaApp } from '@radio/shared/conexao';
import type { Contas } from './contas';
import { Erro, calcularAcessos, type Acesso, type Dados } from './dados';
import { Linha, type Fio } from './linha';
import { ControleVez } from './vez';

interface Conexao {
  socket: Linha;
  token: string;
  eu: Eu;
  acessos: Map<number, Acesso>;
  principal: number | null;
  secundarios: number[];
}

/** O app dá sinal de vida a cada 3 s. Sem nada por este tempo, a conexão é dada como perdida. */
const SILENCIO_MS = 10_000;
const PRAZO_CONTA_MS = 6_000;
const LIMITE_EMERGENCIA = { intervaloMs: 30_000, max: 3, janelaMs: 5 * 60_000 };

export class Radio {
  readonly vez: ControleVez;
  private conexoes = new Map<number, Conexao>();
  private status = new Map<number, Status>();
  private emergencias = new Map<number, Map<number, Emergencia>>();
  private acionamentos = new Map<number, number[]>();
  /** Todas as linhas abertas, inclusive as que ainda não disseram de quem são. */
  private linhas = new Map<Linha, Conexao | null>();
  private canais: CanalAdmin[] = [];
  private envioMarcado = false;
  private relogio: ReturnType<typeof setInterval> | undefined;
  private voltas = 0;

  constructor(
    private dados: Dados,
    private contas: Contas,
  ) {
    this.canais = dados.canais();
    this.vez = new ControleVez({
      mudou: (canalId) => this.enviarVez(canalId),
      perdeu: (canalId, uid, motivo) => this.conexoes.get(uid)?.socket.emit('vez:perdida', { canalId, motivo }),
      aviso: (canalId, uid) => this.conexoes.get(uid)?.socket.emit('vez:aviso', { canalId, restamMs: 10_000 }),
    });
  }

  /** O relógio só anda com gente conectada: sem ninguém, o servidor dorme e não gasta o limite grátis. */
  private acertarRelogio() {
    if (this.linhas.size && !this.relogio) this.relogio = setInterval(() => this.tique(), 250);
    if (!this.linhas.size) {
      clearInterval(this.relogio);
      this.relogio = undefined;
    }
  }
  private tique() {
    this.vez.conferir();
    this.voltas++;
    if (this.voltas % 4 === 0) {
      const t = Date.now();
      for (const [l, c] of [...this.linhas]) if (t - l.visto > (c ? SILENCIO_MS : PRAZO_CONTA_MS)) (l.fechar(), this.saiu(l));
    }
    if (this.voltas % 240 === 0) this.conferirSessoes();
  }
  fechar() {
    for (const l of [...this.linhas.keys()]) (l.fechar(), this.saiu(l));
  }
  online(usuarioId: number) {
    return this.conexoes.has(usuarioId);
  }

  // ------------------------------------------------------------ Conexão
  /** Uma linha nova foi aberta. Quem chama repassa as mensagens e avisa quando ela fechar. */
  abrir(fio: Fio) {
    const l = new Linha(fio);
    this.linhas.set(l, null);
    this.acertarRelogio();
    return {
      receber: (d: string | Uint8Array) => {
        if (!l.aberta || !l.permitir(typeof d !== 'string')) return;
        const c = this.linhas.get(l);
        if (typeof d !== 'string') return void (c && this.voz(c, d));
        let m: unknown;
        try {
          m = d.length <= 16 * 1024 ? JSON.parse(d) : null;
        } catch {
          return;
        }
        if (!Array.isArray(m) || typeof m[0] !== 'string') return;
        if (c) void this.evento(c, m[0], m[1], m[2]);
        else if (m[0] === 'conta') this.conectar(l, typeof m[1]?.token === 'string' ? m[1].token : undefined);
      },
      fechou: () => {
        l.aberta = false;
        this.saiu(l);
      },
    };
  }

  private conectar(socket: Linha, token: string | undefined) {
    let eu: Eu;
    try {
      const { usuario } = this.contas.autenticar(token);
      if (usuario.trocarSenha) throw new Erro(403, 'TROCAR_SENHA', 'Troque a senha temporária antes de usar o rádio.');
      eu = this.dados.eu(usuario);
    } catch (e) {
      if (!(e instanceof Erro)) console.error(e);
      const d = e instanceof Erro ? { codigo: e.codigo, erro: e.message } : null;
      if (d) socket.bruto(JSON.stringify(['recusada', d]));
      socket.fechar();
      this.saiu(socket);
      return;
    }
    const antiga = this.conexoes.get(eu.id);
    if (antiga) {
      this.vez.soltarTudo(eu.id, 'conexao');
      antiga.socket.emit('sessao:fim', { codigo: 'SUBSTITUIDA', motivo: 'Sua conta entrou no rádio em outra janela ou computador.' });
      antiga.socket.fechar();
      this.linhas.delete(antiga.socket);
    }
    const c: Conexao = { socket, token: token!, eu, acessos: calcularAcessos(eu, this.canais), principal: null, secundarios: [] };
    this.conexoes.set(eu.id, c);
    this.linhas.set(socket, c);
    if (!this.status.has(eu.id)) this.status.set(eu.id, 'disponivel');

    socket.bruto('["pronto"]');
    socket.emit('eu', eu);
    this.enviarCanais();
  }

  private saiu(l: Linha) {
    const c = this.linhas.get(l);
    this.linhas.delete(l);
    this.acertarRelogio();
    if (!c || this.conexoes.get(c.eu.id) !== c) return;
    this.conexoes.delete(c.eu.id);
    this.vez.soltarTudo(c.eu.id, 'conexao');
    this.enviarCanais();
  }

  // ------------------------------------------------------------ Mensagens
  private eventos = {
    'radio:entrar': [esqEntrar, (c, d) => this.entrar(c, d.principal, d.secundarios)],
    'radio:ping': [esqVazio, () => ({})],
    'vez:pedir': [esqCanalRef, (c, d) => this.pedirVez(c, d.canalId)],
    'vez:soltar': [esqCanalRef, (c, d) => (this.vez.soltar(d.canalId, c.eu.id), {})],
    'vez:viva': [esqCanalRef, (c, d) => (this.vez.viva(d.canalId, c.eu.id), {})],
    'status:mudar': [
      esqStatus,
      (c, d) => {
        this.status.set(c.eu.id, d.status);
        this.enviarCanais();
        return {};
      },
    ],
    'emergencia:iniciar': [esqCanalRef, (c, d) => this.iniciarEmergencia(c, d.canalId)],
    'emergencia:encerrar': [esqEncerrarEmergencia, (c, d) => this.encerrarEmergencia(c.eu, d.canalId, d.usuarioId)],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } satisfies Record<string, [z.ZodType, (c: Conexao, d: any) => object]>;

  private evento(c: Conexao, nome: string, dados: unknown, pedido: unknown) {
    if (!Object.hasOwn(this.eventos, nome)) return;
    const [esquema, fn] = this.eventos[nome as keyof typeof this.eventos] as [z.ZodType, (c: Conexao, d: unknown) => object];
    let r: Resposta;
    try {
      const v = esquema.safeParse(dados);
      if (!v.success) throw new Erro(400, 'INVALIDO', v.error.issues[0]?.message ?? 'Dados inválidos.');
      r = { ok: true, ...fn(c, v.data) };
    } catch (e) {
      if (!(e instanceof Erro)) console.error(e);
      r = {
        ok: false,
        codigo: e instanceof Erro ? e.codigo : 'ERRO',
        erro: e instanceof Erro ? e.message : 'O servidor teve um problema. Tente de novo.',
      };
    }
    if (typeof pedido === 'number') c.socket.bruto(JSON.stringify(['#', pedido, r]));
  }

  /** Repassa a voz. Só passa a de quem está com a vez, e só para quem está no canal com permissão de ouvir. */
  private voz(c: Conexao, d: Uint8Array) {
    const v = lerVozNoServidor(d);
    if (!v || c.principal !== v.canalId || this.vez.atual(v.canalId)?.usuarioId !== c.eu.id || !c.acessos.get(v.canalId)?.falar) return;
    const pacote = vozParaApp(v.canalId, c.eu.id, v.marca, v.som);
    for (const o of this.conexoes.values()) if (o !== c && this.estaNo(o, v.canalId) && o.acessos.has(v.canalId)) o.socket.bruto(pacote);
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
  private entrar(c: Conexao, principal: number | null, secundarios: number[]) {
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

    const lista = principal ? [principal, ...permitidos] : permitidos;
    return {
      principal,
      secundarios: permitidos,
      acessos: lista.map((canalId): AcessoVoz => ({ canalId, podeFalar: canalId === principal && c.acessos.get(canalId)!.falar })),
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
      c.acessos = calcularAcessos(c.eu, this.canais);
      let perdeu = false;
      for (const canalId of c.principal ? [c.principal, ...c.secundarios] : c.secundarios) {
        const novo = c.acessos.get(canalId);
        if (!novo) {
          this.vez.soltar(canalId, c.eu.id, 'permissao');
          if (c.principal === canalId) (c.principal = null), (perdeu = true);
          if (c.secundarios.includes(canalId)) (c.secundarios = c.secundarios.filter((x) => x !== canalId)), (perdeu = true);
        } else if (!novo.falar) this.vez.soltar(canalId, c.eu.id, 'permissao');
      }
      c.socket.emit('eu', c.eu);
      if (perdeu)
        c.socket.emit('radio:acesso', {
          principal: c.principal,
          secundarios: c.secundarios,
          motivo: 'Seu acesso a um canal foi retirado pelo administrador.',
        });
    }
    for (const [canalId, mapa] of this.emergencias)
      for (const uid of [...mapa.keys()]) {
        const u = this.dados.usuario(uid);
        if (!u || !calcularAcessos(this.dados.eu(u), this.canais).has(canalId)) mapa.delete(uid);
      }
    this.enviarCanais();
    for (const c of this.conexoes.values()) c.socket.emit('painel:mudou');
  }

  /** Encerra a sessão ao vivo de alguém e corta o áudio imediatamente. */
  derrubar(usuarioId: number, codigo: string, motivo: string) {
    this.vez.soltarTudo(usuarioId, 'permissao');
    const c = this.conexoes.get(usuarioId);
    if (!c) return;
    this.conexoes.delete(usuarioId);
    c.socket.emit('sessao:fim', { codigo, motivo });
    c.socket.fechar();
    this.linhas.delete(c.socket);
    this.acertarRelogio();
    this.enviarCanais();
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
    if (!this.conexoes.size) return;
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
