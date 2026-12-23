import { criarApp } from './app';
import { MidiaLiveKit } from './midia';

function obrigatoria(nome: string): string {
  const v = process.env[nome];
  if (!v) {
    console.error(`Falta a variável de ambiente ${nome}. Veja o arquivo .env.example.`);
    process.exit(1);
  }
  return v;
}

const segredo = obrigatoria('LIVEKIT_API_SECRET');
if (segredo.length < 32) {
  console.error('LIVEKIT_API_SECRET precisa ter pelo menos 32 caracteres.');
  process.exit(1);
}
const { app, dados } = await criarApp({
  banco: process.env.BANCO ?? './dados/radio.db',
  log: true,
  midia: new MidiaLiveKit(
    obrigatoria('LIVEKIT_PUBLIC_URL'),
    process.env.LIVEKIT_URL ?? 'http://127.0.0.1:7880',
    obrigatoria('LIVEKIT_API_KEY'),
    segredo,
    (m, e) => app.log.error(e, m),
  ),
});

await app.listen({ host: process.env.HOST ?? '127.0.0.1', port: Number(process.env.PORT ?? 3000) });
console.log(`Rádio RP no ar em ${app.listeningOrigin}`);
if (dados.totalGeraisAtivos() === 0)
  app.log.warn('Ainda não existe Administrador Geral. Crie um com o comando "criar-admin" (veja o LEIA-ME).');

for (const s of ['SIGINT', 'SIGTERM'] as const)
  process.once(s, () => {
    setTimeout(() => process.exit(0), 5_000).unref();
    void app.close().then(() => process.exit(0));
  });