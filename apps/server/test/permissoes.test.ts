import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { montar, type Montagem } from './apoio';

let m: Montagem;
let geral: string, admPm: string, admPc: string, pm1: string;
let PM: number, PC: number;
const idDe = (usuario: string) => m.dados.senhaDe(usuario)!.id;

beforeAll(async () => {
  m = await montar();
  [geral, admPm, admPc, pm1] = (await Promise.all(['geral', 'admin.pm', 'admin.pc', 'pm1'].map((u) => m.entrar(u)))).map((x) => x.token);
  const corps = (await m.api(geral, 'GET', '/api/corps')).corpo;
  PM = corps.find((c: { sigla: string }) => c.sigla === 'PM').id;
  PC = corps.find((c: { sigla: string }) => c.sigla === 'PC').id;
});
afterAll(() => m.fechar());

describe('Administrador Geral', () => {
  it('cria corporação, cria usuário e nomeia o administrador dela', async () => {
    const c = await m.api(geral, 'POST', '/api/corps', { nome: 'Guarda Municipal', sigla: 'GM', cor: '#aa33cc' });
    expect(c.status).toBe(200);
    const novo = await m.api(geral, 'POST', '/api/usuarios', { usuario: 'gm.chefe', nomeRp: 'Souza', ident: 'GM-1', papel: 'membro', corpId: c.corpo.id });
    expect(novo.status).toBe(200);
    const nomeado = await m.api(geral, 'PATCH', `/api/usuarios/${novo.corpo.usuario.id}`, { papel: 'admin_corp' });
    expect(nomeado.corpo.papel).toBe('admin_corp');

    // Primeiro acesso: só pode trocar a senha.
    const s = await m.entrar('gm.chefe', novo.corpo.senhaTemporaria);
    expect(s.eu.trocarSenha).toBe(true);
    expect((await m.api(s.token, 'GET', `/api/corps/${c.corpo.id}/membros`)).corpo.codigo).toBe('TROCAR_SENHA');
    await expect(m.socket(s.token)).rejects.toThrow(/senha temporária/);
    expect((await m.api(s.token, 'POST', '/api/senha', { atual: novo.corpo.senhaTemporaria, nova: 'outra-senha-1' })).status).toBe(200);
    expect((await m.api(s.token, 'GET', `/api/corps/${c.corpo.id}/membros`)).status).toBe(200);
  });

  it('não pode excluir, rebaixar ou suspender o último Administrador Geral', async () => {
    const id = idDe('geral');
    expect((await m.api(geral, 'PATCH', `/api/usuarios/${id}`, { papel: 'membro', corpId: PM })).status).toBe(400);
    expect((await m.api(geral, 'PATCH', `/api/usuarios/${id}`, { suspenso: true })).status).toBe(400);
    expect((await m.api(geral, 'DELETE', `/api/usuarios/${id}`)).status).toBe(400);
    expect(m.dados.totalGeraisAtivos()).toBe(1);
  });

  it('ao excluir uma corporação, os membros ficam sem corporação e os canais dela somem', async () => {
    const c = (await m.api(geral, 'POST', '/api/corps', { nome: 'Temporária', sigla: 'TMP', cor: '#112233' })).corpo;
    const u = (await m.api(geral, 'POST', '/api/usuarios', { usuario: 'tmp.adm', nomeRp: 'Temp', ident: 'T-1', papel: 'admin_corp', corpId: c.id })).corpo.usuario;
    const canal = (await m.api(geral, 'POST', '/api/canais', { nome: 'Só dela', corpIds: [c.id] })).corpo;
    expect((await m.api(geral, 'DELETE', `/api/corps/${c.id}`)).status).toBe(200);
    expect(m.dados.canal(canal.id)).toBeNull();
    expect(m.dados.usuario(u.id)).toMatchObject({ corpId: null, papel: 'membro' });
  });
});

