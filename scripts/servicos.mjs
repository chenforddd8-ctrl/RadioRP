// Sobe LiveKit e o servidor no próprio PC, com segredos novos a cada execução. Usado por local.mjs e e2e.mjs.
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const RAIZ = resolve(import.meta.dirname, '..');
export const LOCAL = join(RAIZ, '.local');
const LK = { versao: '1.14.1', sha256: 'e97e314cde8907ed0a99aebca43f569f9e1ddb0a04e995c37bd04c4acf202734' };

export async function obterLiveKit() {
  if (process.env.LIVEKIT_BIN) return process.env.LIVEKIT_BIN;
  const pasta = join(LOCAL, `livekit-${LK.versao}`);
  const exe = join(pasta, 'livekit-server.exe');
  if (existsSync(exe)) return exe;
  if (process.platform !== 'win32') throw new Error('Fora do Windows, instale o livekit-server e defina LIVEKIT_BIN.');
  const nome = `livekit_${LK.versao}_windows_amd64.zip`;
  console.log('Baixando o servidor de voz LiveKit (20 MB, só na primeira vez)…');
  const r = await fetch(`https://github.com/livekit/livekit/releases/download/v${LK.versao}/${nome}`);
  if (!r.ok) throw new Error(`Não consegui baixar o LiveKit (${r.status}). Confira sua internet.`);
  const b = Buffer.from(await r.arrayBuffer());
  if (createHash('sha256').update(b).digest('hex') !== LK.sha256) throw new Error('O arquivo do LiveKit veio diferente do esperado. Nada foi executado.');
  mkdirSync(pasta, { recursive: true });
  writeFileSync(join(pasta, nome), b);
  execFileSync('tar', ['-xf', join(pasta, nome), '-C', pasta]);
  rmSync(join(pasta, nome));
  return exe;
}

const SEGREDO = randomBytes(32).toString('hex');
const PORTAS = { api: 3000, voz: 7880 };
const url = `http://localhost:${PORTAS.api}`;

async function esperar(endereco, segundos = 25) {
  for (let i = 0; i < segundos * 5; i++) {
    try {
      if ((await fetch(endereco)).ok) return;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`O serviço em ${endereco} não respondeu. Outro programa pode estar usando a porta.`);
}

export async function subir({ banco, log = 'ignore' }) {
  const lk = await obterLiveKit();
  mkdirSync(LOCAL, { recursive: true });
  const conf = join(LOCAL, 'livekit.yaml');
  writeFileSync(
    conf,
    [
      `port: ${PORTAS.voz}`,
      'rtc:',
      '  tcp_port: 7881',
      '  udp_port: 7882',
      '  use_external_ip: false',
      '  enable_loopback_candidate: true',
      'token_revocation:',
      '  enabled: true',
      'keys:',
      `  local: ${SEGREDO}`,
      'logging:',
      '  level: warn',
    ].join('\n'),
  );
  const env = {
    ...process.env,
    BANCO: banco,
    PORT: String(PORTAS.api),
    HOST: '127.0.0.1',
    LIVEKIT_URL: `http://127.0.0.1:${PORTAS.voz}`,
    LIVEKIT_PUBLIC_URL: `ws://localhost:${PORTAS.voz}`,
    LIVEKIT_API_KEY: 'local',
    LIVEKIT_API_SECRET: SEGREDO,
  };
  const servidor = join(RAIZ, 'apps/server');
  const filhos = {};
  const iniciarVoz = () => (filhos.voz = spawn(lk, ['--config', conf], { stdio: log, windowsHide: true }));
  const iniciarApi = () => (filhos.api = spawn(process.execPath, [join(servidor, 'dist/index.js')], { cwd: servidor, env, stdio: log, windowsHide: true }));
  const parar = async (qual) => {
    const f = filhos[qual];
    if (!f || f.exitCode !== null || f.signalCode) return;
    const fim = new Promise((r) => f.once('exit', r));
    f.kill();
    await fim;
  };
  execFileSync(process.execPath, [join(servidor, 'dist/cli.js'), 'exemplo'], { env, cwd: servidor, stdio: log });
  iniciarVoz();
  iniciarApi();
  const pronto = () => Promise.all([esperar(`${url}/api/saude`), esperar(`http://127.0.0.1:${PORTAS.voz}/`)]);
  try {
    await pronto();
  } catch (e) {
    await Promise.all([parar('voz'), parar('api')]);
    throw e;
  }
  return {
    url,
    parar,
    pararTudo: () => Promise.all([parar('voz'), parar('api')]),
    religar: async (qual) => {
      await parar(qual);
      (qual === 'api' ? iniciarApi : iniciarVoz)();
      await pronto();
    },
  };
}
export const versaoNode = () => readFileSync(join(RAIZ, '.node-version'), 'utf8').trim();
