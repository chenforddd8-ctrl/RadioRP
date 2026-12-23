import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import prepararArgon2 from 'argon2id/lib/setup.js';
import type { CanalRadio, Eu, Resposta } from '@radio/shared';
import { Conexao, type PacoteVoz } from '@radio/shared/conexao';
import { criarApp } from '../src/app';
import type { ConfigBot } from '../src/bot';
import type { Motor } from '../src/db';
import { semear, SENHA_EXEMPLO } from '../src/exemplo';
import { usarArgon2 } from '../src/senha';

export const CODIGO_ADMIN = 'codigo-secreto-dos-testes';
const wasm = (n: string) => async (i: WebAssembly.Imports) =>
  WebAssembly.instantiate(new Uint8Array(readFileSync(createRequire(import.meta.url).resolve(`argon2id/dist/${n}.wasm`))), i) as unknown as Promise<WebAssembly.WebAssemblyInstantiatedSource>;

/** O mesmo SQLite, só que o do Node. O da Cloudflare é exercitado pelo e2e e pelo teste dos painéis. */
function motorNode(): Motor {
  const db = new DatabaseSync(':memory:');
  return {
    todos: (sql, p) => db.prepare(sql).all(...p),
    lote: (sql) => db.exec(sql),
    transacao(fn) {
      db.exec('BEGIN');
      try {
        const r = fn();
        db.exec('COMMIT');
        return r;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

export type Cliente = Conexao & { canais: CanalRadio[]; fim?: { codigo: string }; vozes: PacoteVoz[] };
export const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function ate(cond: () => unknown, ms = 3000) {
  const fim = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fim) throw new Error(`Tempo esgotado: ${cond}`);
    await espera(10);
  }
}

export async function montar(op: { codigoAdmin?: string; exemplo?: boolean; bot?: ConfigBot } = {}) {
  usarArgon2(await prepararArgon2(wasm('simd'), wasm('no-simd')));
  const s = criarApp({ motor: motorNode(), codigoAdmin: op.codigoAdmin ?? CODIGO_ADMIN, bot: op.bot });
  if (op.exemplo !== false) semear(s.db, s.dados);
  s.radio.reconciliar(); // os exemplos entram direto no banco
  const http = createServer(async (req, res) => {
    const partes: Buffer[] = [];
    for await (const p of req) partes.push(p as Buffer);
    const corpo = Buffer.concat(partes);
    const r = await s.app.tratar(
      new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: corpo.length ? corpo : undefined }),
      '127.0.0.1',
    );
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  });
  const wss = new WebSocketServer({ server: http, path: '/radio' });
  wss.on('connection', (ws) => {
    const l = s.radio.abrir({ enviar: (d) => ws.send(d), fechar: () => ws.close(1000) });
    ws.on('message', (d, binario) => l.receber(binario ? new Uint8Array(d as Buffer) : String(d)));
    ws.on('close', () => l.fechou());
  });
  await new Promise<void>((ok) => http.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  const clientes: Conexao[] = [];

  const api = async (token: string | null, metodo: string, caminho: string, corpo?: unknown) => {
    const r = await fetch(url + caminho, {
      method: metodo,
      headers: {
        ...(corpo !== undefined && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: r.status, corpo: (await r.json()) as any };
  };
  const entrar = async (usuario: string, senha = SENHA_EXEMPLO): Promise<{ token: string; eu: Eu }> => {
    const r = await api(null, 'POST', '/api/entrar', { usuario, senha });
    if (r.status !== 200) throw new Error(`${usuario}: ${r.corpo.erro}`);
    return r.corpo;
  };
  const socket = async (token: string): Promise<Cliente> => {
    const c = new Conexao(url, token, { reconectar: false }) as Cliente;
    c.canais = [];
    c.vozes = [];
    c.on('canais', (l) => void (c.canais = l));
    c.on('vez', (d) => void (c.canais = c.canais.map((x) => (x.id === d.canalId ? { ...x, vez: d.vez } : x))));
    c.on('sessao:fim', (d) => void (c.fim = d));
    c.on('voz', (p) => void c.vozes.push(p));
    clientes.push(c);
    await new Promise<void>((ok, erro) => {
      c.on('connect', ok);
      c.on('recusada', (d) => erro(new Error(d.erro)));
      c.on('disconnect', () => erro(new Error('caiu antes de entrar')));
    });
    await ate(() => c.canais.length || c.fim);
    return c;
  };
  /** Entra na conta, conecta e entra em um canal pelo nome. */
  const radio = async (usuario: string, canal: string, secundarios: string[] = []) => {
    const { token, eu } = await entrar(usuario);
    const c = await socket(token);
    const id = (n: string) => c.canais.find((x) => x.nome === n)!.id;
    const r = await c.emitWithAck('radio:entrar', { principal: id(canal), secundarios: secundarios.map(id) });
    if (!r.ok) throw new Error(r.erro);
    return { c, token, eu, canalId: id(canal), acessos: r.acessos };
  };
  return {
    ...s, instancia: s.radio, url, api, entrar, socket, radio,
    fechar: async () => {
      clientes.forEach((c) => c.disconnect());
      s.radio.fechar();
      wss.close();
      http.closeAllConnections();
      await new Promise((r) => http.close(r));
    },
  };
}
export type Montagem = Awaited<ReturnType<typeof montar>>;
export const erroDe = (r: Resposta) => (r.ok ? 'OK' : r.codigo);
