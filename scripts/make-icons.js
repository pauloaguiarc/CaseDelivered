// Draws the app icon (same shapes as public/icon.svg) into PNGs for the web app manifest.
// No dependencies: a tiny supersampled rasterizer plus Node's zlib for PNG encoding.
// Run: node scripts/make-icons.js
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const NAVY = [10, 48, 78], WHITE = [255, 255, 255];

const distSeg = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

/** Colour at a point in the icon's 64x64 design space. `full` = maskable (no rounded corners, smaller art). */
function colorAt(x, y, full) {
  if (full) { x = 32 + (x - 32) / 0.78; y = 32 + (y - 32) / 0.78; } // keep art inside the maskable safe zone
  else {
    const r = 14, cx = Math.min(Math.max(x, r), 64 - r), cy = Math.min(Math.max(y, r), 64 - r);
    if (Math.hypot(x - cx, y - cy) > r) return null; // outside rounded square: transparent
  }
  // check mark (navy, drawn on the bag)
  const check = Math.min(distSeg(x, y, 26, 39, 31, 44), distSeg(x, y, 31, 44, 40, 34)) <= 2;
  // bag body: trapezoid
  if (y >= 26 && y <= 51.5) {
    const k = (y - 26) / 25.5;
    if (x >= 16 + 3 * k && x <= 48 - 3 * k) return check ? NAVY : WHITE;
  }
  // handle: two short uprights and a half circle, stroke width 4
  const handle = y <= 23 ? Math.abs(Math.hypot(x - 32, y - 23) - 8) <= 2
    : Math.min(distSeg(x, y, 24, 23, 24, 26), distSeg(x, y, 40, 23, 40, 26)) <= 2;
  return handle ? WHITE : NAVY;
}

function png(size, full) {
  const SS = 4; // 4x4 supersampling
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const c = colorAt(((px + (sx + 0.5) / SS) / size) * 64, ((py + (sy + 0.5) / SS) / size) * 64, full);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      const n = SS * SS;
      raw[o] = a ? r / a : 0; raw[o + 1] = a ? g / a : 0; raw[o + 2] = a ? b / a : 0; raw[o + 3] = Math.round((255 * a) / n);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const [name, size, full] of [['icon-192.png', 192, false], ['icon-512.png', 512, false], ['icon-maskable-512.png', 512, true], ['apple-touch-icon.png', 180, true]]) {
  writeFileSync(path.join(OUT, name), png(size, full));
  console.log('wrote', name);
}
