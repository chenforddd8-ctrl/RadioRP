/**
 * A linha entre o app e o servidor: um WebSocket só, com eventos em JSON e voz em binário.
 * Eventos: ["nome", dados, nº do pedido?]. Respostas: ["#", nº, resposta].
 * Voz para o servidor:  [1, marca, canal u32, som…]. Voz para o app: [1, marca, canal u32, pessoa u32, som…].
 */
import type { EventosCliente, EventosServidor, Resposta } from './index';

/** Marca o primeiro pedaço de uma fala, para quem ouve começar do zero. */
export const VOZ_INICIO = 1;
export const VOZ_MAX_BYTES = 1_500;
const CABECALHO_IDA = 6;
const CABECALHO_VOLTA = 10;

export function vozParaServidor(canalId: number, marca: number, som: Uint8Array): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(CABECALHO_IDA + som.length);
  const d = new DataView(b.buffer);
  b[0] = 1;
  b[1] = marca;
  d.setUint32(2, canalId, true);
  b.set(som, CABECALHO_IDA);
  return b;
}
export function lerVozNoServidor(b: Uint8Array) {
  if (b.length <= CABECALHO_IDA || b.length > VOZ_MAX_BYTES + CABECALHO_IDA || b[0] !== 1) return null;
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { marca: b[1], canalId: d.getUint32(2, true), som: b.subarray(CABECALHO_IDA) };
}
export function vozParaApp(canalId: number, usuarioId: number, marca: number, som: Uint8Array): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(CABECALHO_VOLTA + som.length);
  const d = new DataView(b.buffer);
  b[0] = 1;
  b[1] = marca;
  d.setUint32(2, canalId, true);
  d.setUint32(6, usuarioId, true);
  b.set(som, CABECALHO_VOLTA);
  return b;
}
export interface PacoteVoz {
  canalId: number;
  usuarioId: number;
  inicio: boolean;
  som: Uint8Array;
}
function lerVozNoApp(b: Uint8Array): PacoteVoz | null {
  if (b.length <= CABECALHO_VOLTA || b[0] !== 1) return null;
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { canalId: d.getUint32(2, true), usuarioId: d.getUint32(6, true), inicio: !!(b[1] & VOZ_INICIO), som: b.subarray(CABECALHO_VOLTA) };
}

type Dados<F> = F extends (d: infer D, ...r: never[]) => void ? D : never;
type RespostaDe<F> = F extends (d: never, cb: (r: infer R) => void) => void ? R : Resposta;
/** Eventos da própria linha, além dos que o servidor manda. */
interface EventosLinha {
  connect: () => void;
  disconnect: () => void;
  /** O servidor respondeu, mas não aceitou a conta. */
  recusada: (d: { codigo: string; erro: string }) => void;
  voz: (p: PacoteVoz) => void;
}
type Todos = EventosServidor & EventosLinha;

export class Conexao {
  connected = false;
  private ws: WebSocket | null = null;
  private encerrada = false;
  private espera = 500;
  private relogio: ReturnType<typeof setTimeout> | undefined;
  private proximo = 1;
  private pendentes = new Map<number, { ok: (r: never) => void; erro: (e: Error) => void; t: ReturnType<typeof setTimeout> }>();
  private ouvintes = new Map<string, ((d: never) => void)[]>();

  constructor(
    private url: string,
    private token: string,
    private op: { reconectar: boolean } = { reconectar: true },
  ) {
    queueMicrotask(() => this.abrir());
  }

  on<E extends keyof Todos>(evento: E, f: Todos[E]) {
    this.ouvintes.set(evento, [...(this.ouvintes.get(evento) ?? []), f as (d: never) => void]);
    return this;
  }
  removeAllListeners() {
    this.ouvintes.clear();
  }
  private avisar(evento: string, dados?: unknown) {
    for (const f of this.ouvintes.get(evento) ?? []) f(dados as never);
  }

  private abrir() {
    if (this.encerrada) return;
    const ws = new WebSocket(`${this.url.replace(/^http/, 'ws')}/radio`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    // Conexão que não completa em 8 s é abandonada.
    this.relogio = setTimeout(() => this.caiu(ws), 8_000);
    // O token vai na primeira mensagem, e não no endereço, para nunca aparecer em registros de acesso.
    ws.onopen = () => ws.send(JSON.stringify(['conta', { token: this.token }]));
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => this.ws === ws && this.receber(ws, e.data);
    ws.onclose = () => this.caiu(ws);
    ws.onerror = () => {}; // sempre vem seguido de onclose
  }

  private receber(ws: WebSocket, d: string | ArrayBuffer) {
    if (typeof d !== 'string') {
      const p = lerVozNoApp(new Uint8Array(d));
      if (p) this.avisar('voz', p);
      return;
    }
    const [evento, dados, resposta] = JSON.parse(d) as [string, unknown, unknown];
    if (evento === '#') {
      const p = this.pendentes.get(dados as number);
      if (!p) return;
      this.pendentes.delete(dados as number);
      clearTimeout(p.t);
      p.ok(resposta as never);
    } else if (evento === 'pronto') {
      clearTimeout(this.relogio);
      this.espera = 500;
      this.connected = true;
      this.avisar('connect');
    } else if (evento === 'recusada') {
      this.encerrada = true;
      this.avisar('recusada', dados);
      this.caiu(ws);
    } else this.avisar(evento, dados);
  }

  private caiu(ws: WebSocket) {
    if (this.ws !== ws) return;
    this.ws = null;
    clearTimeout(this.relogio);
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    for (const p of this.pendentes.values()) (clearTimeout(p.t), p.erro(new Error('A conexão caiu.')));
    this.pendentes.clear();
    this.connected = false;
    if (!this.encerrada && this.op.reconectar) {
      // Um pouco de sorteio evita que todo mundo volte no mesmo instante.
      this.relogio = setTimeout(() => this.abrir(), this.espera * (0.75 + Math.random() * 0.5));
      this.espera = Math.min(4_000, this.espera * 2);
    }
    this.avisar('disconnect');
  }
  /** A linha parou de responder: derruba e tenta de novo, sem esperar o sistema perceber. */
  reiniciar() {
    if (this.ws) this.caiu(this.ws);
  }
  disconnect() {
    this.encerrada = true;
    clearTimeout(this.relogio);
    if (this.ws) this.caiu(this.ws);
  }

  emit<E extends keyof EventosCliente>(evento: E, dados: Dados<EventosCliente[E]>) {
    if (this.connected) this.ws!.send(JSON.stringify([evento, dados]));
  }
  emitWithAck<E extends keyof EventosCliente>(evento: E, dados: Dados<EventosCliente[E]>, limiteMs = 8_000): Promise<RespostaDe<EventosCliente[E]>> {
    return new Promise((ok, erro) => {
      if (!this.connected) return erro(new Error('Sem conexão.'));
      const n = this.proximo++;
      const t = setTimeout(() => (this.pendentes.delete(n), erro(new Error('O servidor não respondeu.'))), limiteMs);
      this.pendentes.set(n, { ok: ok as (r: never) => void, erro, t });
      this.ws!.send(JSON.stringify([evento, dados, n]));
    });
  }
  /** Devolve false se a internet não está dando conta e o pedaço foi descartado. */
  enviarVoz(canalId: number, inicio: boolean, som: Uint8Array): boolean {
    if (!this.connected || this.ws!.bufferedAmount > 32_000) return false;
    this.ws!.send(vozParaServidor(canalId, inicio ? VOZ_INICIO : 0, som));
    return true;
  }
}
