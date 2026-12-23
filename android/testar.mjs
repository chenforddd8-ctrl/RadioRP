// Prova que o celular e o PC se entendem: a conexão do app de Android conversa, pelo servidor de verdade,
// com a conexão do app de PC. Roda no computador, sem celular. Precisa de JAVA_HOME e JSON_JAR.
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { LOCAL, RAIZ, subir } from '../scripts/servicos.mjs';

const fora = join(LOCAL, 'android');
rmSync(fora, { recursive: true, force: true });
mkdirSync(join(fora, 'classes'), { recursive: true });
const jdk = (n) => join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? `${n}.exe` : n);
const cp = [process.env.JSON_JAR, join(RAIZ, 'android/lib/concentus-1.0.2.jar'), join(fora, 'classes')].join(delimiter);
const src = join(RAIZ, 'android/src/br/com/radiorp');
execFileSync(jdk('javac'), ['--release', '11', '-encoding', 'UTF-8', '-cp', cp, '-d', join(fora, 'classes'), ...['Linha', 'Http', 'Opus'].map((n) => join(src, `${n}.java`)), join(RAIZ, 'android/teste/TesteLinha.java')], { stdio: 'inherit' });
await build({ entryPoints: [join(RAIZ, 'packages/shared/src/conexao.ts')], bundle: true, format: 'esm', outfile: join(fora, 'conexao.mjs') });
const { Conexao } = await import(pathToFileURL(join(fora, 'conexao.mjs')));

const s = await subir({ banco: join(fora, 'dados') });
const java = spawn(jdk('java'), ['-Xmx96m', '-cp', cp, 'br.com.radiorp.TesteLinha', s.url], { stdio: ['pipe', 'pipe', 'inherit'] });
const linhas = [];
java.stdout.setEncoding('utf8').on('data', (d) => linhas.push(...d.split(/\r?\n/).filter(Boolean)));
let usadas = 0;
const ate = async (cond, oque) => {
  const fim = Date.now() + 12_000;
  while (!cond()) {
    const ruim = linhas.find((l) => l.startsWith('FALHA'));
    if (ruim || Date.now() > fim) throw new Error(ruim ?? `não aconteceu: ${oque}. Últimas: ${linhas.slice(-5).join(' | ')}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const linha = async (inicio) => {
  await ate(() => linhas.slice(usadas).some((l) => l.startsWith(inicio)), inicio);
  usadas = linhas.findIndex((l, i) => i >= usadas && l.startsWith(inicio)) + 1;
};
const manda = (c) => java.stdin.write(`${c}\n`);
let pc;
try {
  const r = await (await fetch(`${s.url}/api/entrar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario: 'pm2', senha: 'teste1234', manter: false }) })).json();
  pc = new Conexao(s.url, r.token, { reconectar: true });
  let canais = [];
  const vozes = [];
  pc.on('canais', (c) => (canais = c));
  pc.on('vez', ({ canalId, vez }) => (canais = canais.map((c) => (c.id === canalId ? { ...c, vez } : c))));
  pc.on('voz', (v) => vozes.push(v));
  await ate(() => canais.length, 'canais no PC');
  const geral = () => canais.find((c) => c.nome === 'Geral');
  const canalId = geral().id;
  const entrar = async () => {
    if (!(await pc.emitWithAck('radio:entrar', { principal: canalId, secundarios: [] })).ok) throw new Error('PC não entrou');
  };
  await entrar();
  await linha('DENTRO');
  console.log('OK    Celular entra com a conta e os dois ficam no mesmo canal');

  manda('falar');
  await linha('VEZ OK');
  await ate(() => geral().vez, 'PC ver quem fala');
  if ((await pc.emitWithAck('vez:pedir', { canalId })).codigo !== 'OCUPADO') throw new Error('PC não recebeu OCUPADO');
  await ate(() => vozes.length === 50 && !geral().vez, '50 pedaços no PC');
  if (!vozes.every((v, i) => v.som.length === 120 && v.som[0] === i && v.inicio === (i === 0))) throw new Error('voz chegou diferente');
  console.log('OK    Celular fala: o PC recebe tudo, em ordem, e vê OCUPADO se tentar junto');

  const pcFala = async () => {
    if (!(await pc.emitWithAck('vez:pedir', { canalId })).ok) throw new Error('PC sem vez');
    for (let i = 0; i < 50; i++) {
      pc.enviarVoz(canalId, i === 0, new Uint8Array(90).fill(i));
      if (i === 25) manda('falar');
      await new Promise((x) => setTimeout(x, 40));
    }
    pc.emit('vez:soltar', { canalId });
  };
  await pcFala();
  await linha('VEZ OCUPADO');
  await linha('OUVIU 50');
  console.log('OK    PC fala: o celular recebe tudo, em ordem, e vê OCUPADO se tentar junto');

  await s.parar();
  await linha('CAIU');
  await s.religar();
  await linha('DENTRO');
  await ate(() => pc.connected, 'PC voltar');
  await entrar();
  await pcFala();
  await linha('OUVIU 50');
  console.log('OK    Servidor cai e volta: o celular reconecta sozinho e ouve de novo');
  manda('sair');
  await linha('FIM');
  console.log('OK    Encerra sem deixar nada pendurado');
} catch (e) {
  console.log(`FALHA ${e.message}`);
  process.exitCode = 1;
} finally {
  pc?.disconnect();
  java.kill();
  await s.parar();
}
process.exit();
