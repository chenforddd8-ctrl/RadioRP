import { build } from 'esbuild';

// Junta o servidor e o pacote compartilhado; as bibliotecas continuam em node_modules.
await build({
  entryPoints: ['src/index.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  external: ['@node-rs/argon2', 'fastify', '@fastify/*', 'socket.io', 'livekit-server-sdk', 'zod'],
});
console.log('Servidor compilado em apps/server/dist');