describe('Administrador da corporação A não mexe na B, nem chamando a API direto', () => {
  it('recebe erro 403 em toda leitura e alteração da outra corporação', async () => {
    const convite = (await m.api(admPc, 'POST', `/api/corps/${PC}/convites`, { validadeHoras: 1, limiteUsos: 1 })).corpo;
    const patente = m.dados.patentes(PC)[0].id;
    const canal = m.dados.canais().find((c) => c.corpIds[0] === PC && !c.integrado)!.id;
    const integrado = m.dados.canais().find((c) => c.integrado)!.id;
    const pc1 = idDe('pc1');
    const pedidos: [string, string, unknown?][] = [
      ['GET', `/api/corps/${PC}/membros`],
      ['GET', `/api/corps/${PC}/convites`],
      ['GET', `/api/corps/${PC}/patentes`],
      ['GET', `/api/corps/${PC}/canais`],
      ['GET', `/api/corps/${PC}/registro`],
      ['GET', '/api/usuarios'],
      ['GET', '/api/canais'],
      ['GET', '/api/registro'],
      ['POST', '/api/corps', { nome: 'X1', sigla: 'X', cor: '#000000' }],
      ['PATCH', `/api/corps/${PC}`, { nome: 'Invadida' }],
      ['PATCH', `/api/corps/${PM}`, { nome: 'Outro nome' }],
      ['DELETE', `/api/corps/${PC}`],
      ['POST', `/api/corps/${PC}/convites`, { validadeHoras: 1, limiteUsos: 1 }],
      ['POST', `/api/convites/${convite.id}/revogar`, {}],
      ['POST', `/api/corps/${PC}/patentes`, { nome: 'X' }],
      ['PUT', `/api/corps/${PC}/patentes/ordem`, { ids: [patente] }],
      ['PATCH', `/api/patentes/${patente}`, { nome: 'X' }],
      ['DELETE', `/api/patentes/${patente}`],
      ['POST', '/api/canais', { nome: 'X', corpIds: [PC] }],
      ['POST', '/api/canais', { nome: 'X', corpIds: [PM, PC], integrado: true }],
      ['PATCH', `/api/canais/${canal}`, { nome: 'X' }],
      ['DELETE', `/api/canais/${canal}`],
      ['PATCH', `/api/canais/${integrado}`, { nome: 'X' }],
      ['DELETE', `/api/canais/${integrado}`],
      ['PATCH', `/api/usuarios/${pc1}`, { suspenso: true }],
      ['POST', `/api/usuarios/${pc1}/senha-temporaria`, {}],
      ['POST', `/api/usuarios/${pc1}/remover`, {}],
      ['DELETE', `/api/usuarios/${pc1}`],
    ];
    for (const [metodo, caminho, corpo] of pedidos) {
      const r = await m.api(admPm, metodo, caminho, corpo);
      expect(r.status, `${metodo} ${caminho}`).toBe(403);
    }
    expect(m.dados.corp(PC)!.nome).toBe('Polícia Civil');
    expect(m.dados.usuario(pc1)!.suspenso).toBe(false);
  });

  it('não pode se promover, mudar corporações nem mexer em outro administrador', async () => {
    const eu = idDe('admin.pm');
    expect((await m.api(admPm, 'PATCH', `/api/usuarios/${eu}`, { papel: 'geral' })).status).toBe(403);
    expect((await m.api(admPm, 'PATCH', `/api/usuarios/${idDe('pm1')}`, { papel: 'admin_corp' })).status).toBe(403);
    expect((await m.api(admPm, 'PATCH', `/api/usuarios/${idDe('pm1')}`, { corpId: PC })).status).toBe(403);
    expect((await m.api(admPm, 'PATCH', `/api/usuarios/${idDe('geral')}`, { nomeRp: 'Invasor' })).status).toBe(403);
    expect(m.dados.usuario(eu)!.papel).toBe('admin_corp');
  });

  it('não usa patente, pessoa ou regra de outra corporação', async () => {
    const patPc = m.dados.patentes(PC)[0].id;
    const canal = m.dados.canais().find((c) => c.corpIds[0] === PM && !c.integrado)!.id;
    const regra = { corpId: PM, patenteId: null, usuarioId: null, ouvir: true, falar: true };
    expect((await m.api(admPm, 'PATCH', `/api/usuarios/${idDe('pm1')}`, { patenteId: patPc })).status).toBe(400);
    for (const ruim of [{ ...regra, patenteId: patPc }, { ...regra, usuarioId: idDe('pc1') }, { ...regra, corpId: PC }, { ...regra, ouvir: false }])
      expect((await m.api(admPm, 'PATCH', `/api/canais/${canal}`, { regras: [ruim] })).status).toBe(400);
  });
});

