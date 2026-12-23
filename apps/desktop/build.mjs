import { build as esbuild } from 'esbuild';
import { build as vite } from 'vite';
import react from '@vitejs/plugin-react';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { gerarIcones } from './build/icones.mjs';

// Endereço que já vem preenchido no app. Defina RADIO_SERVER_URL antes de gerar o instalador.
const servidor = (process.env.RADIO_SERVER_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
if (!/^https?:\/\/[^\s/]+$/.test(servidor)) throw new Error(`RADIO_SERVER_URL inválido: ${servidor}. Exemplo: https://radio.seudominio.com`);

rmSync('dist', { recursive: true, force: true });
await vite({
  configFile: false,
  root: 'src/renderer',
  base: './',
  plugins: [react()],
  logLevel: 'warn',
  build: { outDir: resolve('dist/renderer'), emptyOutDir: true, target: 'chrome140', chunkSizeWarningLimit: 2000 },
});
const comum = { bundle: true, platform: 'node', format: 'cjs', target: 'node22', minify: true, logLevel: 'warning' };
await esbuild({
  ...comum,
  entryPoints: ['src/main/main.ts'],
  outfile: 'dist/main.cjs',
  external: ['electron', 'koffi', 'uiohook-napi'],
  define: { __SERVIDOR_PADRAO__: JSON.stringify(servidor) },
});
await esbuild({ ...comum, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs', external: ['electron'] });
gerarIcones('dist/icones', 'build/icone.ico');
console.log(`App compilado. Servidor padrão: ${servidor}`);
