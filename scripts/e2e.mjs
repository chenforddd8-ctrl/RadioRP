// Teste de ponta a ponta: duas janelas reais do app, voz real pelo LiveKit e microfone simulado.
// Uso: npm run e2e   (ou, para testar o app instalado: APP_EXE="C:\...\Radio RP.exe" npm run e2e)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL, subir } from './servicos.mjs';
import { abrirApp } from './janela.mjs';

const FOTOS = process.env.FOTOS || join(LOCAL, 'fotos');
// F23 e F24 não existem em teclados comuns: os testes não atrapalham quem está usando o PC.
const { F23, F24 } = createRequire(import.meta.url)('uiohook-napi').UiohookKey;
const LOTE = process.env.LOTE?.split(',').map(Number);
let numero = 0;
const resultados = [];
const t0 = Date.now();
async function passo(nome, fn) {
  numero++;
  if (LOTE && numero !== 1 && !LOTE.includes(numero)) return;
  try {
    const extra = await fn();
    resultados.push(true);
    console.log(`OK    ${nome}${extra ? `  (${extra})` : ''}`);
  } catch (e) {
    resultados.push(false);
    console.log(`FALHA ${nome}\n      ${String(e.message ?? e).split('\n').slice(0, 4).join('\n      ')}`);
  }
}
const exigir = (c, m) => {
  if (!c) throw new Error(m);
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Som parecido com fala (harmônicos com "sílabas"), para o redutor de ruído não apagar. */
function gravarWav(arquivo) {
  const taxa = 48000;
  const n = taxa * 6;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(taxa, 24); b.writeUInt32LE(taxa * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let fase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / taxa;
    fase += (2 * Math.PI * (140 + 40 * Math.sin(2 * Math.PI * 0.7 * t))) / taxa;
    const silaba = Math.max(0, Math.sin(2 * Math.PI * 3.5 * t)) ** 0.5;
    let s = 0;
    for (let h = 1; h <= 18; h++) s += Math.sin(fase * h) / h ** 0.7;
    b.writeInt16LE(Math.max(-1, Math.min(1, s * silaba * 0.16)) * 32767, 44 + i * 2);
  }
  writeFileSync(arquivo, b);
}

const abrir = (perfil, wav) =>
  abrirApp(perfil, { ptt: { tipo: 'tecla', codigo: F24, nome: 'F24' } }, [`--use-file-for-fake-audio-capture=${wav}`]);
async function login(p, usuario) {
  await p.getByLabel('Usuário').fill(usuario);
  await p.getByLabel('Senha').fill('teste1234');
  await p.getByRole('button', { name: 'Entrar no rádio' }).click();
  await p.getByRole('heading', { name: 'Canais' }).waitFor();
}
const canal = async (p, nome) => {
  await p.locator('.canal .entrar').filter({ hasText: nome }).first().click();
  await p.locator('.canal.atual').filter({ hasText: nome }).waitFor();
  await p.locator('.sinal[data-voz="true"]').waitFor();
  await dormir(500);
};
const estado = (p, e, ms = 6_000) => p.locator(`[data-estado="${e}"]`).waitFor({ timeout: ms });
const estadoAtual = (p) => p.locator('[data-estado]').getAttribute('data-estado');
const falar = async (p) => {
  await p.locator('.falar').hover();
  await p.mouse.down();
};
/** Maior nível de áudio recebido durante o período (0 a 1). */
const nivel = (p, ms) =>
  p.evaluate(async (ms) => {
    let max = 0;
    const fim = performance.now() + ms;
    while (performance.now() < fim) {
      max = Math.max(max, Number(document.querySelector('#nivel-recebido')?.dataset.nivel ?? 0));
      await new Promise((r) => setTimeout(r, 30));
    }
    return max;
  }, ms);

/** Aperta F24 pelo próprio Windows, enquanto outro programa qualquer está em foco. */
function apertarNoWindows(segurarMs) {
  const ps = `
Add-Type -Namespace W -Name U -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, System.IntPtr e); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint p);'
$p = 0; [void][W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(), [ref]$p)
[Console]::Out.WriteLine("FOCO=$p;"); [Console]::Out.WriteLine('APERTOU'); [W.U]::keybd_event(0x87,0x76,0,0)
Start-Sleep -Milliseconds ${segurarMs}
[W.U]::keybd_event(0x87,0x76,2,0); [Console]::Out.WriteLine('SOLTOU')`;
  const f = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true });
  let saida = '';
  f.stdout.on('data', (d) => (saida += d));
  f.stderr.on('data', (d) => (saida += d));
  return {
    ate: async (t) => {
      for (let i = 0; i < 1500 && !saida.includes(t); i++) await dormir(15);
      exigir(saida.includes(t), `O programa auxiliar não respondeu: ${saida}`);
      return saida;
    },
  };
}

