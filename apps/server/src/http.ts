import { z } from 'zod';
import { Erro } from './dados';

export interface Pedido {
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  token: string | undefined;
  ip: string;
}
type Tratador = (p: Pedido) => unknown;
interface Rota {
  metodo: string;
  partes: string[];
  tratar: Tratador;
  limite: number;
}

const LIMITE_CORPO = 512 * 1024;
// O app usa token no cabeçalho, nunca cookies; por isso liberar a origem não expõe a sessão de ninguém.
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '7200',
};
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo ?? {}), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** Rotas da API: recebe um pedido da web e devolve sempre JSON, com erros prontos para mostrar na tela. */
export class Rotas {
  private lista: Rota[] = [];
  private somar(metodo: string, caminho: string, tratar: Tratador, limite = LIMITE_CORPO) {
    this.lista.push({ metodo, partes: caminho.split('/'), tratar, limite });
  }
  get = (c: string, t: Tratador) => this.somar('GET', c, t);
  post = (c: string, t: Tratador, limite?: number) => this.somar('POST', c, t, limite);
  put = (c: string, t: Tratador) => this.somar('PUT', c, t);
  patch = (c: string, t: Tratador) => this.somar('PATCH', c, t);
  delete = (c: string, t: Tratador) => this.somar('DELETE', c, t);

  private achar(metodo: string, caminho: string) {
    const partes = caminho.split('/');
    for (const r of this.lista) {
      if (r.metodo !== metodo || r.partes.length !== partes.length) continue;
      const params: Record<string, string> = {};
      if (r.partes.every((p, i) => (p.startsWith(':') ? ((params[p.slice(1)] = partes[i]), true) : p === partes[i]))) return { r, params };
    }
    return null;
  }

  async tratar(req: Request, ip: string): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      const url = new URL(req.url);
      const achada = this.achar(req.method, url.pathname);
      if (!achada) return json(404, { codigo: 'NAO_ENCONTRADO', erro: 'Endereço não encontrado.' });
      const auth = req.headers.get('authorization');
      const p: Pedido = {
        params: achada.params,
        query: Object.fromEntries(url.searchParams),
        body: await corpoDe(req, achada.r.limite),
        token: auth?.startsWith('Bearer ') ? auth.slice(7) : undefined,
        ip,
      };
      return json(200, await achada.r.tratar(p));
    } catch (e) {
      if (e instanceof Erro) return json(e.status, { codigo: e.codigo, erro: e.message });
      if (e instanceof z.ZodError) return json(400, { codigo: 'INVALIDO', erro: e.issues[0]?.message ?? 'Dados inválidos.' });
      if (String((e as Error)?.message).includes('UNIQUE constraint failed'))
        return json(409, { codigo: 'REPETIDO', erro: 'Já existe um item com esse nome. Escolha outro.' });
      console.error(e);
      return json(500, { codigo: 'ERRO', erro: 'O servidor teve um problema. Tente de novo em instantes.' });
    }
  }
}

async function corpoDe(req: Request, limite: number): Promise<unknown> {
  if (req.method === 'GET' || !req.body) return undefined;
  const grande = new Erro(413, 'INVALIDO', 'O envio é grande demais.');
  if (Number(req.headers.get('content-length') ?? 0) > limite) throw grande;
  const texto = await req.text();
  if (texto.length > limite) throw grande;
  if (!texto) return undefined;
  try {
    return JSON.parse(texto);
  } catch {
    throw new Erro(400, 'INVALIDO', 'O pedido não é válido.');
  }
}
