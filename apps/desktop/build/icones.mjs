import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

// Desenha os ícones do zero (um rádio com antena e ondas), sem usar imagens de terceiros.
const dentroRet = (x, y, x0, y0, x1, y1, r) => {
  const dx = Math.max(x0 + r - x, 0, x - (x1 - r));
  const dy = Math.max(y0 + r - y, 0, y - (y1 - r));
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && dx * dx + dy * dy <= r * r;
};
function cor(x, y, tx, fundo) {
  const claro = [231, 234, 236];
  const destaque = tx ? [255, 90, 60] : [62, 207, 142];
  const d = Math.hypot(x - 0.36, y - 0.2);
  const ang = Math.atan2(y - 0.2, x - 0.36);
  if (Math.abs(ang) < 0.85 && (Math.abs(d - 0.2) < 0.032 || Math.abs(d - 0.34) < 0.032)) return destaque;
  if (dentroRet(x, y, 0.31, 0.13, 0.41, 0.46, 0.05)) return claro; // antena
  if (dentroRet(x, y, 0.27, 0.42, 0.73, 0.9, 0.07)) {
    if (dentroRet(x, y, 0.35, 0.5, 0.65, 0.63, 0.02)) return destaque; // visor
    if ([0.71, 0.77, 0.83].some((l) => dentroRet(x, y, 0.35, l - 0.017, 0.65, l + 0.017, 0.015))) return [26, 30, 35];
    return claro;
  }
  return fundo && dentroRet(x, y, 0, 0, 1, 1, 0.2) ? [26, 30, 35] : null;
}
function png(tam, tx, fundo) {
  const N = 4; // suavização das bordas
  const linhas = Buffer.alloc((tam * 4 + 1) * tam);
  for (let j = 0; j < tam; j++)
    for (let i = 0; i < tam; i++) {
      const s = [0, 0, 0, 0];
      for (let a = 0; a < N * N; a++) {
        const c = cor((i + ((a % N) + 0.5) / N) / tam, (j + (Math.floor(a / N) + 0.5) / N) / tam, tx, fundo);
        if (c) (s[0] += c[0]), (s[1] += c[1]), (s[2] += c[2]), s[3]++;
      }
      const p = j * (tam * 4 + 1) + 1 + i * 4;
      if (s[3]) for (let k = 0; k < 3; k++) linhas[p + k] = s[k] / s[3];
      linhas[p + 3] = (s[3] / (N * N)) * 255;
    }
  const bloco = (tipo, dados) => {
    const b = Buffer.alloc(12 + dados.length);
    b.writeUInt32BE(dados.length, 0);
    b.write(tipo, 4, 'latin1');
    dados.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + dados.length)), 8 + dados.length);
    return b;
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(tam, 0);
  cab.writeUInt32BE(tam, 4);
  cab.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    bloco('IHDR', cab),
    bloco('IDAT', deflateSync(linhas)),
    bloco('IEND', Buffer.alloc(0)),
  ]);
}

export function gerarIcones(pasta, ico) {
  mkdirSync(pasta, { recursive: true });
  writeFileSync(`${pasta}/icone.png`, png(256, false, true));
  writeFileSync(`${pasta}/bandeja.png`, png(32, false, false));
  writeFileSync(`${pasta}/bandeja-tx.png`, png(32, true, false));
  const tams = [16, 24, 32, 48, 64, 256];
  const imgs = tams.map((t) => png(t, false, true));
  const cab = Buffer.alloc(6 + 16 * tams.length);
  cab.writeUInt16LE(1, 2);
  cab.writeUInt16LE(tams.length, 4);
  let pos = cab.length;
  tams.forEach((t, i) => {
    const o = 6 + 16 * i;
    cab[o] = cab[o + 1] = t % 256;
    cab.writeUInt16LE(1, o + 4);
    cab.writeUInt16LE(32, o + 6);
    cab.writeUInt32LE(imgs[i].length, o + 8);
    cab.writeUInt32LE(pos, o + 12);
    pos += imgs[i].length;
  });
  writeFileSync(ico, Buffer.concat([cab, ...imgs]));
}
