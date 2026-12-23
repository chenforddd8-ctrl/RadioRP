// Prova que o servidor corta a voz mesmo de um app adulterado que ignore os avisos.
// Conecta direto no LiveKit com o acesso recebido, sem usar o app. Uso: node scripts/expulsao.mjs
import { createRequire } from 'node:module';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL, RAIZ, subir } from './servicos.mjs';

const { io } = createRequire(join(RAIZ, 'apps/server/package.json'))('socket.io-client');
rmSync(join(LOCAL, 'expulsao'), { recursive: true, force: true });
mkdirSync(join(LOCAL, 'expulsao'), { recursive: true });
const s = await subir({ banco: join(LOCAL, 'expulsao', 'radio.db') });
let falhas = 0;
const conferir = (nome, ok) => (console.log(`${ok ? 'OK   ' : 'FALHA'} ${nome}`), ok || falhas++);
try {
  const api = async (token, metodo, caminho, corpo) =>
    (await fetch(s.url + caminho, { method: metodo, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: corpo && JSON.stringify(corpo) })).json();
  const entrar = (usuario) => api(null, 'POST', '/api/entrar', { usuario, senha: 'teste1234' });
  const voz = ({ url, token }) =>
    new Promise((r) => {
      const w = new WebSocket(`${url}/rtc?access_token=${token}&protocol=15&sdk=js&auto_subscribe=1`);
      w.fechou = new Promise((f) => w.addEventListener('close', () => f(Date.now())));
      w.addEventListener('message', () => r(w), { once: true });
      w.addEventListener('error', () => r(null));
    });
  const [membro, adm] = await Promise.all([entrar('pm1'), entrar('admin.pm')]);
  const c = io(s.url, { auth: { token: membro.token }, transports: ['websocket'] });
  const canais = await new Promise((r) => c.once('canais', r));
  const r = await c.emitWithAck('radio:entrar', { principal: canais[0].id, secundarios: [canais[1].id] });
  const [a, b] = await Promise.all(r.acessos.map(voz));
  conferir('entra na voz com o acesso dado pelo servidor', !!a && !!b);
  const outra = r.acessos[0].token.split('.');
  outra[1] = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(outra[1], 'base64url')), video: { roomJoin: true, room: 'canal-4' } })).toString('base64url');
  conferir('acesso alterado para outro canal é recusado', !(await voz({ url: r.acessos[0].url, token: outra.join('.') })));
  const t = Date.now();
  await api(adm.token, 'POST', `/api/usuarios/${membro.eu.id}/remover`, {});
  const fim = await Promise.race([Promise.all([a.fechou, b.fechou]), new Promise((x) => setTimeout(x, 4000))]);
  conferir(`removido é expulso das duas salas de voz (${fim ? Math.max(...fim) - t : '>4000'} ms)`, !!fim);
  const volta = await voz(r.acessos[0]);
  const segundos = volta && (await Promise.race([volta.fechou, new Promise((x) => setTimeout(x, 6000))]));
  conferir(`acesso antigo não serve mais ${volta ? '(entrou e foi expulso)' : '(recusado)'}`, !volta || !!segundos);
  c.disconnect();
} finally {
  await s.pararTudo();
}
process.exit(falhas ? 1 : 0);
