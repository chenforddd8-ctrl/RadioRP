// npm run local: sobe tudo neste PC e abre duas janelas do app, cada uma com seu perfil.
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL, RAIZ, subir } from './servicos.mjs';

for (const app of ['server', 'desktop']) {
  const pasta = join(RAIZ, 'apps', app);
  if (!existsSync(join(pasta, 'dist')) || process.argv.includes('--compilar'))
    execFileSync(process.execPath, ['build.mjs'], { cwd: pasta, stdio: 'inherit' });
}
const servicos = await subir({ banco: join(LOCAL, 'radio.db') });
console.log(`
  Rádio RP rodando neste PC (${servicos.url})

  Entre com uma conta em cada janela. Senha de todas: teste1234
    pm1, pm2 ......... membros da Polícia Militar
    pc1, prf1 ........ membros da Polícia Civil e da PRF
    admin.pm ......... administrador da Polícia Militar
    geral ............ Administrador Geral

  Dica: use fone. As duas janelas usam o mesmo microfone e a mesma tecla de falar,
  então troque a tecla de uma delas em Configurações.

  Para encerrar, feche as duas janelas ou aperte Ctrl+C aqui.
`);
const electron = createRequire(import.meta.url)('electron');
const janelas = ['A', 'B'].map((p) => spawn(electron, [join(RAIZ, 'apps/desktop'), `--perfil=${p}`, ...(process.env.RADIO_ARGS?.split(' ') ?? [])], { stdio: 'ignore' }));
let encerrando = false;
const encerrar = async () => {
  if (encerrando) return;
  encerrando = true;
  janelas.forEach((j) => j.kill());
  await servicos.pararTudo();
  process.exit(0);
};
process.on('SIGINT', encerrar);
await Promise.all(janelas.map((j) => new Promise((r) => j.once('exit', r))));
await encerrar();
