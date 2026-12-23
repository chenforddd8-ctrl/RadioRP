import { ConnectionQuality } from 'livekit-client';
import { io, type Socket } from 'socket.io-client';
import { useSyncExternalStore } from 'react';
import {
  KEEPALIVE_MS,
  MAX_SECUNDARIOS,
  TEMPO_MAX_FALA_MS,
  type CanalRadio,
  type Eu,
  type EventosCliente,
  type EventosServidor,
  type MotivoFim,
  type Resposta,
  type Status,
} from '@radio/shared';
import type { Config, EstadoAtualizacao } from '../ponte';
import { Audio } from './audio';
import { Voz } from './voz';

export type EstadoRadio = 'LIVRE' | 'TRANSMITINDO' | 'RECEBENDO' | 'OCUPADO' | 'SEM CONEXÃO';
export interface Aviso {
  id: number;
  tipo: 'erro' | 'info' | 'ok';
  texto: string;
}
export interface Estado {
  fase: 'abrindo' | 'login' | 'trocarSenha' | 'semCorp' | 'dentro';
  config: Config;
  eu: Eu | null;
  canais: CanalRadio[];
  principal: number | null;
  secundarios: number[];
  ligado: boolean; // conexão com o servidor
  vozOk: boolean; // conexão de voz do canal principal
  entrando: boolean;
  tx: 'nada' | 'pedindo' | 'transmitindo' | 'ocupado';
  txDesde: number;
  avisoTempo: boolean;
  status: Status;
  semServidor: boolean; // abrindo o app sem conseguir falar com o servidor
  latencia: number | null;
  qualidade: ConnectionQuality;
  microfone: 'abrindo' | 'ok' | 'bloqueado' | 'ausente' | 'erro';
  avisos: Aviso[];
  atualizacao: EstadoAtualizacao;
  painel: number; // aumenta quando algo mudou nos painéis
  teclaGlobal: boolean;
}

export class ErroApi extends Error {
  constructor(
    readonly codigo: string,
    m: string,
  ) {
    super(m);
  }
}

