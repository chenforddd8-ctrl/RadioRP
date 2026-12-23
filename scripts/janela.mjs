// Abre o app para teste: perfil descartável, fora da área visível e sem roubar o foco.
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RAIZ } from './servicos.mjs';

export async function abrirApp(perfil, config = {}, extras = []) {
  const pasta = join(process.env.APPDATA, `Radio RP - ${perfil}`);
  rmSync(pasta, { recursive: true, force: true });
  mkdirSync(pasta, { recursive: true });
  writeFileSync(join(pasta, 'config.json'), JSON.stringify({ config: { servidor: 'http://localhost:3000', bandeja: false, ...config } }));
  const args = [`--perfil=${perfil}`, '--use-fake-device-for-media-stream', '--mute-audio', '--oculto', ...extras];
  const exe = process.env.APP_EXE;
  const app = await electron.launch({
    executablePath: exe ?? createRequire(import.meta.url)('electron'),
    args: exe ? args : [join(RAIZ, 'apps/desktop'), ...args],
  });
  let fechando = false;
  app.process().once('exit', (c) => fechando || console.log(`      [${perfil}] o app fechou sozinho: código ${c}`));
  const p = await app.firstWindow();
  await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w.setSkipTaskbar(true);
    w.setPosition(-6000, 0);
    w.showInactive();
  });
  p.on('pageerror', (e) => console.log(`      [${perfil}] erro na tela: ${e.message}`));
  p.setDefaultTimeout(12_000);
  const fechar = async () => {
    fechando = true;
    await app.close().catch(() => {});
    rmSync(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  return { app, p, pasta, fechar };
}
