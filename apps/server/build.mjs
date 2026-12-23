import { build } from 'esbuild';

// Só para rodar no próprio PC. Na Cloudflare, quem monta o servidor é o wrangler, a partir de src/worker.ts.
await build({
  entryPoints: ['src/worker.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'browser',
  conditions: ['workerd', 'worker', 'browser'],
  target: 'es2024',
  format: 'esm',
  external: ['cloudflare:*', 'node:*'],
  loader: { '.wasm': 'copy' },
  assetNames: '[name]',
});
console.log('Servidor compilado em apps/server/dist');
