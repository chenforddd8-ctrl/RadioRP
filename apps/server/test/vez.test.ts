import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ControleVez } from '../src/vez';
import { ate, erroDe, espera, montar, type Montagem } from './apoio';

describe('Controle da vez (regras puras, relógio simulado)', () => {
  let t = 0;
  let eventos: string[] = [];
  let v: ControleVez;
  beforeEach(() => {
    t = 0;
    eventos = [];
    v = new ControleVez(
      { mudou: () => {}, perdeu: (c, u, m) => eventos.push(`${c}:${u}:${m}`), aviso: (c, u) => eventos.push(`aviso:${c}:${u}`) },
      () => t,
    );
  });
  it('só uma pessoa por canal; canais são independentes', () => {
    expect(v.pedir(1, 10, false)).toBe(true);
    expect(v.pedir(1, 11, false)).toBe(false);
    expect(v.pedir(2, 11, false)).toBe(true);
    v.soltar(1, 11); // quem não tem a vez não consegue soltar a do outro
    expect(v.atual(1)!.usuarioId).toBe(10);
    v.soltar(1, 10);
    expect(v.pedir(1, 11, false)).toBe(true);
  });
  it('avisa aos 50 e encerra aos 60 segundos', () => {
    v.pedir(1, 10, false);
    for (t = 0; t < 49_900; t += 100) (v.viva(1, 10), v.conferir());
    expect(eventos).toEqual([]);
    for (; t < 59_900; t += 100) (v.viva(1, 10), v.conferir());
    expect(eventos).toEqual(['aviso:1:10']);
    for (; t <= 60_000; t += 100) (v.viva(1, 10), v.conferir());
    expect(eventos).toEqual(['aviso:1:10', '1:10:tempo']);
    expect(v.atual(1)).toBeNull();
  });
  it('libera quando o app de quem fala para de responder', () => {
    v.pedir(1, 10, false);
    t = 4_100;
    v.conferir();
    expect(eventos).toEqual(['1:10:conexao']);
  });
  it('emergência toma a vez de fala comum, mas não de outra emergência', () => {
    v.pedir(1, 10, false);
    expect(v.pedir(1, 11, true)).toBe(true);
    expect(eventos).toEqual(['1:10:emergencia']);
    expect(v.pedir(1, 12, true)).toBe(false);
    expect(v.pedir(1, 10, false)).toBe(false);
  });
});

