import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montar, type Montagem } from './apoio';

let m: Montagem;
let adm: string;
let PM: number;
beforeAll(async () => {
  m = await montar();
  const r = await m.entrar('admin.pm');
  adm = r.token;
  PM = r.eu.corpId!;
});
afterAll(() => m.fechar());

const novo = (limiteUsos = 1) => m.api(adm, 'POST', `/api/corps/${PM}/convites`, { validadeHoras: 24, limiteUsos }).then((r) => r.corpo);
const cadastro = (codigo: string, n: string) =>
  m.api(null, 'POST', '/api/cadastro', { codigo, usuario: `novo${n}`, senha: 'senha-boa-1', nomeRp: `Novo ${n}`, ident: `N-${n}` });

describe('Convites', () => {
  it('membro se cadastra e entra na corporação do código, sem diferenciar maiúsculas', async () => {
    const c = await novo();
    const r = await cadastro(c.codigo.toLowerCase(), '1');
    expect(r.status).toBe(200);
    expect(r.corpo.eu).toMatchObject({ corpId: PM, papel: 'membro', ident: 'N-1' });
  });

  it('respeita o limite de usos mesmo com cadastros ao mesmo tempo', async () => {
    const c = await novo(2);
    const r = await Promise.all(['a', 'b', 'c', 'd'].map((x) => cadastro(c.codigo, x)));
    expect(r.filter((x) => x.status === 200)).toHaveLength(2);
    expect(m.dados.convites(PM).find((x) => x.id === c.id)!.usos).toBe(2);
  });

  it('recusa convite vencido, cancelado e inexistente', async () => {
    const v = await novo();
    m.db.exec('UPDATE convites SET expira_em = ? WHERE id = ?', Date.now() - 1, v.id);
    expect((await cadastro(v.codigo, '2')).corpo.erro).toMatch(/venceu/);
    const c = await novo();
    await m.api(adm, 'POST', `/api/convites/${c.id}/revogar`, {});
    expect((await cadastro(c.codigo, '3')).corpo.erro).toMatch(/cancelado/);
    expect((await cadastro('XXXX-XXXX-XXXX', '4')).corpo.erro).toMatch(/não encontrado/);
  });

  it('cadastro recusado não gasta o convite', async () => {
    const c = await novo();
    const r = await m.api(null, 'POST', '/api/cadastro', { codigo: c.codigo, usuario: 'pm1', senha: 'senha-boa-1', nomeRp: 'Repetido', ident: 'Z-1' });
    expect(r.corpo.codigo).toBe('USUARIO_EM_USO');
    expect(m.dados.convites(PM).find((x) => x.id === c.id)!.usos).toBe(0);
  });

  it('quem foi removido volta com um novo convite', async () => {
    const id = m.dados.senhaDe('pm2')!.id;
    await m.api(adm, 'POST', `/api/usuarios/${id}/remover`, {});
    const s = await m.entrar('pm2');
    expect(s.eu.corpId).toBeNull();
    const c = await novo();
    expect((await m.api(s.token, 'POST', '/api/convite/usar', { codigo: c.codigo })).corpo.corpId).toBe(PM);
    expect((await m.api(s.token, 'POST', '/api/convite/usar', { codigo: c.codigo })).status).toBe(400);
  });
});
