import { io as conectar, type Socket } from 'socket.io-client';
import type { AddressInfo } from 'node:net';
import type { CanalRadio, Eu, EventosCliente, EventosServidor, Resposta } from '@radio/shared';
import { criarApp } from '../src/app';
import { semear, SENHA_EXEMPLO } from '../src/exemplo';
import type { Midia } from '../src/midia';

export class MidiaFalsa implements Midia {
  urlPublica = 'ws://falso';
  removidos: string[] = [];
  falas: string[] = [];
  async token(c: number, u: number, _n: string, falar: boolean) {
    return `tok-${c}-${u}-${falar}`;
  }
  async remover(c: number, u: number) {
    this.removidos.push(`${c}:${u}`);
  }
  async permitirFala(c: number, u: number, f: boolean) {
    this.falas.push(`${c}:${u}:${f}`);
  }
}

export type Cliente = Socket<EventosServidor, EventosCliente> & { canais: CanalRadio[]; fim?: { codigo: string } };
export const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function ate(cond: () => unknown, ms = 3000) {
  const fim = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fim) throw new Error(`Tempo esgotado: ${cond}`);
    await espera(10);
  }
}

export async function montar() {
  const midia = new MidiaFalsa();
  const s = await criarApp({ banco: ':memory:', midia });
  await semear(s.db, s.dados);
  s.radio.reconciliar(); // os exemplos entram direto no banco
  await s.app.listen({ port: 0, host: '127.0.0.1' });
  const url = `http://127.0.0.1:${(s.app.server.address() as AddressInfo).port}`;
  const clientes: Cliente[] = [];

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
    const c = conectar(url, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true }) as Cliente;
    c.canais = [];
    c.on('canais', (l) => (c.canais = l));
    c.on('vez', (d) => (c.canais = c.canais.map((x) => (x.id === d.canalId ? { ...x, vez: d.vez } : x))));
    c.on('sessao:fim', (d) => (c.fim = d));
    clientes.push(c);
    await new Promise<void>((ok, erro) => {
      c.on('connect', ok);
      c.on('connect_error', erro);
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
    ...s, instancia: s.radio, midia, url, api, entrar, socket, radio,
    fechar: async () => {
      clientes.forEach((c) => c.disconnect());
      await s.app.close();
    },
  };
}
export type Montagem = Awaited<ReturnType<typeof montar>>;
export const erroDe = (r: Resposta) => (r.ok ? 'OK' : r.codigo);
