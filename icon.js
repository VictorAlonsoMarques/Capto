// Genera el icono de Capto (visor con esquinas de recorte y punto central) como PNG, sin dependencias.
'use strict';
const zlib = require('zlib');

function inRoundRect(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// esquinas en L simétricas: se pliega el punto al cuadrante superior izquierdo
function inBracket(x, y) {
  const fx = Math.min(x, 1 - x), fy = Math.min(y, 1 - y);
  const m = 0.2, L = 0.19, t = 0.075;
  return (fx >= m && fx <= m + L && fy >= m && fy <= m + t) || (fx >= m && fx <= m + t && fy >= m && fy <= m + L);
}

function rasterize(size) {
  const out = Buffer.alloc(size * size * 4);
  const ss = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bg = 0, r = 0, g = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
        const x = (px + (sx + 0.5) / ss) / size, y = (py + (sy + 0.5) / ss) / size;
        if (!inRoundRect(x, y, 0.24)) continue;
        bg++;
        const t = Math.min(1, Math.max(0, (x + y) / 2));
        const accent = [255, 106 + 60 * t, 61 - 10 * t]; // coral → ámbar
        let c;
        if (inBracket(x, y) || (x - 0.5) ** 2 + (y - 0.5) ** 2 <= 0.105 ** 2) c = accent;
        else {
          const edge = Math.min(x, y, 1 - x, 1 - y) < 0.012 ? 12 : 0;
          const v = 32 - 16 * y + edge;
          c = [v, v, v + 3];
        }
        r += c[0]; g += c[1]; b += c[2];
      }
      const n = ss * ss, i = (py * size + px) * 4;
      out[i] = bg ? Math.round(r / bg) : 0;
      out[i + 1] = bg ? Math.round(g / bg) : 0;
      out[i + 2] = bg ? Math.round(b / bg) : 0;
      out[i + 3] = Math.round((bg / n) * 255);
    }
  }
  return out;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function makePNG(size) {
  const rgba = rasterize(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { makePNG };

if (require.main === module) {
  const fs = require('fs'), path = require('path');
  const dir = path.join(__dirname, 'build');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'icon.png'), makePNG(256));
  const res = path.join(__dirname, 'res');
  fs.mkdirSync(res, { recursive: true });
  for (const n of [16, 32, 64, 256]) fs.writeFileSync(path.join(res, `icon-${n}.png`), makePNG(n));
  console.log('build/icon.png y res/icon-*.png generados');
}