describe('Rádio pela conexão real', () => {
  let m: Montagem;
  beforeEach(async () => void (m = await montar()));
  afterEach(() => m.fechar());

  it('dois apertam juntos: um transmite, o outro recebe OCUPADO, e todos veem quem fala', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral')]);
    const r = await Promise.all([a, b].map((x) => x.c.emitWithAck('vez:pedir', { canalId: x.canalId })));
    expect(r.map(erroDe).sort()).toEqual(['OCUPADO', 'OK']);
    const dono = r[0].ok ? a : b;
    const outro = r[0].ok ? b : a;
    await ate(() => outro.c.canais.find((c) => c.id === a.canalId)?.vez);
    expect(outro.c.canais.find((c) => c.id === a.canalId)!.vez).toMatchObject({ id: dono.eu.id, corpSigla: 'PM', patente: dono.eu.patente });
    dono.c.emit('vez:soltar', { canalId: a.canalId });
    await ate(() => !outro.c.canais.find((c) => c.id === a.canalId)!.vez);
    expect(erroDe(await outro.c.emitWithAck('vez:pedir', { canalId: a.canalId }))).toBe('OK');
  });

  it('não entra nem fala em canal sem permissão', async () => {
    const a = await m.radio('pm1', 'Geral', ['Operações']);
    const alheio = m.dados.canais().find((c) => m.dados.corp(c.corpIds[0])!.sigla === 'PC')!.id;
    expect(a.c.canais.some((c) => c.id === alheio)).toBe(false);
    expect(erroDe(await a.c.emitWithAck('radio:entrar', { principal: alheio, secundarios: [] }))).toBe('PROIBIDO');
    const r = await a.c.emitWithAck('radio:entrar', { principal: a.canalId, secundarios: [alheio] });
    expect(r.ok && r.secundarios).toEqual([]);
    // Canal secundário só escuta.
    const r2 = await m.radio('pm2', 'Geral', ['Operações']);
    expect(r2.acessos.map((x) => x.podeFalar)).toEqual([true, false]);
    expect(erroDe(await r2.c.emitWithAck('vez:pedir', { canalId: r2.acessos[1].canalId }))).toBe('FORA_DO_CANAL');
    // Dados malformados são recusados.
    expect(erroDe(await a.c.emitWithAck('vez:pedir', { canalId: 'x' } as never))).toBe('INVALIDO');
    expect(erroDe(await a.c.emitWithAck('radio:entrar', { principal: null, secundarios: [1, 2, 3, 4] }))).toBe('INVALIDO');
  });

  it('remover um membro corta a vez, a voz e o canal na hora', async () => {
    const a = await m.radio('pm1', 'Geral');
    const adm = await m.entrar('admin.pm');
    expect(erroDe(await a.c.emitWithAck('vez:pedir', { canalId: a.canalId }))).toBe('OK');
    let acesso: { principal: number | null } | undefined;
    a.c.on('radio:acesso', (d) => (acesso = d));
    await m.api(adm.token, 'POST', `/api/usuarios/${a.eu.id}/remover`, {});
    await ate(() => acesso);
    expect(acesso!.principal).toBeNull();
    expect(m.midia.removidos).toContain(`${a.canalId}:${a.eu.id}`);
    expect(erroDe(await a.c.emitWithAck('vez:pedir', { canalId: a.canalId }))).toBe('FORA_DO_CANAL');
  });

  it('suspender encerra a sessão; tirar a fala derruba só a transmissão', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral')]);
    const adm = await m.entrar('admin.pm');
    await a.c.emitWithAck('vez:pedir', { canalId: a.canalId });
    let perdeu = '';
    a.c.on('vez:perdida', (d) => (perdeu = d.motivo));
    const regra = { corpId: a.eu.corpId, patenteId: null, usuarioId: null, ouvir: true, falar: true };
    await m.api(adm.token, 'PATCH', `/api/canais/${a.canalId}`, { regras: [regra, { ...regra, usuarioId: a.eu.id, falar: false }] });
    await ate(() => perdeu);
    expect(perdeu).toBe('permissao');
    expect(m.midia.falas).toEqual([`${a.canalId}:${a.eu.id}:false`]);
    expect(erroDe(await a.c.emitWithAck('vez:pedir', { canalId: a.canalId }))).toBe('SEM_FALA');

    await m.api(adm.token, 'PATCH', `/api/usuarios/${b.eu.id}`, { suspenso: true });
    await ate(() => b.c.fim && b.c.disconnected);
    expect(b.c.fim!.codigo).toBe('SUSPENSO');
    expect(m.midia.removidos).toContain(`${b.canalId}:${b.eu.id}`);
  });

  it('regra da pessoa vence a da patente, que vence a da corporação', async () => {
    const adm = await m.entrar('admin.pm');
    const { eu } = await m.entrar('pm1');
    const canal = m.dados.canais().find((c) => c.corpIds[0] === eu.corpId)!;
    const base = { corpId: eu.corpId!, patenteId: null, usuarioId: null };
    const ver = async (regras: unknown[]) => {
      const r = await m.api(adm.token, 'PATCH', `/api/canais/${canal.id}`, { regras });
      expect(r.status).toBe(200);
      const c = await m.socket((await m.entrar('pm1')).token);
      return c.canais.find((x) => x.id === canal.id)?.podeFalar;
    };
    expect(await ver([])).toBeUndefined();
    expect(await ver([{ ...base, ouvir: false, falar: false }, { ...base, patenteId: eu.patenteId, ouvir: true, falar: false }])).toBe(false);
    expect(
      await ver([{ ...base, patenteId: eu.patenteId, ouvir: false, falar: false }, { ...base, usuarioId: eu.id, ouvir: true, falar: true }]),
    ).toBe(true);
  });

  it('queda de conexão libera a vez; entrar em outro PC encerra o anterior', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Geral'), m.radio('pm2', 'Geral')]);
    await a.c.emitWithAck('vez:pedir', { canalId: a.canalId });
    a.c.disconnect();
    await ate(() => b.c.canais.length && !b.c.canais.find((c) => c.id === a.canalId)!.vez);
    expect(erroDe(await b.c.emitWithAck('vez:pedir', { canalId: a.canalId }))).toBe('OK');
    await m.radio('pm2', 'Geral');
    await ate(() => b.c.fim);
    expect(b.c.fim!.codigo).toBe('SUBSTITUIDA');
    expect(m.instancia.vez.atual(a.canalId)).toBeNull();
  });

  it('canal integrado junta duas corporações', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Integração'), m.radio('pc1', 'Integração')]);
    expect(a.canalId).toBe(b.canalId);
    await a.c.emitWithAck('vez:pedir', { canalId: a.canalId });
    await ate(() => b.c.canais.find((c) => c.id === a.canalId)?.vez);
    expect(b.c.canais.find((c) => c.id === a.canalId)!.vez!.corpSigla).toBe('PM');
  });

  it('emergência: destaca, tem prioridade, limite contra spam e só dono ou administrador encerra', async () => {
    const [a, b] = await Promise.all([m.radio('pm1', 'Integração'), m.radio('pc1', 'Integração')]);
    const canalId = a.canalId;
    let alerta = 0;
    b.c.on('emergencia', () => alerta++);
    await b.c.emitWithAck('vez:pedir', { canalId });
    expect(erroDe(await a.c.emitWithAck('vez:pedir', { canalId }))).toBe('OCUPADO');
    expect(erroDe(await a.c.emitWithAck('emergencia:iniciar', { canalId }))).toBe('OK');
    await ate(() => alerta === 1);
    expect(erroDe(await a.c.emitWithAck('vez:pedir', { canalId }))).toBe('OK');
    expect(erroDe(await b.c.emitWithAck('emergencia:encerrar', { canalId, usuarioId: a.eu.id }))).toBe('PROIBIDO');
    const [admPc, admPm] = await Promise.all([m.radio('admin.pc', 'Integração'), m.radio('admin.pm', 'Integração')]);
    expect(erroDe(await admPc.c.emitWithAck('emergencia:encerrar', { canalId, usuarioId: a.eu.id }))).toBe('PROIBIDO');
    expect(erroDe(await admPm.c.emitWithAck('emergencia:encerrar', { canalId, usuarioId: a.eu.id }))).toBe('OK');
    await ate(() => b.c.canais.find((c) => c.id === canalId)!.emergencias.length === 0);
    expect(erroDe(await a.c.emitWithAck('emergencia:iniciar', { canalId }))).toBe('ESPERE');
    await espera(50);
    expect(alerta).toBe(1);
  });
});
