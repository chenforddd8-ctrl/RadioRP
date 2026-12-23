// Testa o APK em um celular virtual já ligado (adb), com o servidor rodando neste computador.
// Do outro lado, a conexão do app de PC ouve e repete tudo. As fotos das telas ficam em android/fotos.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { LOCAL, RAIZ, subir } from '../scripts/servicos.mjs';

const APP = 'br.com.radiorp';
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const fora = join(LOCAL, 'celular');
const fotos = join(RAIZ, 'android/fotos');
rmSync(fora, { recursive: true, force: true });
mkdirSync(fotos, { recursive: true });
await build({ entryPoints: [join(RAIZ, 'packages/shared/src/conexao.ts')], bundle: true, format: 'esm', outfile: join(fora, 'conexao.mjs') });
const { Conexao } = await import(pathToFileURL(join(fora, 'conexao.mjs')));

const s = await subir({ banco: join(fora, 'dados') });
const r = await (await fetch(`${s.url}/api/entrar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario: 'pm2', senha: 'teste1234', manter: false }) })).json();
const pc = new Conexao(s.url, r.token, { reconectar: true });
let canalId;
let ouvidas = [];
let repetidas = 0;
pc.on('canais', (l) => {
  const g = l.find((c) => c.nome === 'Geral');
  if (canalId || !g) return;
  canalId = g.id;
  void pc.emitWithAck('radio:entrar', { principal: canalId, secundarios: [] });
});
const ping = setInterval(() => pc.connected && pc.emitWithAck('radio:ping', {}).catch(() => {}), 3000);
pc.on('voz', (v) => {
  if (v.inicio) ouvidas = [];
  ouvidas.push(v.som.slice());
});
pc.on('vez', async ({ vez }) => {
  if (vez || !ouvidas.length || repetidas) return;
  repetidas = ouvidas.length;
  await espera(300);
  await pc.emitWithAck('vez:pedir', { canalId });
  for (const [i, som] of ouvidas.entries()) {
    pc.enviarVoz(canalId, i === 0, som);
    if (i % 25 === 0) pc.emit('vez:viva', { canalId });
    await espera(40);
  }
  pc.emit('vez:soltar', { canalId });
});

let certo = false;
try {
  adb('install', '-r', '-g', join(RAIZ, 'android/dist/Radio-RP.apk')); // -g já libera o microfone
  adb('shell', 'appops', 'set', APP, 'SYSTEM_ALERT_WINDOW', 'allow');
  // Celular virtual é lento: sem isto, um aviso de "não está respondendo" do sistema cobre a tela.
  adb('shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1');
  adb('logcat', '-c');
  // Sem travar este processo: é ele que faz o papel do PC e do servidor.
  const { execFile } = await import('node:child_process');
  const saida = await new Promise((ok) => execFile('adb', ['shell', 'am', 'instrument', '-w', `${APP}/.Prova`], { timeout: 180_000 }, (e, o, er) => ok(`${o}${er}${e ? e.message : ''}`)));
  console.log(saida.trim());
  certo = saida.includes('TUDO CERTO');
  // Cada pedaço tem 40 ms. Um pouco de folga para o finzinho que ainda sai depois de soltar.
  const media = ouvidas.reduce((n, x) => n + x.length, 0) / (ouvidas.length || 1);
  console.log(`      O PC recebeu ${repetidas} pedaços na primeira fala; média de ${Math.round(media)} bytes na última`);
  const noAr = Number(/NO AR (\d+)/.exec(saida)?.[1] ?? 0);
  if (certo && (noAr < 1500 || Math.abs(repetidas * 40 - noAr) > 500)) {
    certo = false;
    console.log('FALHA quantidade de pedaços não bate com o tempo de fala');
  }
  if (!certo) {
    const log = adb('logcat', '-d').split('\n').filter((l) => /RadioRP|AndroidRuntime|br\.com\.radiorp/.test(l)).slice(-60).join('\n');
    console.log(log);
    // Aparece na página da execução, sem precisar abrir o registro inteiro.
    const nosso = adb('logcat', '-d', '-v', 'time', 'RadioRP:V', 'AndroidRuntime:E', 'CCodec:W', 'Codec2Client:W', 'C2SoftOpusEnc:W', '*:S').split('\n').slice(-45).join('\n');
    const resumo = `${saida.split('INSTRUMENTATION').join('')}\n${nosso}`;
    console.log(`::error title=Teste no celular virtual::${resumo.slice(0, 6000).replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A')}`);
  }
} catch (e) {
  console.log(`::error title=Teste no celular virtual::${String(e.message).slice(0, 2000).replaceAll('\n', '%0A')}`);
}
try {
  adb('pull', `/sdcard/Android/data/${APP}/files/.`, fotos);
} catch (e) {
  console.log(`Sem fotos: ${e.message}`);
}
clearInterval(ping);
pc.disconnect();
await s.parar();
process.exit(certo ? 0 : 1);
