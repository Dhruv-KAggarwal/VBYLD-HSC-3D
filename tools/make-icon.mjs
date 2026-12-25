/**
 * Draw the Skyforge application icon and write desktop/build/icon.ico.
 *
 * electron-builder logged "default Electron icon is used" because no icon was
 * set, which makes the installer, the taskbar button and the Add/Remove
 * Programs entry all show a generic Electron atom. A shipped product cannot
 * look like somebody's unbranded demo, so the mark is drawn here from
 * primitives: no binary asset to lose, and every size is rendered rather than
 * resampled from one bitmap, which is what keeps the 16 px version legible.
 *
 * The .ico holds uncompressed 32-bit BGRA DIBs. PNG-compressed entries are
 * legal from Vista on but are not read by every shell surface or by NSIS's
 * own icon handling, so the older, larger, universally understood form wins.
 *
 *   node tools/make-icon.mjs
 */

import { writeFile } from 'node:fs/promises';
import { projectPath } from '../lib/paths.mjs';
import { encodeRgbaPng } from './png-rgba.mjs';

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SS = 4; // supersampling factor per axis

// The mark: a low-poly pyramid -- the simplest honest picture of "a mesh
// reconstructed from the air" -- lit from the left, with the drone as a single
// amber dot. Coordinates are in a 0..1 square so every size renders the same
// geometry instead of scaling a raster.
const APEX  = [0.50, 0.18];
const LEFT  = [0.12, 0.74];
const FRONT = [0.50, 0.90];
const RIGHT = [0.88, 0.74];
const DRONE = [0.795, 0.225];
const DRONE_R = 0.052;
const RADIUS = 0.22;

const FACE_LIT   = [0x7d, 0xd3, 0xfc];
const FACE_SHADE = [0x02, 0x84, 0xc7];
const RIDGE      = [0xe0, 0xf2, 0xfe];
const AMBER      = [0xfb, 0xbf, 0x24];
const BG_TOP     = [0x0b, 0x12, 0x20];
const BG_BOTTOM  = [0x1b, 0x2b, 0x45];

const sign = (p, a, b) => (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);

function inTriangle(p, a, b, c) {
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, c);
  const d3 = sign(p, c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

// Distance from p to the segment ab, used for the lit ridge line.
function distToSegment(p, a, b) {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = p[0] - a[0];
  const wy = p[1] - a[1];
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2));
  const dx = wx - t * vx;
  const dy = wy - t * vy;
  return Math.sqrt(dx * dx + dy * dy);
}

// Signed-ish test for the rounded square the whole mark sits on.
function inRoundedSquare(x, y, r) {
  if (x < 0 || x > 1 || y < 0 || y > 1) return false;
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

/** Colour of one sample point, or null where the icon is transparent. */
function sample(x, y, ridgeWidth) {
  if (!inRoundedSquare(x, y, RADIUS)) return null;
  if (distToSegment([x, y], DRONE, DRONE) <= DRONE_R) return AMBER;
  const dRidge = distToSegment([x, y], APEX, FRONT);
  const onPyramid = inTriangle([x, y], APEX, LEFT, FRONT) || inTriangle([x, y], APEX, FRONT, RIGHT);
  if (onPyramid && dRidge <= ridgeWidth) return RIDGE;
  if (inTriangle([x, y], APEX, LEFT, FRONT)) return FACE_LIT;
  if (inTriangle([x, y], APEX, FRONT, RIGHT)) return FACE_SHADE;
  const t = y;
  return [
    Math.round(BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * t),
    Math.round(BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * t),
    Math.round(BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * t),
  ];
}

/** Render one size to straight (non-premultiplied) BGRA, top row first. */
function render(size) {
  // A hairline ridge disappears below ~32 px, so widen it as the canvas
  // shrinks. This is the whole reason each size is drawn rather than resized.
  const ridgeWidth = size <= 24 ? 0.030 : size <= 48 ? 0.022 : 0.015;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0, g = 0, b = 0, hits = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          const c = sample(x, y, ridgeWidth);
          if (c) { r += c[0]; g += c[1]; b += c[2]; hits += 1; }
        }
      }
      const total = SS * SS;
      const o = (py * size + px) * 4;
      if (!hits) continue; // left fully transparent
      out[o] = Math.round(b / hits);
      out[o + 1] = Math.round(g / hits);
      out[o + 2] = Math.round(r / hits);
      out[o + 3] = Math.round((hits / total) * 255);
    }
  }
  return out;
}

/** Wrap straight BGRA in a BITMAPINFOHEADER DIB: bottom-up, with an AND mask. */
function dib(bgraTopDown, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // doubled: colour rows + mask rows
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16); // BI_RGB
  header.writeUInt32LE(size * size * 4, 20);

  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const src = (size - 1 - y) * size * 4;
    bgraTopDown.copy(pixels, y * size * 4, src, src + size * 4);
  }
  // The 1-bpp AND mask is ignored when an alpha channel is present, but the
  // rows must still be there or the shell reads the next entry's header as
  // pixel data. Rows are padded to a 4-byte boundary.
  const maskStride = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskStride * size);
  return Buffer.concat([header, pixels, mask]);
}

const images = SIZES.map((size) => ({ size, data: dib(render(size), size) }));

const dir = Buffer.alloc(6 + images.length * 16);
dir.writeUInt16LE(0, 0);
dir.writeUInt16LE(1, 2); // 1 = icon
dir.writeUInt16LE(images.length, 4);
let offset = dir.length;
images.forEach((image, i) => {
  const e = 6 + i * 16;
  dir[e] = image.size === 256 ? 0 : image.size; // 0 means 256
  dir[e + 1] = image.size === 256 ? 0 : image.size;
  dir[e + 2] = 0; // palette entries
  dir[e + 3] = 0;
  dir.writeUInt16LE(1, e + 4); // colour planes
  dir.writeUInt16LE(32, e + 6);
  dir.writeUInt32LE(image.data.length, e + 8);
  dir.writeUInt32LE(offset, e + 12);
  offset += image.data.length;
});

const ico = Buffer.concat([dir, ...images.map((i) => i.data)]);
const target = projectPath('desktop', 'build', 'icon.ico');
await writeFile(target, ico);
console.log(`icon.ico  ${images.length} sizes (${SIZES.join(', ')})  ${(ico.length / 1024).toFixed(1)} KB`);
console.log(target);

// Macs want one large picture; electron-builder makes the other sizes from it.
const rgba = render(1024);
for (let i = 0; i < rgba.length; i += 4) [rgba[i], rgba[i + 2]] = [rgba[i + 2], rgba[i]];
await writeFile(projectPath('desktop', 'build', 'icon.png'), encodeRgbaPng(rgba, 1024));