/** Aceita "radio.exemplo.com", "https://..." ou um endereço local, e devolve no formato certo. */
export function normalizarServidor(texto: string): string {
  let t = texto.trim().replace(/\/+$/, '');
  if (!t) throw new ErroApi('SERVIDOR', 'Informe o endereço do servidor em "Configurações avançadas".');
  const semProtocolo = t.replace(/^https?:\/\//, '');
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(semProtocolo);
  if (!/^https?:\/\//.test(t)) t = (local ? 'http://' : 'https://') + t;
  if (t.startsWith('http://') && !local)
    throw new ErroApi('SERVIDOR', 'Este endereço não é seguro. Use um endereço que comece com https://.');
  try {
    return new URL(t).origin;
  } catch {
    throw new ErroApi('SERVIDOR', 'O endereço do servidor não é válido. Exemplo: https://radio.seudominio.com');
  }
}

const FIM: Record<MotivoFim, string> = {
  soltou: '',
  saiu: '',
  tempo: 'Limite de 60 segundos atingido. Solte e aperte de novo para continuar.',
  emergencia: 'Uma emergência assumiu o canal.',
  conexao: 'Sua transmissão foi encerrada por falha na conexão.',
  permissao: 'Você perdeu a permissão de falar neste canal.',
};

type Origem = 'tecla' | 'botao' | 'espaco';

class Central {
  private estado: Estado = {
    fase: 'abrindo',
    config: null as unknown as Config,
    eu: null,
    canais: [],
    principal: null,
    secundarios: [],
    ligado: false,
    vozOk: false,
    entrando: false,
    tx: 'nada',
    txDesde: 0,
    avisoTempo: false,
    status: 'disponivel',
    semServidor: false,
    latencia: null,
    qualidade: ConnectionQuality.Unknown,
    microfone: 'abrindo',
    avisos: [],
    atualizacao: { fase: 'nenhuma' },
    painel: 0,
    teclaGlobal: true,
  };
  private ouvintes = new Set<() => void>();
  private token: string | null = null;
  private socket: Socket<EventosServidor, EventosCliente> | null = null;
  readonly audio = new Audio();
  private voz = new Voz(this.audio, {
    mudou: () => this.vozMudou(),
    caiu: () => this.reentrar(1_000),
    detentor: (id) => this.canal(id)?.vez?.id ?? null,
  });

  ler = () => this.estado;
  assinar = (f: () => void) => (this.ouvintes.add(f), () => void this.ouvintes.delete(f));
  private set(n: Partial<Estado>) {
    this.estado = { ...this.estado, ...n };
    this.ouvintes.forEach((f) => f());
    const texto = this.estado.fase === 'dentro' ? estadoRadio(this.estado) : 'fora do rádio';
    if (texto !== this.ultimoTexto) window.radio.estado((this.ultimoTexto = texto), this.estado.tx === 'transmitindo');
  }
  private ultimoTexto = '';
  canal(id: number | null) {
    return this.estado.canais.find((c) => c.id === id);
  }

  // ---------------------------------------------------------------- Avisos na tela
  private proximo = 1;
  avisar(texto: string, tipo: Aviso['tipo'] = 'info') {
    if (!texto || this.estado.avisos.some((a) => a.texto === texto)) return;
    const id = this.proximo++;
    this.set({ avisos: [...this.estado.avisos.slice(-3), { id, tipo, texto }] });
    setTimeout(() => this.fecharAviso(id), tipo === 'erro' ? 8_000 : 5_000);
  }
  fecharAviso(id: number) {
    this.set({ avisos: this.estado.avisos.filter((a) => a.id !== id) });
  }

  // ---------------------------------------------------------------- Início e conta
  async iniciar() {
    const config = await window.radio.config.ler();
    this.set({ config: { ...config, servidor: config.servidor || window.radio.info.servidorPadrao } });
    this.aplicarAudio();
    window.radio.aoPtt((p) => (p ? this.apertar('tecla') : this.soltar('tecla')));
    window.radio.aoAtualizar((atualizacao) => this.set({ atualizacao }));
    this.audio.aoPerderMicrofone = () => void this.abrirMicrofone();
    navigator.mediaDevices.addEventListener('devicechange', () => {
      if (this.estado.fase !== 'dentro') return;
      void this.audio.definirSaida(this.estado.config.saida);
      if (!this.audio.microfonePronto) void this.abrirMicrofone();
    });
    void window.radio.teclaGlobalFunciona().then((teclaGlobal) => this.set({ teclaGlobal }));

    this.token = await window.radio.sessao.ler();
    if (!this.token) return this.set({ fase: 'login' });
    await this.retomar();
  }
  /** Volta com a sessão guardada. Sem internet, continua tentando em vez de pedir a senha. */
  private async retomar() {
    try {
      await this.definirEu(await this.api<Eu>('GET', '/api/eu'));
    } catch (e) {
      if (!this.token || this.estado.fase !== 'abrindo') return; // a sessão foi recusada e já voltou para o login
      if (e instanceof ErroApi && e.codigo === 'REDE') {
        this.set({ semServidor: true });
        setTimeout(() => this.estado.fase === 'abrindo' && void this.retomar(), 4_000);
        return;
      }
      this.irParaLogin();
      this.avisar((e as Error).message, 'erro');
    }
  }
  /** Sai da tela de espera para entrar com outra conta ou corrigir o endereço do servidor. */
  irParaLogin() {
    this.token = null;
    this.set({ fase: 'login', semServidor: false });
  }

  async api<T = unknown>(metodo: string, caminho: string, corpo?: unknown): Promise<T> {
    const base = normalizarServidor(this.estado.config.servidor);
    let r: Response;
    try {
      r = await fetch(base + caminho, {
        method: metodo,
        headers: {
          ...(corpo !== undefined && { 'content-type': 'application/json' }),
          ...(this.token && { authorization: `Bearer ${this.token}` }),
        },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new ErroApi('REDE', 'Não consegui falar com o servidor. Confira sua internet e o endereço em "Configurações avançadas".');
    }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) {
      const erro = new ErroApi(j?.codigo ?? 'ERRO', j?.erro ?? 'O endereço respondeu, mas não parece ser um servidor do Rádio RP.');
      if (r.status === 401 && this.token && ['SESSAO', 'SUSPENSO', 'CORP_INATIVA'].includes(erro.codigo)) await this.encerrar(erro.message);
      if (erro.codigo === 'TROCAR_SENHA') this.set({ fase: 'trocarSenha' });
      throw erro;
    }
    return j as T;
  }

  async entrar(d: { usuario: string; senha: string; manter: boolean }) {
    await this.iniciarSessao(await this.api('POST', '/api/entrar', d), d.manter);
  }
  async cadastrar(d: { codigo: string; usuario: string; senha: string; nomeRp: string; ident: string; manter: boolean }) {
    await this.iniciarSessao(await this.api('POST', '/api/cadastro', d), d.manter);
  }
  private async iniciarSessao(r: { token: string; eu: Eu }, manter: boolean) {
    this.token = r.token;
    if (manter) {
      if (!(await window.radio.sessao.gravar(r.token))) this.avisar('O Windows não permitiu guardar a sessão com segurança. Você precisará entrar de novo da próxima vez.');
    } else await window.radio.sessao.limpar();
    void this.configurar({ ultimoUsuario: r.eu.usuario });
    await this.definirEu(r.eu);
  }
  async definirEu(eu: Eu) {
    this.set({ eu, semServidor: false });
    if (eu.trocarSenha) return this.set({ fase: 'trocarSenha' });
    if (!eu.corpId && eu.papel !== 'geral') {
      this.desligar();
      return this.set({ fase: 'semCorp' });
    }
    if (this.estado.fase !== 'dentro') {
      this.set({ fase: 'dentro' });
      this.ligar();
      await this.abrirMicrofone();
    }
  }
  async sair() {
    this.desligar(); // antes de avisar o servidor, para a saída não parecer uma queda
    await this.api('POST', '/api/sair', {}).catch(() => {});
    await this.encerrar('');
  }
  private async encerrar(motivo: string) {
    this.token = null;
    this.desligar();
    this.audio.fecharMicrofone();
    this.set({ fase: 'login', eu: null, canais: [], principal: null, secundarios: [] });
    await window.radio.sessao.limpar();
    this.avisar(motivo, 'erro');
  }

  // ---------------------------------------------------------------- Conexão com o servidor
  private ligar() {
    this.desligar();
    const s: Socket<EventosServidor, EventosCliente> = io(normalizarServidor(this.estado.config.servidor), {
      auth: { token: this.token },
      transports: ['websocket'],
      forceNew: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4_000,
      timeout: 8_000,
    });
    this.socket = s;
    s.on('connect', () => {
      this.set({ ligado: true });
      const c = this.estado;
      // Primeira conexão usa os últimos canais guardados; reconexão volta aos mesmos.
      void this.entrarCanais(c.principal ?? c.config.ultimoPrincipal, c.principal ? c.secundarios : c.config.ultimosSecundarios, true);
    });
    s.on('disconnect', () => {
      this.cortar();
      this.set({ ligado: false, latencia: null });
    });
    s.on('connect_error', (e) => {
      const codigo = (e as Error & { data?: { codigo?: string } }).data?.codigo;
      this.set({ ligado: false });
      if (codigo === 'TROCAR_SENHA') {
        this.desligar();
        this.set({ fase: 'trocarSenha' });
      } else if (codigo) void this.encerrar(e.message);
      // O servidor recusou sem motivo definido: o Socket.IO não tenta sozinho neste caso.
      else if (!s.active) setTimeout(() => this.socket === s && s.connect(), 3_000);
    });
    s.on('eu', (eu) => void this.definirEu(eu));
    s.on('canais', (canais) => this.receberCanais(canais));
    s.on('vez', ({ canalId, vez }) => this.receberCanais(this.estado.canais.map((c) => (c.id === canalId ? { ...c, vez } : c))));
    s.on('vez:perdida', ({ canalId, motivo }) => {
      if (canalId !== this.estado.principal || this.estado.tx !== 'transmitindo') return;
      this.cortar();
      this.audio.tocar('ocupado');
      this.avisar(FIM[motivo], 'erro');
    });
    s.on('vez:aviso', () => {
      if (this.estado.tx !== 'transmitindo') return;
      this.set({ avisoTempo: true });
      this.audio.tocar('aviso');
    });
    s.on('emergencia', () => this.audio.tocar('emergencia'));
    s.on('radio:acesso', ({ principal, secundarios, motivo }) => {
      this.avisar(motivo, 'erro');
      if (principal !== this.estado.principal) this.cortar();
      void this.entrarCanais(principal, secundarios, true);
    });
    s.on('sessao:fim', ({ codigo, motivo }) => {
      if (codigo === 'TROCAR_SENHA') void this.encerrar(motivo);
      else if (codigo === 'SUBSTITUIDA') {
        // Não apaga a sessão guardada: a conta continua válida, só está aberta em outro lugar.
        this.desligar();
        this.audio.fecharMicrofone();
        this.token = null;
        this.set({ fase: 'login', canais: [], principal: null, secundarios: [] });
        this.avisar(motivo, 'erro');
      } else void this.encerrar(motivo);
    });
    s.on('painel:mudou', () => this.set({ painel: this.estado.painel + 1 }));
    this.relogio = setInterval(() => void this.medir(), 3_000);
  }
  private relogio: ReturnType<typeof setInterval> | undefined;
  private async medir() {
    const s = this.socket;
    if (!s?.connected) return;
    const t = performance.now();
    const ok = await s.timeout(4_000).emitWithAck('radio:ping', {}).then(() => true, () => false);
    if (ok) this.set({ latencia: Math.round(performance.now() - t) });
  }
  private desligar() {
    clearInterval(this.relogio);
    clearTimeout(this.repetir);
    this.cortar();
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    void this.voz.sairDeTudo();
    this.set({ ligado: false, vozOk: false, entrando: false });
  }

  private receberCanais(canais: CanalRadio[]) {
    const antes = this.estado.canais;
    const eu = this.estado.eu?.id;
    const meu = canais.flatMap((c) => c.membros).find((m) => m.id === eu);
    this.set({ canais, status: meu?.status ?? this.estado.status });
    for (const id of this.escutados()) {
      const vez = canais.find((c) => c.id === id)?.vez ?? null;
      const anterior = antes.find((c) => c.id === id)?.vez ?? null;
      this.audio.liberarVoz(id, vez && vez.id !== eu ? vez.id : null);
      if (vez && vez.id !== eu && vez.id !== anterior?.id) this.audio.tocar('recebendo');
      if (!vez && anterior && anterior.id !== eu) this.audio.tocar('fim');
    }
  }
  private escutados() {
    const { principal, secundarios } = this.estado;
    return principal ? [principal, ...secundarios] : secundarios;
  }

  // ---------------------------------------------------------------- Canais
  private pedidoCanais = 0;
  private repetir: ReturnType<typeof setTimeout> | undefined;
  /** Entra nos canais. Em caso de falha de rede, insiste até conseguir ou até o pedido mudar. */
  private async entrarCanais(principal: number | null, secundarios: number[], automatico = false): Promise<void> {
    const s = this.socket;
    if (!s?.connected) return;
    clearTimeout(this.repetir);
    const pedido = ++this.pedidoCanais;
    const atual = () => pedido === this.pedidoCanais && this.socket === s;
    if (principal !== this.estado.principal) this.cortar();
    this.set({ entrando: true });
    try {
      const r = await s.timeout(8_000).emitWithAck('radio:entrar', { principal, secundarios });
      if (!atual()) return;
      if (!r.ok) {
        if (!automatico) this.avisar(r.erro, 'erro');
        // O canal guardado não existe mais ou deixou de ser permitido: segue sem ele.
        if (automatico && principal) return await this.entrarCanais(null, secundarios, true);
        return;
      }
      this.set({ principal: r.principal, secundarios: r.secundarios });
      void this.configurar({ ultimoPrincipal: r.principal, ultimosSecundarios: r.secundarios });
      await this.voz.sincronizar(r.principal, r.acessos);
      if (!atual()) return;
      for (const id of this.escutados()) this.audio.definirVolumeCanal(id, this.estado.config.volumesCanais[id] ?? 100);
      this.receberCanais(this.estado.canais);
    } catch {
      if (atual()) this.reentrar(2_000);
    } finally {
      if (atual()) this.set({ entrando: false });
      this.vozMudou();
    }
  }
  private reentrar(ms: number) {
    clearTimeout(this.repetir);
    this.repetir = setTimeout(() => {
      if (this.socket?.connected) void this.entrarCanais(this.estado.principal, this.estado.secundarios, true);
    }, ms);
  }
  escolherPrincipal(id: number | null) {
    return this.entrarCanais(id, this.estado.secundarios.filter((x) => x !== id));
  }
  alternarSecundario(id: number) {
    const { secundarios, principal } = this.estado;
    if (id === principal) return;
    if (secundarios.includes(id)) return void this.entrarCanais(principal, secundarios.filter((x) => x !== id));
    if (secundarios.length >= MAX_SECUNDARIOS) return this.avisar(`Você pode escutar no máximo ${MAX_SECUNDARIOS} canais secundários. Desligue um deles antes.`, 'erro');
    void this.entrarCanais(principal, [...secundarios, id]);
  }
  volumeCanal(id: number, v: number) {
    this.audio.definirVolumeCanal(id, v);
    void this.configurar({ volumesCanais: { ...this.estado.config.volumesCanais, [id]: v } });
  }
  private vozMudou() {
    const p = this.estado.principal;
    const vozOk = !!p && this.voz.conectada(p);
    if (!vozOk && this.estado.tx !== 'nada' && this.estado.tx !== 'ocupado') this.cortar();
    this.set({ vozOk, qualidade: p ? this.voz.qualidade(p) : ConnectionQuality.Unknown });
  }

  // ---------------------------------------------------------------- PTT
  private origens = new Set<string>();
  private tentativa = 0;
  private batimento: ReturnType<typeof setInterval> | undefined;
  private limite: ReturnType<typeof setTimeout> | undefined;
  private ocupadoFim: ReturnType<typeof setTimeout> | undefined;

  apertar(origem: Origem) {
    const antes = this.origens.size;
    this.origens.add(origem);
    if (antes === 0) void this.pedirVez();
  }
  soltar(origem: Origem) {
    if (this.origens.delete(origem) && this.origens.size === 0) {
      const falava = this.estado.tx === 'transmitindo';
      this.cortar();
      if (falava) this.audio.tocar('fim');
    }
  }
  /** Fecha o microfone imediatamente e devolve a vez. Pode ser chamado a qualquer momento. */
  private cortar() {
    this.tentativa++;
    this.audio.transmitir(false);
    clearInterval(this.batimento);
    clearTimeout(this.limite);
    if (this.estado.tx === 'transmitindo' || this.estado.tx === 'pedindo') {
      if (this.estado.principal) this.socket?.emit('vez:soltar', { canalId: this.estado.principal });
      this.set({ tx: 'nada', avisoTempo: false });
    }
  }
  private recusar(texto = '') {
    this.audio.tocar('ocupado');
    this.avisar(texto, 'erro');
    clearTimeout(this.ocupadoFim);
    this.set({ tx: 'ocupado' });
    this.ocupadoFim = setTimeout(() => this.estado.tx === 'ocupado' && this.set({ tx: 'nada' }), 1_200);
  }
  private async pedirVez() {
    const { principal: canalId, fase, ligado, microfone } = this.estado;
    if (fase !== 'dentro') return;
    const s = this.socket;
    if (!canalId) return this.recusar('Entre em um canal antes de falar.');
    if (!s || !ligado) return this.recusar();
    if (!this.canal(canalId)?.podeFalar) return this.recusar('Você só pode ouvir neste canal.');
    if (microfone !== 'ok') return this.recusar('O microfone não está disponível. Veja em Configurações.');
    if (!this.voz.prontaParaFalar(canalId)) return this.recusar('A voz ainda está conectando. Tente em alguns segundos.');
    const minha = ++this.tentativa;
    clearTimeout(this.ocupadoFim);
    this.set({ tx: 'pedindo' });
    let r: Resposta<{ maxMs: number }>;
    try {
      r = await s.timeout(3_000).emitWithAck('vez:pedir', { canalId });
    } catch {
      r = { ok: false, codigo: 'REDE', erro: 'O servidor demorou a responder. Tente de novo.' };
    }
    if (minha !== this.tentativa) return; // soltou antes da resposta; cortar() já devolveu a vez
    if (!r.ok) {
      if (r.codigo === 'REDE') s.emit('vez:soltar', { canalId });
      return this.recusar(r.codigo === 'OCUPADO' ? '' : r.erro);
    }
    this.audio.transmitir(true);
    this.audio.tocar('inicio');
    this.set({ tx: 'transmitindo', txDesde: Date.now(), avisoTempo: false });
    this.batimento = setInterval(() => s.emit('vez:viva', { canalId }), KEEPALIVE_MS);
    // Última trava, caso o aviso do servidor não chegue.
    this.limite = setTimeout(() => this.cortar(), TEMPO_MAX_FALA_MS + 500);
  }

  // ---------------------------------------------------------------- Emergência e status
  private async pedir(p: Promise<Resposta> | undefined): Promise<boolean> {
    try {
      const r = await p;
      if (r?.ok) return true;
      this.avisar(r ? r.erro : 'Sem conexão com o servidor.', 'erro');
    } catch {
      this.avisar('O servidor não respondeu. Tente de novo.', 'erro');
    }
    return false;
  }
  emergencia() {
    const canalId = this.estado.principal;
    if (!canalId) return this.avisar('Entre em um canal antes de acionar a emergência.', 'erro');
    void this.pedir(this.socket?.timeout(5_000).emitWithAck('emergencia:iniciar', { canalId }));
  }
  encerrarEmergencia(canalId: number, usuarioId: number) {
    void this.pedir(this.socket?.timeout(5_000).emitWithAck('emergencia:encerrar', { canalId, usuarioId }));
  }
  mudarStatus(status: Status) {
    this.set({ status });
    void this.pedir(this.socket?.timeout(5_000).emitWithAck('status:mudar', { status }));
  }

  // ---------------------------------------------------------------- Configurações
  async configurar(n: Partial<Config>) {
    const antes = this.estado.config;
    this.set({ config: { ...antes, ...n } });
    const gravada = await window.radio.config.gravar(n);
    if ('ptt' in n) this.origens.delete('tecla');
    this.set({ config: { ...this.estado.config, ptt: gravada.ptt } });
    this.aplicarAudio();
    if (n.microfone !== undefined && n.microfone !== antes.microfone) await this.abrirMicrofone();
  }
  private saidaAtual: string | null = null;
  private efeitoAtual = '';
  private aplicarAudio() {
    const c = this.estado.config;
    this.audio.definirVolume(c.volume);
    this.audio.definirVolumeSons(c.volumeSons);
    const e = `${c.efeito}|${c.intensidade}`;
    if (e !== this.efeitoAtual) this.audio.definirEfeito(c.efeito, c.intensidade);
    this.efeitoAtual = e;
    if (c.saida !== this.saidaAtual) void this.audio.definirSaida((this.saidaAtual = c.saida));
  }
  async abrirMicrofone() {
    this.cortar();
    this.set({ microfone: 'abrindo' });
    try {
      await this.audio.abrirMicrofone(this.estado.config.microfone);
      this.set({ microfone: 'ok' });
    } catch (e) {
      const n = (e as Error).name;
      this.set({ microfone: n === 'NotAllowedError' ? 'bloqueado' : n === 'NotFoundError' ? 'ausente' : 'erro' });
    }
  }
}

export function estadoRadio(e: Estado): EstadoRadio {
  if (!e.ligado || (e.principal && !e.vozOk)) return 'SEM CONEXÃO';
  if (e.tx === 'transmitindo') return 'TRANSMITINDO';
  if (e.tx === 'ocupado') return 'OCUPADO';
  const vez = e.canais.find((c) => c.id === e.principal)?.vez;
  return vez && vez.id !== e.eu?.id ? 'RECEBENDO' : 'LIVRE';
}

export const central = new Central();
export const useCentral = () => useSyncExternalStore(central.assinar, central.ler);