const OUVE = 0.35;
const SILENCIO = 0.05;
let servicos, a, b;
try {
  rmSync(join(LOCAL, 'e2e'), { recursive: true, force: true });
  mkdirSync(join(LOCAL, 'e2e'), { recursive: true });
  mkdirSync(FOTOS, { recursive: true });
  const wav = join(LOCAL, 'e2e', 'fala.wav');
  gravarWav(wav);
  servicos = await subir({ banco: join(LOCAL, 'e2e', 'radio.db'), log: process.env.VERBOSO ? 'inherit' : 'ignore' });
  const api = async (token, metodo, caminho, corpo) => {
    const r = await fetch(servicos.url + caminho, {
      method: metodo,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(corpo && { 'content-type': 'application/json' }) },
      body: corpo && JSON.stringify(corpo),
    });
    return { status: r.status, corpo: await r.json() };
  };
  const entrar = async (usuario) => (await api(null, 'POST', '/api/entrar', { usuario, senha: 'teste1234' })).corpo;

  [a, b] = await Promise.all([abrir('teste-a', wav), abrir('teste-b', wav)]);
  await passo('Duas janelas entram com contas diferentes no mesmo canal', async () => {
    await Promise.all([login(a.p, 'pm1'), login(b.p, 'pm2')]);
    await Promise.all([canal(a.p, 'Geral'), canal(b.p, 'Geral')]);
  });
  await passo('Sem apertar a tecla, nada é transmitido', async () => {
    const n = await nivel(b.p, 1500);
    exigir(n < SILENCIO, `nível ${n}`);
    return `nível ${n.toFixed(2)}`;
  });
  await passo('A fala e B ouve; B vê quem está falando', async () => {
    await falar(a.p);
    await Promise.all([estado(a.p, 'TRANSMITINDO'), estado(b.p, 'RECEBENDO')]);
    const n = await nivel(b.p, 1500);
    const quem = await b.p.locator('.visor .quem').innerText();
    await b.p.screenshot({ path: join(FOTOS, 'recebendo.png') });
    await a.p.screenshot({ path: join(FOTOS, 'transmitindo.png') });
    exigir(n > OUVE, `nível ${n}`);
    exigir(/PM-023 Almeida/.test(quem) && /Sargento/.test(quem) && /PM/.test(quem), quem);
    return `nível ${n.toFixed(2)}`;
  });
  await passo('Com A falando, B aperta e recebe OCUPADO', async () => {
    await falar(b.p);
    await estado(b.p, 'OCUPADO');
    await b.p.screenshot({ path: join(FOTOS, 'ocupado.png') });
    await b.p.mouse.up();
    exigir((await estadoAtual(a.p)) === 'TRANSMITINDO', 'A perdeu a vez');
  });
  await passo('Ao soltar, o áudio para', async () => {
    await a.p.mouse.up();
    await estado(b.p, 'LIVRE');
    await dormir(500);
    const n = await nivel(b.p, 1200);
    exigir(n < SILENCIO, `nível ${n}`);
  });
  await passo('B fala e A ouve (sentido contrário)', async () => {
    await falar(b.p);
    await estado(a.p, 'RECEBENDO');
    const n = await nivel(a.p, 1200);
    await b.p.mouse.up();
    exigir(n > OUVE, `nível ${n}`);
    return `nível ${n.toFixed(2)}`;
  });
  await passo('Os dois apertam juntos: só um transmite', async () => {
    await estado(a.p, 'LIVRE');
    await Promise.all([a.p.locator('.falar').hover(), b.p.locator('.falar').hover()]);
    await Promise.all([a.p.mouse.down(), b.p.mouse.down()]);
    await dormir(400);
    const e = [await estadoAtual(a.p), await estadoAtual(b.p)].sort();
    await Promise.all([a.p.mouse.up(), b.p.mouse.up()]);
    exigir(e.join() === 'OCUPADO,TRANSMITINDO', e.join());
  });
  await passo('Quem está em outro canal não ouve', async () => {
    await canal(b.p, 'Operações');
    await falar(a.p);
    await estado(a.p, 'TRANSMITINDO');
    const n = await nivel(b.p, 1500);
    await a.p.mouse.up();
    exigir(n < SILENCIO, `nível ${n}`);
    return `nível ${n.toFixed(2)}`;
  });
  await passo('Canal secundário: B escuta "Geral" sem sair de "Operações"', async () => {
    await b.p.getByRole('button', { name: 'Escutar também Geral' }).click();
    await b.p.getByRole('button', { name: 'Parar de escutar Geral' }).waitFor();
    await dormir(1500);
    await falar(a.p);
    await estado(a.p, 'TRANSMITINDO');
    const n = await nivel(b.p, 1500);
    await b.p.getByRole('slider', { name: 'Volume de Geral' }).fill('0');
    await dormir(200);
    const mudo = await nivel(b.p, 800);
    await b.p.getByRole('slider', { name: 'Volume de Geral' }).fill('100');
    await a.p.mouse.up();
    exigir(n > OUVE, `nível ${n}`);
    exigir(mudo < SILENCIO, `com volume zero: ${mudo}`);
    await b.p.getByRole('button', { name: 'Parar de escutar Geral' }).click();
    await canal(b.p, 'Geral');
    return `nível ${n.toFixed(2)}; com volume do canal em zero ${mudo.toFixed(2)}`;
  });
  await passo('Tecla global com outro programa em foco: transmite ao segurar e para ao soltar', async () => {
    // A tecla vale para as duas janelas de teste, então a de B é trocada por outra (F23).
    await b.p.evaluate((codigo) => window.radio.config.gravar({ ptt: { tipo: 'tecla', codigo, nome: 'F23' } }), F23);
    const o = apertarNoWindows(1800);
    await o.ate('APERTOU');
    await Promise.all([estado(a.p, 'TRANSMITINDO', 2000), estado(b.p, 'RECEBENDO', 2000)]);
    const n = await nivel(b.p, 900);
    await o.ate('SOLTOU');
    const t = Date.now();
    await estado(a.p, 'LIVRE', 2000);
    const ms = Date.now() - t;
    exigir(n > OUVE, `nível ${n}`);
    const foco = Number(/FOCO=(\d+)/.exec(await o.ate('SOLTOU'))[1]);
    exigir(foco && foco !== a.app.process().pid && foco !== b.app.process().pid, 'o próprio app estava em foco');
    return `parou ${ms} ms depois de soltar`;
  });
  await passo('Se o Windows não avisar que a tecla foi solta, a transmissão para sozinha', async () => {
    await a.app.evaluate(({ app }) => {
      const { uIOhook } = process.mainModule.require('module').createRequire(app.getAppPath() + '/package.json')('uiohook-napi');
      globalThis.__guardados = uIOhook.listeners('keyup');
      uIOhook.removeAllListeners('keyup');
    });
    const o = apertarNoWindows(900);
    await o.ate('APERTOU');
    await estado(a.p, 'TRANSMITINDO', 2000);
    await o.ate('SOLTOU');
    const t = Date.now();
    await estado(a.p, 'LIVRE', 2000);
    const ms = Date.now() - t;
    await a.app.evaluate(({ app }) => {
      const { uIOhook } = process.mainModule.require('module').createRequire(app.getAppPath() + '/package.json')('uiohook-napi');
      for (const f of globalThis.__guardados) uIOhook.on('keyup', f);
    });
    return `parou em ${ms} ms`;
  });
  await passo('Emergência: segurar 1 s alerta o canal; toque rápido não aciona; A encerra', async () => {
    await a.p.locator('.emergencia').click();
    await dormir(400);
    exigir((await b.p.locator('.faixa-emergencia').count()) === 0, 'acionou com toque rápido');
    await a.p.locator('.emergencia').click({ delay: 1200 });
    await b.p.locator('.faixa-emergencia').waitFor();
    exigir((await b.p.locator('.faixa-emergencia button').count()) === 0, 'B não deveria poder encerrar');
    await falar(b.p);
    await estado(b.p, 'TRANSMITINDO');
    await falar(a.p); // emergência toma a vez
    await Promise.all([estado(a.p, 'TRANSMITINDO'), estado(b.p, 'RECEBENDO')]);
    await b.p.screenshot({ path: join(FOTOS, 'emergencia.png') });
    await Promise.all([a.p.mouse.up(), b.p.mouse.up()]);
    await a.p.locator('.faixa-emergencia button').click();
    await b.p.locator('.faixa-emergencia').waitFor({ state: 'detached' });
  });
  await passo('Queda de internet: mostra SEM CONEXÃO e volta sozinho ao canal, com voz', async () => {
    await Promise.all([servicos.parar('api'), servicos.parar('voz')]);
    await Promise.all([estado(a.p, 'SEM CONEXÃO', 12_000), estado(b.p, 'SEM CONEXÃO', 12_000)]);
    await a.p.screenshot({ path: join(FOTOS, 'sem-conexao.png') });
    await dormir(1500);
    await Promise.all([servicos.religar('api'), servicos.religar('voz')]);
    const t = Date.now();
    await Promise.all([a, b].map((x) => x.p.locator('.canal.atual').filter({ hasText: 'Geral' }).waitFor({ timeout: 25_000 })));
    await Promise.all([a, b].map((x) => x.p.locator('.sinal[data-voz="true"]').waitFor({ timeout: 25_000 })));
    await Promise.all([estado(a.p, 'LIVRE', 25_000), estado(b.p, 'LIVRE', 25_000)]);
    const ms = Date.now() - t;
    await dormir(700);
    await falar(a.p);
    await estado(b.p, 'RECEBENDO');
    const n = await nivel(b.p, 1500);
    await a.p.mouse.up();
    exigir(n > OUVE, `nível ${n}`);
    return `voltou em ${(ms / 1000).toFixed(1)} s; nível ${n.toFixed(2)}`;
  });
  await passo('Modo compacto: janela pequena e sempre no topo, com voz funcionando', async () => {
    await b.p.getByRole('button', { name: 'Modo compacto' }).click();
    await b.p.locator('.compacto').waitFor();
    await falar(a.p);
    await estado(b.p, 'RECEBENDO');
    await b.p.screenshot({ path: join(FOTOS, 'compacto.png') });
    const j = await b.app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return { topo: w.isAlwaysOnTop(), ...w.getBounds() };
    });
    await a.p.mouse.up();
    await b.p.getByRole('button', { name: 'Voltar ao tamanho normal' }).click();
    exigir(j.topo && j.width < 360 && j.height < 190, JSON.stringify(j));
    return `${j.width}x${j.height}`;
  });
  await passo('Membro removido perde o áudio na hora', async () => {
    const adm = await entrar('admin.pm');
    await falar(a.p);
    await estado(b.p, 'RECEBENDO');
    const id = (await api(adm.token, 'GET', `/api/corps/${adm.eu.corpId}/membros`)).corpo.find((m) => m.usuario === 'pm2').id;
    const t = Date.now();
    exigir((await api(adm.token, 'POST', `/api/usuarios/${id}/remover`, {})).status === 200, 'a remoção falhou');
    await b.p.getByRole('heading', { name: 'Você está sem corporação' }).waitFor();
    const ms = Date.now() - t;
    await a.p.mouse.up();
    // O membro sumiu também da sala de voz: A vê só a si mesmo no canal.
    await a.p.waitForFunction(() => document.querySelectorAll('.membros li').length === 1);
    return `${ms} ms`;
  });
  await passo('Canal integrado: PM e Polícia Civil conversam', async () => {
    await b.p.getByRole('button', { name: 'Sair desta conta' }).click();
    await login(b.p, 'pc1');
    await Promise.all([canal(a.p, 'Integração'), canal(b.p, 'Integração')]);
    await falar(a.p);
    await estado(b.p, 'RECEBENDO');
    const n = await nivel(b.p, 1500);
    await a.p.mouse.up();
    exigir(n > OUVE, `nível ${n}`);
    return `nível ${n.toFixed(2)}`;
  });
} finally {
  await Promise.all([a, b].map((x) => x?.fechar()));
  await servicos?.pararTudo();
}
const ok = resultados.filter(Boolean).length;
console.log(`\n${ok} de ${resultados.length} passaram em ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(ok === resultados.length && ok > 0 ? 0 : 1);
