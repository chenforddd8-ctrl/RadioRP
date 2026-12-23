/// <reference types="@cloudflare/workers-types" />
import { DurableObject } from 'cloudflare:workers';
import prepararArgon2 from 'argon2id/lib/setup.js';
import comSimd from 'argon2id/dist/simd.wasm';
import semSimd from 'argon2id/dist/no-simd.wasm';
import { criarApp } from './app';
import type { Motor } from './db';
import { semear } from './exemplo';
import { usarArgon2 } from './senha';

export interface Env {
  RADIO: DurableObjectNamespace<RadioRP>;
  /** Segredo criado no painel da Cloudflare. Permite criar o Administrador Geral. */
  CODIGO_ADMIN?: string;
  /** Endereço e chave da API do bot do Discord. Também são segredos do painel da Cloudflare. */
  BOT_API_URL?: string;
  BOT_API_CHAVE?: string;
  /** Só existe ao testar no próprio PC. */
  EXEMPLO?: string;
}

const motorDe = (armazem: DurableObjectStorage): Motor => ({
  todos: (sql, p) => armazem.sql.exec(sql, ...p).toArray(),
  lote: (sql) => void armazem.sql.exec(sql),
  transacao: (fn) => armazem.transactionSync(fn),
});
const carregar = (m: WebAssembly.Module) => async (imp: WebAssembly.Imports) => ({ module: m, instance: await WebAssembly.instantiate(m, imp) });

/** O servidor inteiro do rádio: um objeto só, com o banco dentro. Fica acordado enquanto há gente conectada. */
export class RadioRP extends DurableObject<Env> {
  private s!: ReturnType<typeof criarApp>;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      usarArgon2(await prepararArgon2(carregar(comSimd), carregar(semSimd)));
      this.s = criarApp({ motor: motorDe(ctx.storage), codigoAdmin: env.CODIGO_ADMIN ?? '', bot: { url: env.BOT_API_URL ?? '', chave: env.BOT_API_CHAVE ?? '' } });
    });
  }

  override async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (this.env.EXEMPLO === '1' && ['localhost', '127.0.0.1'].includes(url.hostname) && !this.s.dados.usuarios().length) {
      semear(this.s.db, this.s.dados);
      this.s.radio.reconciliar();
    }
    // A Cloudflare preenche este cabeçalho com o endereço verdadeiro; quem acessa não consegue falsificar.
    if (url.pathname !== '/radio') return this.s.app.tratar(req, req.headers.get('cf-connecting-ip') ?? 'local');

    if (req.headers.get('upgrade') !== 'websocket') return new Response('Use o app Rádio RP.', { status: 426 });
    const { 0: fora, 1: dentro } = new WebSocketPair();
    dentro.accept();
    dentro.binaryType = 'arraybuffer';
    const linha = this.s.radio.abrir({ enviar: (d) => dentro.send(d), fechar: () => dentro.close(1000) });
    dentro.addEventListener('message', (e) => linha.receber(typeof e.data === 'string' ? e.data : new Uint8Array(e.data as ArrayBuffer)));
    dentro.addEventListener('close', () => linha.fechou());
    dentro.addEventListener('error', () => linha.fechou());
    return new Response(null, { status: 101, webSocket: fora });
  }
}

export default {
  fetch(req, env) {
    const { pathname } = new URL(req.url);
    if (pathname !== '/radio' && !pathname.startsWith('/api/'))
      return new Response('Servidor do Rádio RP no ar. Use o aplicativo para entrar.', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    // "sam" pede a América do Sul. Enquanto a Cloudflare não oferece lá, ela usa a região mais próxima.
    return env.RADIO.get(env.RADIO.idFromName('central'), { locationHint: 'sam' }).fetch(req);
  },
} satisfies ExportedHandler<Env>;