describe('Membro', () => {
  it('não acessa nenhum painel', async () => {
    for (const c of [`/api/corps/${PM}/membros`, `/api/corps/${PM}/convites`, `/api/corps/${PM}/canais`, `/api/corps/${PM}/registro`, '/api/usuarios', '/api/registro'])
      expect((await m.api(pm1, 'GET', c)).status, c).toBe(403);
    expect((await m.api(pm1, 'PATCH', `/api/usuarios/${idDe('pm1')}`, { nomeRp: 'Outro' })).status).toBe(403);
    expect((await m.api(null, 'GET', '/api/eu')).status).toBe(401);
    expect((await m.api('inventado', 'GET', '/api/eu')).status).toBe(401);
  });
});

describe('Administração do dia a dia', () => {
  it('administrador edita, dá patente, suspende e reativa membro; tudo fica registrado', async () => {
    const id = idDe('pm2');
    const pat = m.dados.patentes(PM)[1].id;
    const r = await m.api(admPm, 'PATCH', `/api/usuarios/${id}`, { nomeRp: 'Duarte Lima', ident: 'PM-099', patenteId: pat });
    expect(r.corpo).toMatchObject({ nomeRp: 'Duarte Lima', ident: 'PM-099', patenteId: pat });
    expect((await m.api(admPm, 'PATCH', `/api/usuarios/${id}`, { ident: 'pm-023' })).corpo.codigo).toBe('IDENT_EM_USO');
    await m.api(admPm, 'PATCH', `/api/usuarios/${id}`, { suspenso: true });
    await expect(m.entrar('pm2')).rejects.toThrow(/suspensa/);
    await m.api(admPm, 'PATCH', `/api/usuarios/${id}`, { suspenso: false });
    await m.entrar('pm2');
    const acoes = (await m.api(admPm, 'GET', `/api/corps/${PM}/registro`)).corpo.map((x: { acao: string }) => x.acao);
    expect(acoes).toEqual(expect.arrayContaining(['Editou dados', 'Mudou a patente', 'Suspendeu membro', 'Reativou membro']));
  });

  it('cria, ordena e exclui patentes', async () => {
    const nova = (await m.api(admPc, 'POST', `/api/corps/${PC}/patentes`, { nome: 'Escrivão' })).corpo;
    const ids = m.dados.patentes(PC).map((p) => p.id);
    const inv = [...ids].reverse();
    expect((await m.api(admPc, 'PUT', `/api/corps/${PC}/patentes/ordem`, { ids: inv })).corpo.map((p: { id: number }) => p.id)).toEqual(inv);
    expect((await m.api(admPc, 'PUT', `/api/corps/${PC}/patentes/ordem`, { ids: [ids[0]] })).status).toBe(400);
    expect((await m.api(admPc, 'DELETE', `/api/patentes/${nova.id}`)).status).toBe(200);
  });

  it('bloqueia depois de cinco senhas erradas', async () => {
    for (let i = 0; i < 5; i++) expect((await m.api(null, 'POST', '/api/entrar', { usuario: 'prf1', senha: 'errada' })).status).toBe(401);
    expect((await m.api(null, 'POST', '/api/entrar', { usuario: 'prf1', senha: 'teste1234' })).status).toBe(429);
  });
});
