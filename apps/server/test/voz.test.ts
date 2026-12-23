import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VOZ_MAX_BYTES } from '@radio/shared/conexao';
import { ate, CODIGO_ADMIN, erroDe, espera, montar, type Montagem } from './apoio';

const som = (n: number) => new Uint8Array(60).fill(n);

describe('Voz: o servidor decide quem é ouvido e por quem', () => {
  let m: Montagem;
  beforeEach(async () => void (m = await montar()));
  afterEach(() => m.fechar());

  it('chega inteira e em ordem a quem está no canal, com o nome certo, e a mais ninguém', async () => {
    const [a, b, fora, sec] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral'), m.radio('pc1', 'Geral'), m.radio('admin.pm', 'Operações', ['Geral'])]);
    await a.c.emitWithAck('vez:pedir', { canalId: a.canalId });
    for (let i = 0; i < 30; i++) a.c.enviarVoz(a.canalId, i === 0, som(i));
    await ate(() => b.c.vozes.length === 30 && sec.c.vozes.length === 30);
    expect(b.c.vozes.map((v) => v.som[0])).toEqual(Array.from({ length: 30 }, (_, i) => i));
    expect(b.c.vozes[0]).toMatchObject({ canalId: a.canalId, usuarioId: a.eu.id, inicio: true });
    expect(b.c.vozes[1].inicio).toBe(false);
    expect(b.c.vozes[5].som).toEqual(som(5));
    expect(a.c.vozes).toHaveLength(0);
    expect(fora.c.vozes).toHaveLength(0);
  });

  it('app adulterado não consegue falar sem a vez, em outro canal, nem depois de perder acesso', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral')]);
    a.c.enviarVoz(a.canalId, true, som(1)); // sem pedir a vez
    await b.c.emitWithAck('vez:pedir', { canalId: b.canalId });
    a.c.enviarVoz(a.canalId, true, som(2)); // com a vez de outra pessoa
    b.c.enviarVoz(b.canalId + 1, true, som(3)); // em canal onde não está
    b.c.enviarVoz(b.canalId, true, new Uint8Array(VOZ_MAX_BYTES + 1)); // grande demais
    b.c.enviarVoz(b.canalId, true, som(4)); // a única válida
    await ate(() => a.c.vozes.length);
    const adm = await m.entrar('admin.pm');
    await m.api(adm.token, 'POST', `/api/usuarios/${b.eu.id}/remover`, {});
    b.c.enviarVoz(b.canalId, false, som(5)); // já foi removido
    await espera(80);
    expect(a.c.vozes.map((v) => v.som[0])).toEqual([4]);
    expect(b.c.vozes).toHaveLength(0);
  });

  it('quem perde o acesso para de ouvir na hora, mesmo sem sair do canal', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral')]);
    await a.c.emitWithAck('vez:pedir', { canalId: a.canalId });
    a.c.enviarVoz(a.canalId, true, som(1));
    await ate(() => b.c.vozes.length === 1);
    const adm = await m.entrar('admin.pm');
    await m.api(adm.token, 'POST', `/api/usuarios/${b.eu.id}/remover`, {});
    a.c.enviarVoz(a.canalId, false, som(2));
    await espera(80);
    expect(b.c.vozes).toHaveLength(1);
  });

  it('a voz não passa do limite de envio', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral')]);
    await a.c.emitWithAck('vez:pedir', { canalId: a.canalId });
    for (let i = 0; i < 400; i++) a.c.enviarVoz(a.canalId, false, som(1));
    await a.c.emitWithAck('radio:ping', {});
    await espera(80);
    expect(b.c.vozes.length).toBeGreaterThan(90);
    expect(b.c.vozes.length).toBeLessThan(130);
  });

  it('conexão sem conta, ou com conta inválida, não passa', async () => {
    await expect(m.socket('inventado')).rejects.toThrow(/sessão terminou/);
    const ws = new WebSocket(`${m.url.replace('http', 'ws')}/radio`);
    const recebidas: unknown[] = [];
    ws.onmessage = (e) => recebidas.push(e.data);
    await new Promise((r) => (ws.onopen = r));
    ws.send(JSON.stringify(['radio:entrar', { principal: 1, secundarios: [] }, 1]));
    ws.send('isto não é json');
    ws.send(new Uint8Array([1, 1, 1, 0, 0, 0, 9]));
    await espera(80);
    expect(recebidas).toEqual([]);
    ws.close();
  });
});

