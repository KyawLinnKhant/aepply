// generate-icons.mjs — renders icon16/48/128.png with zero dependencies.
// Draws a rounded blue square with a white "jump" arrow, supersampled 4x for AA.
import zlib from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

// --- minimal PNG encoder (RGBA, 8-bit) ---
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
function encodePNG(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

// --- geometry helpers (normalized 0..1 space) ---
const distSeg = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
// signed distance to rounded rect (negative = inside)
const sdRoundRect = (u, v, half, r) => {
  const qx = Math.abs(u - 0.5) - (half - r);
  const qy = Math.abs(v - 0.5) - (half - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};

const BLUE = [37, 99, 235];
const WHITE = [255, 255, 255];
// arrow: shaft bottom-left -> top-right, plus two arrowhead barbs
const ARROW = [
  [0.30, 0.70, 0.68, 0.32],
  [0.68, 0.32, 0.49, 0.345],
  [0.68, 0.32, 0.655, 0.51]
];
const THICK = 0.052;

function colorAt(u, v) {
  if (sdRoundRect(u, v, 0.44, 0.20) > 0) return [0, 0, 0, 0];
  let d = Infinity;
  for (const [ax, ay, bx, by] of ARROW) d = Math.min(d, distSeg(u, v, ax, ay, bx, by));
  return d < THICK ? [...WHITE, 255] : [...BLUE, 255];
}

function render(size) {
  const SS = 4; // supersample
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const u = (x + (sx + 0.5) / SS) / size;
          const v = (y + (sy + 0.5) / SS) / size;
          const c = colorAt(u, v);
          // premultiply for correct edge AA
          const af = c[3] / 255;
          r += c[0] * af; g += c[1] * af; b += c[2] * af; a += c[3];
        }
      }
      const n = SS * SS;
      const af = a / n / 255;
      const i = (y * size + x) * 4;
      out[i] = af ? Math.round(r / n / af) : 0;
      out[i + 1] = af ? Math.round(g / n / af) : 0;
      out[i + 2] = af ? Math.round(b / n / af) : 0;
      out[i + 3] = Math.round(a / n);
    }
  }
  return encodePNG(size, size, out);
}

mkdirSync(new URL("./icons/", import.meta.url), { recursive: true });
for (const s of [16, 48, 128]) {
  writeFileSync(new URL(`./icons/icon${s}.png`, import.meta.url), render(s));
  console.log(`wrote icons/icon${s}.png`);
}
