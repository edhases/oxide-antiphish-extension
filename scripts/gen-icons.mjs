// Generates the four required PNG icons with zero dependencies.
// Drawing: the website logo (oxide-web sidebar-logo) — a rounded tile with
// linear-gradient(135deg, #1f6feb, #6366f1) and a white shield+check glyph
// (same SVG path as the site header). Supersampled from a 4x grid.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function png(size, pixelFn) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixelFn(x / size, y / size);
      raw[o++] = r; raw[o++] = g; raw[o++] = b; raw[o++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const dist = (x, y, cx, cy) => Math.hypot(x - cx, y - cy);
const SHIELD_PTS = [
  [0.50, 0.10], [0.82, 0.22], [0.82, 0.50], [0.50, 0.90],
  [0.18, 0.50], [0.18, 0.22],
];
const segD = (u, v, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(u - (ax + t * dx), v - (ay + t * dy));
};
function shieldDist(u, v) {
  let d = Infinity;
  for (let i = 0; i < SHIELD_PTS.length; i++) {
    const [ax, ay] = SHIELD_PTS[i];
    const [bx, by] = SHIELD_PTS[(i + 1) % SHIELD_PTS.length];
    d = Math.min(d, segD(u, v, ax, ay, bx, by));
  }
  return d;
}
function roundedRect(u, v, r) {
  const x = Math.max(0.08 - u, u - 0.92, 0.08 - v, v - 0.92);
  const corner = Math.max(Math.abs(u - 0.5) - (0.42 - r), Math.abs(v - 0.5) - (0.42 - r));
  return Math.hypot(Math.max(x, 0), Math.max(corner, 0)) + Math.min(Math.max(x, corner), 0) - r;
}
const segDist = (u, v, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy)));
  return dist(u, v, ax + t * dx, ay + t * dy);
};

export function iconPixel(u, v) {
  const line = 0.030;
  if (roundedRect(u, v, 0.20) > 0.015) return [0, 0, 0, 0];
  // Site logo tile: linear-gradient(135deg, #1f6feb, #6366f1)
  const t = Math.max(0, Math.min(1, (u + v) / 2));
  const bg = [
    Math.round(0x1f + (0x63 - 0x1f) * t),
    Math.round(0x6f + (0x66 - 0x6f) * t),
    Math.round(0xeb + (0xf1 - 0xeb) * t),
    255,
  ];
  const sd = shieldDist(u, v);
  if (sd < line) return [255, 255, 255, 255];
  const check = Math.min(segDist(u, v, 0.375, 0.48, 0.458, 0.56), segDist(u, v, 0.458, 0.56, 0.625, 0.40));
  if (check < line * 1.05) return [255, 255, 255, 255];
  return bg;
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'icons');
mkdirSync(outDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const ss = size >= 48 ? 2 : 4;
  const img = png(size, (u, v) => {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const p = iconPixel((Math.floor(u * size) + (sx + 0.5) / ss) / size, (Math.floor(v * size) + (sy + 0.5) / ss) / size);
      r += p[0]; g += p[1]; b += p[2]; a += p[3];
    }
    const n = ss * ss;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n), Math.round(a / n)];
  });
  writeFileSync(join(outDir, `icon${size}.png`), img);
  console.log(`icons/icon${size}.png (${img.length} bytes)`);
}
