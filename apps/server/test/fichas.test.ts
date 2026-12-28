import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error: arquivo comum de JavaScript, sem tipos
import { subirBotFalso } from '../../../scripts/bot-falso.mjs';
import { montar, type Montagem } from './apoio';

const JOAO = '900000000000000001';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let bot: any;
let m: Montagem;
let pm1: string, prf1: string, geral: string, admPm: string;
let PM: number;

beforeAll(async () => {
  bot = await subirBotFalso();
  m = await montar({ bot: { url: bot.url, chave: bot.chave } });
  [pm1, prf1, geral, admPm] = (await Promise.all(['pm1', 'prf1', 'geral', 'admin.pm'].map((u) => m.entrar(u)))).map((x) => x.token);
  PM = m.dados.corps().find((c) => c.sigla === 'PM')!.id;
});
afterEach(() => void (bot.controle.defeito = null));
afterAll(async () => {
  await m.fechar();
  await bot.parar();
});
const prisao = (n: object = {}) => ({ pedido: randomUUID(), cidadaoId: JOAO, motivo: 'Direção perigosa', meses: 15, ...n });
const multa = (n: object = {}) => ({ pedido: randomUUID(), cidadaoId: JOAO, motivo: 'Estacionamento proibido', valor: 300, ...n });

describe('Fichas do bot do Discord', () => {
  it('qualquer membro busca e abre a ficha', async () => {
    const l = await m.api(prf1, 'GET', `/api/fichas?busca=${encodeURIComponent('joão')}`);
    expect(l.corpo).toEqual([{ id: JOAO, nome: 'João Pereira', documento: 'RG 1001', procurado: false }]);
    const f = await m.api(prf1, 'GET', `/api/fichas/${JOAO}`);
    expect(f.corpo.multas[0]).toMatchObject({ valor: 500, paga: false, em: Date.parse('2026-12-05T18:00:00.000Z') });
    expect((await m.entrar('pm2')).eu.fichas).toBe(true);
  });

  it('prisão e multa chegam ao bot assinadas pela conta, aparecem na ficha e ficam no registro', async () => {
    const p = await m.api(pm1, 'POST', '/api/fichas/prisoes', prisao({ oficial: { nome: 'Falso' } }));
    expect(p.status).toBe(200);
    const recebido = bot.recebidos.at(-1);
    expect(recebido.corpo.oficial).toEqual({ nome: 'Almeida', identificacao: 'PM-023', patente: 'Sargento', corporacao: 'Polícia Militar', sigla: 'PM' });
    expect((await m.api(pm1, 'POST', '/api/fichas/multas', multa())).status).toBe(200);
    const f = (await m.api(pm1, 'GET', `/api/fichas/${JOAO}`)).corpo;
    expect(f.prisoes[0]).toMatchObject({ motivo: 'Direção perigosa', meses: 15, oficial: 'PM-023 Almeida' });
    expect(f.multas[0]).toMatchObject({ motivo: 'Estacionamento proibido', valor: 300 }); // a mais nova primeiro
    const reg = (await m.api(admPm, 'GET', `/api/corps/${PM}/registro`)).corpo;
    expect(reg.find((r: { acao: string }) => r.acao === 'Registrou prisão')).toMatchObject({ autor: 'PM-023 Almeida', alvo: 'João Pereira', detalhes: '15 meses. Direção perigosa' });
  });

  it('enviar de novo o mesmo pedido não repete nada', async () => {
    const d = prisao({ motivo: 'Pedido repetido' });
    const a = await m.api(pm1, 'POST', '/api/fichas/prisoes', d);
    const b = await m.api(pm1, 'POST', '/api/fichas/prisoes', d);
    expect(b.corpo).toEqual(a.corpo);
    expect(bot.prisoes.filter((x: { motivo: string }) => x.motivo === 'Pedido repetido')).toHaveLength(1);
    const reg = (await m.api(admPm, 'GET', `/api/corps/${PM}/registro`)).corpo;
    expect(reg.filter((r: { detalhes: string }) => r.detalhes.includes('Pedido repetido'))).toHaveLength(1);
  });

  it('abrir a ficha fica no registro uma vez, e o registro tem busca e filtro', async () => {
    const t = (await m.entrar('prf1')).token;
    const PRF = m.dados.corps().find((c) => c.sigla === 'PRF')!.id;
    const MARIA = '900000000000000002';
    for (let i = 0; i < 3; i++) await m.api(t, 'GET', `/api/fichas/${MARIA}`);
    await m.api(t, 'POST', '/api/fichas/prisoes', prisao({ cidadaoId: MARIA, motivo: 'EVASÃO de blitz' }));
    const reg = async (quem: string, onde: string, q: string) => (await m.api(quem, 'GET', `${onde}?${q}`)).corpo as { acao: string; autor: string; alvo: string; detalhes: string }[];
    const maria = (await reg(geral, '/api/registro', 'tipo=fichas')).filter((r) => r.alvo === 'Maria Souza');
    expect(maria).toEqual([expect.objectContaining({ acao: 'Abriu ficha', autor: 'PRF-023 Moraes', detalhes: 'RG 1002' })]);
    expect((await reg(geral, '/api/registro', 'busca=evasao')).map((r) => r.acao)).toEqual(['Registrou prisão']);
    expect(await reg(geral, '/api/registro', 'tipo=multas&busca=evasao')).toEqual([]);
    expect(await reg(geral, '/api/registro', `busca=${encodeURIComponent('%')}`)).toEqual([]);
    expect((await reg(geral, '/api/registro', 'tipo=painel')).some((r) => ['Abriu ficha', 'Registrou prisão', 'Aplicou multa'].includes(r.acao))).toBe(false);
    expect(await reg(admPm, `/api/corps/${PM}/registro`, 'busca=evasao')).toEqual([]); // é da PRF
    expect(await reg(geral, `/api/corps/${PRF}/registro`, 'busca=evasao')).toHaveLength(1);
    expect((await m.api(geral, 'GET', '/api/registro?tipo=x')).status).toBe(400);
  });

  it('recusa sem conta, sem corporação e com dados ruins, sem chamar o bot', async () => {
    const antes = bot.recebidos.length;
    expect((await m.api(null, 'GET', '/api/fichas?busca=ana')).status).toBe(401);
    const id = m.dados.senhaDe('pc2')!.id;
    const pc2 = (await m.entrar('pc2')).token;
    m.db.exec('UPDATE usuarios SET corp_id = NULL WHERE id = ?', id);
    expect((await m.api(pc2, 'GET', '/api/eu')).corpo.fichas).toBe(false);
    expect((await m.api(pc2, 'GET', '/api/fichas?busca=ana')).status).toBe(403);
    expect((await m.api(pc2, 'POST', '/api/fichas/prisoes', prisao())).status).toBe(403);
    expect((await m.api(prf1, 'GET', '/api/fichas?busca=a')).status).toBe(400);
    expect((await m.api(prf1, 'GET', '/api/fichas/..%2Fsaude')).status).toBe(400);
    for (const ruim of [{ meses: 0 }, { meses: 1.5 }, { meses: '3' }, { motivo: ' ' }, { cidadaoId: '../x' }, { pedido: 'x' }])
      expect((await m.api(prf1, 'POST', '/api/fichas/prisoes', prisao(ruim))).status, JSON.stringify(ruim)).toBe(400);
    expect((await m.api(prf1, 'POST', '/api/fichas/multas', multa({ valor: -5 }))).status).toBe(400);
    expect(bot.recebidos.length).toBe(antes);
  });

  it('defeitos do bot viram mensagens claras e nunca derrubam a sessão da pessoa', async () => {
    const com = async (status: number, corpo: unknown) => {
      bot.controle.defeito = () => ({ status, corpo });
      return m.api(geral, 'GET', '/api/fichas?busca=ana');
    };
    expect(await com(401, { erro: 'x' })).toMatchObject({ status: 502, corpo: { codigo: 'BOT_CHAVE' } });
    expect(await com(500, '<html>')).toMatchObject({ status: 502, corpo: { codigo: 'BOT_ERRO' } });
    expect(await com(302, '')).toMatchObject({ status: 502, corpo: { codigo: 'BOT_ERRO' } });
    expect(await com(200, '<html>')).toMatchObject({ status: 502, corpo: { codigo: 'BOT_FORMATO' } });
    expect(await com(200, { cidadaos: [{ id: 900000000000000001, nome: 'Número grande demais' }] })).toMatchObject({ corpo: { codigo: 'BOT_FORMATO' } });
    expect(await com(422, { erro: 'Este cidadão já está preso.' })).toMatchObject({ status: 400, corpo: { erro: 'Este cidadão já está preso.' } });
  });

  it('limita prisões e multas em sequência', async () => {
    const t = (await m.entrar('pc1')).token;
    const s: number[] = [];
    for (let i = 0; i < 16; i++) s.push((await m.api(t, 'POST', '/api/fichas/multas', multa())).status);
    expect(s.slice(0, 15).every((x) => x === 200)).toBe(true);
    expect(s[15]).toBe(429);
  });

  it('o Administrador Geral testa a conexão; os outros não', async () => {
    expect((await m.api(geral, 'GET', '/api/fichas/bot')).corpo.situacao).toBe('ok');
    expect((await m.api(admPm, 'GET', '/api/fichas/bot')).status).toBe(403);
  });
});

describe('Bot desligado ou mal configurado', () => {
  it('as fichas ficam escondidas e o motivo aparece para o Administrador Geral', async () => {
    for (const [cfg, motivo] of [
      [undefined, /Faltam/],
      [{ url: 'http://bot.exemplo.com', chave: 'x'.repeat(20) }, /https/],
      [{ url: 'https://bot.exemplo.com', chave: 'curta' }, /16/],
    ] as const) {
      const d = await montar({ bot: cfg });
      const g = await d.entrar('geral');
      expect(g.eu.fichas).toBe(false);
      expect((await d.api(g.token, 'GET', '/api/fichas/bot')).corpo).toMatchObject({ situacao: 'desligado', texto: expect.stringMatching(motivo) });
      expect((await d.api(g.token, 'GET', '/api/fichas?busca=ana')).corpo.codigo).toBe('BOT_DESLIGADO');
      await d.fechar();
    }
  });
});
