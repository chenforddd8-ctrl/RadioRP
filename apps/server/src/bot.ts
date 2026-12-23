import { z } from 'zod';
import type { Cidadao, Eu, Ficha } from '@radio/shared';
import { Erro } from './dados';

/** Conversa com a API do bot do Discord. O combinado com a desenvolvedora está em docs/API-DO-BOT.md. */
export interface ConfigBot {
  url: string;
  chave: string;
}

/** Menor que o limite dos apps (12 s), para a pessoa receber uma explicação em vez de "sem internet". */
const PRAZO_MS = 8_000;
const MAX_RESPOSTA = 1024 * 1024;

const zNumero = z.union([z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), z.number().int().nonnegative()]).transform(String);
const zQuando = z.union([z.string(), z.number()]).pipe(z.coerce.date()).transform((d) => d.getTime());
const zCidadao = z.object({
  id: zNumero,
  nome: z.string().min(1).max(200),
  documento: z.union([z.string(), z.number()]).transform(String).nullish().transform((v) => v ?? null),
  procurado: z.boolean().nullish().transform((v) => v ?? false),
});
const comum = {
  id: zNumero,
  em: zQuando,
  motivo: z.string().max(4_000).nullish().transform((v) => v ?? ''),
  oficial: z.string().max(200).nullish().transform((v) => v ?? ''),
};
const esqLista = z.object({ cidadaos: z.array(zCidadao) });
const esqFicha = z.object({
  cidadao: zCidadao,
  prisoes: z.array(z.object({ ...comum, meses: z.number() })),
  multas: z.array(z.object({ ...comum, valor: z.number(), paga: z.boolean().nullish().transform((v) => v ?? null) })),
});
const esqCriado = z.object({ id: zNumero, cidadao: z.string().max(200).nullish() });
const esqSaude = z.object({ ok: z.literal(true) });

export class Bot {
  readonly ligado: boolean;
  /** Por que está desligado, para o Administrador Geral conseguir resolver. */
  readonly problema: string = '';
  private base = '';

  constructor(private cfg: ConfigBot) {
    const url = cfg.url.trim().replace(/\/+$/, '');
    if (!url && !cfg.chave) this.problema = 'Faltam os segredos BOT_API_URL e BOT_API_CHAVE na Cloudflare.';
    else if (!url) this.problema = 'Falta o segredo BOT_API_URL na Cloudflare.';
    else if (!/^https:\/\/[^\s?#@]+$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s?#@]*)?$/.test(url))
      this.problema = 'O BOT_API_URL precisa ser um endereço que comece com https://.';
    else if (cfg.chave.trim().length < 16) this.problema = 'O segredo BOT_API_CHAVE precisa ter 16 caracteres ou mais.';
    this.ligado = !this.problema;
    if (this.ligado) this.base = url;
  }

  private async pedir<T>(esquema: z.ZodType<T>, metodo: 'GET' | 'POST', caminho: string, corpo?: object): Promise<T> {
    if (!this.ligado) throw new Erro(503, 'BOT_DESLIGADO', 'As fichas ainda não foram ligadas ao bot do Discord.');
    const escrevendo = metodo === 'POST';
    let status: number;
    let texto: string;
    try {
      const r = await fetch(this.base + caminho, {
        method: metodo,
        headers: { authorization: `Bearer ${this.cfg.chave.trim()}`, accept: 'application/json', ...(corpo && { 'content-type': 'application/json' }) },
        body: corpo && JSON.stringify(corpo),
        redirect: 'manual', // a chave nunca segue para outro endereço
        signal: AbortSignal.timeout(PRAZO_MS),
      });
      status = r.status;
      texto = await r.text();
    } catch (e) {
      console.error('bot sem resposta', caminho.split('?')[0], (e as Error)?.name);
      throw new Erro(
        502,
        'BOT_FORA',
        escrevendo ? 'O bot do Discord não respondeu. Toque em enviar de novo: o registro não vai se repetir.' : 'O bot do Discord não respondeu. Tente de novo em instantes.',
      );
    }
    let j: unknown = null;
    try {
      if (texto.length <= MAX_RESPOSTA) j = JSON.parse(texto);
    } catch {
      // Tratado abaixo, como resposta inesperada.
    }
    if (status < 200 || status > 299) {
      console.error('bot respondeu', status, metodo, caminho.split('?')[0]);
      // O 401 do bot não pode chegar aos apps como 401: eles entenderiam que a sessão da pessoa terminou.
      if (status === 401 || status === 403) throw new Erro(502, 'BOT_CHAVE', 'O bot do Discord recusou a chave do rádio. Avise o Administrador Geral.');
      if (status === 429) throw new Erro(503, 'BOT_OCUPADO', 'O bot do Discord está ocupado. Espere um pouco e tente de novo.');
      const motivo = (j as { erro?: unknown } | null)?.erro;
      if (status >= 400 && status < 500 && typeof motivo === 'string' && motivo.trim()) throw new Erro(status === 404 ? 404 : 400, 'BOT_RECUSOU', motivo.trim().slice(0, 300));
      if (status === 404) throw new Erro(404, 'NAO_ENCONTRADO', 'O bot do Discord não encontrou isso. Busque de novo.');
      throw new Erro(502, 'BOT_ERRO', 'O bot do Discord teve um problema. Tente de novo em instantes.');
    }
    const v = esquema.safeParse(j);
    if (v.success) return v.data;
    console.error('resposta do bot fora do combinado', caminho.split('?')[0], v.error.issues[0]?.path.join('.'), v.error.issues[0]?.message);
    throw new Erro(
      502,
      'BOT_FORMATO',
      escrevendo ? 'O bot respondeu de um jeito inesperado. Confira a ficha antes de enviar de novo.' : 'O bot respondeu de um jeito inesperado. Avise o Administrador Geral.',
    );
  }

  /** Para o botão "Testar conexão" do Painel geral. */
  async testar() {
    await this.pedir(esqSaude, 'GET', '/saude');
  }
  async buscar(busca: string): Promise<Cidadao[]> {
    return (await this.pedir(esqLista, 'GET', `/cidadaos?busca=${encodeURIComponent(busca)}`)).cidadaos.slice(0, 25);
  }
  async ficha(id: string): Promise<Ficha> {
    const f = await this.pedir(esqFicha, 'GET', `/cidadaos/${encodeURIComponent(id)}/ficha`);
    const recentes = <T extends { em: number }>(l: T[]) => [...l].sort((a, b) => b.em - a.em).slice(0, 100);
    return { ...f, prisoes: recentes(f.prisoes), multas: recentes(f.multas) };
  }
  /** Quem assina vem sempre da conta conferida pelo servidor, nunca do que o app mandou. */
  registrar(tipo: 'prisoes' | 'multas', dados: object, eu: Eu) {
    return this.pedir(esqCriado, 'POST', `/${tipo}`, {
      ...dados,
      oficial: { nome: eu.nomeRp, identificacao: eu.ident, patente: eu.patente, corporacao: eu.corp?.nome ?? null, sigla: eu.corp?.sigla ?? null },
    });
  }
}