describe('Dono do servidor', () => {
  const dados = { usuario: 'chefe', senha: 'senha-do-chefe', nomeRp: 'Chefe', ident: 'ADM-1' };

  it('cria o primeiro Administrador Geral com o código, e depois recupera a senha dele', async () => {
    const m = await montar({ exemplo: false });
    expect((await m.api(null, 'GET', '/api/saude')).corpo.temAdministrador).toBe(false);
    expect((await m.api(null, 'POST', '/api/administrador-geral', { ...dados, codigo: 'errado' })).corpo.codigo).toBe('CODIGO');
    const r = await m.api(null, 'POST', '/api/administrador-geral', { ...dados, codigo: CODIGO_ADMIN });
    expect(r.corpo.eu).toMatchObject({ papel: 'geral', usuario: 'chefe' });
    expect((await m.api(null, 'GET', '/api/saude')).corpo.temAdministrador).toBe(true);
    await m.api(null, 'POST', '/api/administrador-geral', { ...dados, senha: 'senha-nova-9', codigo: CODIGO_ADMIN });
    await expect(m.entrar('chefe', 'senha-do-chefe')).rejects.toThrow();
    await m.entrar('chefe', 'senha-nova-9');
    expect(m.dados.totalGeraisAtivos()).toBe(1);
    await m.fechar();
  });

  it('bloqueia quem fica adivinhando o código, não rouba conta de membro e fica desligado sem o segredo', async () => {
    const m = await montar();
    expect((await m.api(null, 'POST', '/api/administrador-geral', { ...dados, usuario: 'pm1', codigo: CODIGO_ADMIN })).corpo.codigo).toBe('USUARIO_EM_USO');
    for (let i = 0; i < 5; i++) expect((await m.api(null, 'POST', '/api/administrador-geral', { ...dados, codigo: `x${i}` })).status).toBe(403);
    expect((await m.api(null, 'POST', '/api/administrador-geral', { ...dados, codigo: CODIGO_ADMIN })).status).toBe(429);
    await m.fechar();
    const s = await montar({ codigoAdmin: '' });
    expect((await s.api(null, 'POST', '/api/administrador-geral', { ...dados, codigo: 'x' })).corpo.codigo).toBe('DESLIGADO');
    await s.fechar();
  });

  it('backup: só o Geral baixa; restaurar volta tudo, e arquivo estragado não muda nada', async () => {
    const m = await montar();
    const [geral, adm] = await Promise.all([m.entrar('geral'), m.entrar('admin.pm')]);
    expect((await m.api(adm.token, 'GET', '/api/backup')).status).toBe(403);
    expect((await m.api(adm.token, 'POST', '/api/backup', {})).status).toBe(403);
    const copia = (await m.api(geral.token, 'GET', '/api/backup')).corpo;
    const antes = m.dados.canais();
    await m.api(geral.token, 'DELETE', `/api/corps/${adm.eu.corpId}`);
    expect(m.dados.canais()).not.toEqual(antes);
    const depois = m.dados.canais();
    const ruim = structuredClone(copia);
    ruim.tabelas.canal_corporacoes.push({ canal_id: 9999, corp_id: 9999 });
    expect((await m.api(geral.token, 'POST', '/api/backup', ruim)).status).toBe(400);
    expect(m.dados.canais()).toEqual(depois);
    expect((await m.api(geral.token, 'POST', '/api/backup', { formato: 'outro' })).status).toBe(400);
    expect((await m.api(geral.token, 'POST', '/api/backup', copia)).status).toBe(200);
    expect(m.dados.canais()).toEqual(antes);
    expect(erroDe(await (await m.radio('pm1', 'Geral')).c.emitWithAck('radio:ping', {}))).toBe('OK');
    expect((await m.api(geral.token, 'GET', '/api/eu')).status).toBe(401); // todos entram de novo
    await m.fechar();
  });
});
