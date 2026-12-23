import { Buffer } from 'node:buffer';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { computeHash } from 'argon2id/lib/setup.js';

// Argon2id com os parâmetros recomendados pela OWASP.
const M = 19_456;
const T = 2;
const P = 1;

let calcular: computeHash | null = null;
/** O cálculo roda em WebAssembly, e cada ambiente carrega esse arquivo do seu jeito. Chame uma vez, ao iniciar. */
export const usarArgon2 = (f: computeHash) => void (calcular = f);

const rodar = (senha: string, salt: Uint8Array, m: number, t: number, p: number, tam: number) => {
  if (!calcular) throw new Error('O Argon2 não foi carregado.');
  return calcular({ password: new TextEncoder().encode(senha), salt, parallelism: p, passes: t, memorySize: m, tagLength: tam });
};
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/=+$/, '');

/** Devolve no formato padrão: $argon2id$v=19$m=…,t=…,p=…$sal$resultado */
export function gerarHash(senha: string): string {
  const salt = new Uint8Array(randomBytes(16));
  return `$argon2id$v=19$m=${M},t=${T},p=${P}$${b64(salt)}$${b64(rodar(senha, salt, M, T, P, 32))}`;
}
export function conferirSenha(hash: string, senha: string): boolean {
  const x = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/.exec(hash);
  if (!x || new TextEncoder().encode(senha).length < 8) return false; // nenhuma senha válida é menor que isso
  const certo = new Uint8Array(Buffer.from(x[5], 'base64'));
  const deu = rodar(senha, new Uint8Array(Buffer.from(x[4], 'base64')), Number(x[1]), Number(x[2]), Number(x[3]), certo.length);
  return timingSafeEqual(certo, deu);
}
