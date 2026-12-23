// Roda o servidor no próprio PC, no mesmo motor usado pela Cloudflare. Usado por local.mjs e pelos testes.
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { subirBotFalso } from './bot-falso.mjs';

export const RAIZ = resolve(import.meta.dirname, '..');
export const LOCAL = join(RAIZ, '.local');
const PORTA = 3000;

/** `banco` é a pasta onde ficam os dados. */
export async function subir({ banco }) {
  mkdirSync(banco, { recursive: true });
  const dist = join(RAIZ, 'apps/server/dist');
  // As mesmas datas e opções que vão para a Cloudflare.
  const conf = JSON.parse(readFileSync(join(RAIZ, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  const bot = await subirBotFalso();
  let mf;
  const iniciar = async () => {
    mf = new Miniflare(convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: PORTA,
      modulesRoot: dist,
      modules: [
        { type: 'ESModule', path: join(dist, 'worker.js') },
        ...readdirSync(dist).filter((n) => n.endsWith('.wasm')).map((n) => ({ type: 'CompiledWasm', path: join(dist, n) })),
      ],
      compatibilityDate: conf.compatibility_date,
      compatibilityFlags: conf.compatibility_flags,
      durableObjects: { RADIO: { className: 'RadioRP', useSQLite: true } },
      resourcePersistencePath: banco,
      bindings: { EXEMPLO: '1', CODIGO_ADMIN: 'codigo-de-teste-local', BOT_API_URL: bot.url, BOT_API_CHAVE: bot.chave },
    }));
    try {
      await mf.ready;
      const r = await fetch(`http://localhost:${PORTA}/api/saude`);
      if (!r.ok) throw new Error(`o servidor respondeu ${r.status}`);
    } catch (e) {
      await parar();
      throw new Error(`O servidor não iniciou. Outro programa pode estar usando a porta ${PORTA}. (${e.message})`);
    }
  };
  const parar = async () => {
    const m = mf;
    mf = null;
    await m?.dispose();
  };
  await iniciar().catch(async (e) => {
    await bot.parar();
    throw e;
  });
  // "parar" também simula uma queda só do servidor, então o bot de mentira continua; ele não segura o processo aberto.
  return { url: `http://localhost:${PORTA}`, parar, religar: iniciar, bot };
}
