/**
 * Draw the app and tray icons from the same mark as the board's favicon (a tick
 * on the accent square), so the icon never drifts from the UI and no image
 * editor or extra dependency is needed to change it.
 *
 *   node desktop/scripts/make-icons.js
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const assets = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');

const ACCENT = [0x4a, 0x5c, 0xf5];
// The favicon's tick, in its 32-unit viewBox.
const TICK = [[9, 16.5], [13.5, 21], [23, 11]];

function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function inRoundedRect(x, y, x0, y0, size, r) {
  const cx = Math.max(x0 + r, Math.min(x, x0 + size - r));
  const cy = Math.max(y0 + r, Math.min(y, y0 + size - r));
  return x >= x0 && x <= x0 + size && y >= y0 && y <= y0 + size && Math.hypot(x - cx, y - cy) <= r;
}

/**
 * Rasterise at `size` px. `square` is [inset, side, radius] in px or null for
 * no background; `tickColor` is RGB. 4x4 supersampling for clean edges.
 */
function draw(size, { square, tickColor, tickScale, tickOffset, strokeWidth }) {
  const px = Buffer.alloc(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0;
      let fg = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const X = x + (sx + 0.5) / S;
          const Y = y + (sy + 0.5) / S;
          if (square && inRoundedRect(X, Y, square[0], square[0], square[1], square[2])) bg++;
          const ux = (X - tickOffset) / tickScale;
          const uy = (Y - tickOffset) / tickScale;
          const d = Math.min(distToSegment(ux, uy, TICK[0], TICK[1]), distToSegment(ux, uy, TICK[1], TICK[2]));
          if (d <= strokeWidth / 2) fg++;
        }
      }
      const a = bg / (S * S);
      const f = fg / (S * S);
      const i = (y * size + x) * 4;
      if (square) {
        // Tick over the square: blend, alpha is the square's coverage.
        for (let c = 0; c < 3; c++) px[i + c] = Math.round(ACCENT[c] * (1 - f) + tickColor[c] * f);
        px[i + 3] = Math.round(255 * a);
      } else {
        for (let c = 0; c < 3; c++) px[i + c] = tickColor[c];
        px[i + 3] = Math.round(255 * f);
      }
    }
  }
  return png(size, px);
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

// App icon: macOS's grid puts an 824px rounded square inside the 1024 canvas.
const side = 824;
const inset = (1024 - side) / 2;
writeFileSync(
  join(assets, 'icon.png'),
  draw(1024, {
    square: [inset, side, 185],
    tickColor: WHITE,
    tickScale: side / 32,
    tickOffset: inset,
    strokeWidth: 3.2,
  })
);

// Windows / Linux tray: the full-colour mark, edge to edge.
writeFileSync(
  join(assets, 'tray.png'),
  draw(32, { square: [0, 32, 7], tickColor: WHITE, tickScale: 1, tickOffset: 0, strokeWidth: 3.2 })
);

// macOS menu bar: a black-on-transparent template image the system recolours.
for (const [name, size] of [['trayTemplate.png', 18], ['trayTemplate@2x.png', 36]]) {
  // Fill the frame with the tick itself, which spans x 9..23, y 11..21.
  const scale = size / 18;
  writeFileSync(
    join(assets, name),
    draw(size, { square: null, tickColor: BLACK, tickScale: scale, tickOffset: -7 * scale, strokeWidth: 3.6 })
  );
}

console.log('Wrote desktop/assets/icon.png, tray.png, trayTemplate.png, trayTemplate@2x.png');
