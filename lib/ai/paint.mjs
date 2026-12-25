/**
 * Puts the photograph onto a shape the AI estimated from it.
 *
 * What the camera saw gets the picture itself as its texture. What it did not
 * see has no true colour, so the colours at the edge of the seen part are spread
 * over it: plausible, and plainly plain.
 */

import { recomputeNormals } from '../glbmesh.mjs';
import { sampleImage } from '../image.mjs';
import { maskAt, maskExtent } from '../segment.mjs';

const GRID = 128; // silhouettes are compared this coarsely
const DEPTH = 768; // resolution of the "what is in front" test

/** Turn a shape about the vertical axis in quarter turns. */
export function quarterTurn(positions, turns) {
  const [c, s] = [[1, 0], [0, 1], [-1, 0], [0, -1]][turns & 3];
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = c * positions[i] + s * positions[i + 2];
    out[i + 1] = positions[i + 1];
    out[i + 2] = -s * positions[i] + c * positions[i + 2];
  }
  return out;
}

export function boundsOf(positions) {
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 1) {
    const k = i % 3;
    if (positions[i] < min[k]) min[k] = positions[i];
    if (positions[i] > max[k]) max[k] = positions[i];
  }
  return { min, max };
}

/** Nearest surface (largest z) per cell, seen from the front; -Infinity where empty. */
export function frontDepth(positions, indices, { min, max }, size) {
  const depth = new Float32Array(size * size).fill(-Infinity);
  const sx = size / (max[0] - min[0] || 1); const sy = size / (max[1] - min[1] || 1);
  const at = (v) => [(positions[v * 3] - min[0]) * sx, (max[1] - positions[v * 3 + 1]) * sy, positions[v * 3 + 2]];
  for (let f = 0; f < indices.length; f += 3) {
    const [a, b, c] = [at(indices[f]), at(indices[f + 1]), at(indices[f + 2])];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)); const x1 = Math.min(size - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)); const y1 = Math.min(size - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const [px, py] = [x + 0.5, y + 0.5];
        const u = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) / area;
        const v = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]);
        if (z > depth[y * size + x]) depth[y * size + x] = z;
      }
    }
  }
  return depth;
}

/** How well the outline of the shape covers the outline in the picture, 0 to 1. */
export function silhouetteMatch(positions, indices, logits, aspect) {
  const bounds = boundsOf(positions);
  const depth = frontDepth(positions, indices, bounds, GRID);
  const [u0, v0, u1, v1] = maskExtent(logits).box;
  let both = 0; let either = 0;
  for (let y = 0; y < GRID; y += 1) {
    for (let x = 0; x < GRID; x += 1) {
      const shape = depth[y * GRID + x] > -Infinity;
      const picture = maskAt(logits, u0 + ((x + 0.5) / GRID) * (u1 - u0), v0 + ((y + 0.5) / GRID) * (v1 - v0)) > 0;
      if (shape && picture) both += 1;
      if (shape || picture) either += 1;
    }
  }
  // Both outlines were stretched to the same square, so weigh in the proportions.
  const wide = (bounds.max[0] - bounds.min[0]) / (bounds.max[1] - bounds.min[1]);
  const wanted = ((u1 - u0) * aspect) / (v1 - v0);
  return (both / (either || 1)) * Math.min(wide / wanted, wanted / wide);
}

/**
 * Which way the shape faces the camera, in quarter turns. The model is trained
 * to give the front, so another answer must be clearly better to be believed;
 * an outline alone cannot tell a front from a back.
 */
export function facing(positions, indices, logits, aspect) {
  const scores = [0, 1, 2, 3].map((turns) => silhouetteMatch(quarterTurn(positions, turns), indices, logits, aspect));
  const best = scores.indexOf(Math.max(...scores));
  return { turns: scores[best] > scores[0] + 0.05 ? best : 0, scores };
}

/**
 * @param {object} o
 * @param {Float32Array} o.positions  Y up, facing the camera along +Z
 * @param {{data, width, height}} o.image  the whole frame
 * @param {Float32Array} o.logits     outline of the subject in it
 * @returns {{seenFaces: Uint8Array, uvs: Float32Array, colors: Uint8Array, seenShare: number}}
 */
export function paint({ positions, indices, image, logits }) {
  const count = positions.length / 3;
  const bounds = boundsOf(positions);
  const { min, max } = bounds;
  const normals = recomputeNormals(positions, indices);
  const depth = frontDepth(positions, indices, bounds, DEPTH);
  const slack = (max[1] - min[1]) / 100;
  const [u0, v0, u1, v1] = maskExtent(logits).box;
  const uvs = new Float32Array(count * 2);
  const colors = new Uint8Array(count * 4).fill(255);
  const known = new Uint8Array(count);
  const rgb = [0, 0, 0];
  for (let i = 0; i < count; i += 1) {
    const fx = (positions[i * 3] - min[0]) / (max[0] - min[0] || 1);
    const fy = (max[1] - positions[i * 3 + 1]) / (max[1] - min[1] || 1);
    const u = u0 + fx * (u1 - u0); const v = v0 + fy * (v1 - v0);
    uvs[i * 2] = u; uvs[i * 2 + 1] = v;
    const cell = Math.min(DEPTH - 1, Math.floor(fy * DEPTH)) * DEPTH + Math.min(DEPTH - 1, Math.floor(fx * DEPTH));
    // Surfaces that turn away smear the picture; the outline's edge has background in it.
    if (normals[i * 3 + 2] < 0.25 || positions[i * 3 + 2] < depth[cell] - slack || maskAt(logits, u, v) < 1) continue;
    known[i] = 1;
    sampleImage(image, u, v, rgb);
    colors.set(rgb.map(Math.round), i * 4);
  }
  const seenShare = known.reduce((a, b) => a + b, 0) / count;
  const seenFaces = new Uint8Array(indices.length / 3);
  for (let f = 0; f < seenFaces.length; f += 1) seenFaces[f] = known[indices[f * 3]] & known[indices[f * 3 + 1]] & known[indices[f * 3 + 2]];
  spread(colors, known, indices, count);
  return { seenFaces, uvs, colors, seenShare };
}

/** Grow the known colours over the rest of the surface, then soften them there. */
function spread(colors, known, indices, count) {
  const start = new Uint32Array(count + 1);
  for (const v of indices) start[v + 1] += 2;
  for (let i = 0; i < count; i += 1) start[i + 1] += start[i];
  const near = new Uint32Array(indices.length * 2);
  const fill = start.slice(0, count);
  for (let f = 0; f < indices.length; f += 3) {
    for (let k = 0; k < 3; k += 1) {
      const v = indices[f + k];
      near[fill[v]++] = indices[f + ((k + 1) % 3)];
      near[fill[v]++] = indices[f + ((k + 2) % 3)];
    }
  }
  const mean = (v, usable) => {
    let r = 0; let g = 0; let b = 0; let n = 0;
    for (let i = start[v]; i < start[v + 1]; i += 1) {
      const o = near[i];
      if (!usable[o]) continue;
      r += colors[o * 4]; g += colors[o * 4 + 1]; b += colors[o * 4 + 2]; n += 1;
    }
    return n ? [r / n, g / n, b / n] : null;
  };
  const reached = Uint8Array.from(known);
  const order = [];
  let edge = [];
  const queued = Uint8Array.from(known);
  const enqueue = (v, into) => { for (let i = start[v]; i < start[v + 1]; i += 1) { const o = near[i]; if (!queued[o]) { queued[o] = 1; into.push(o); } } };
  for (let v = 0; v < count; v += 1) if (known[v]) enqueue(v, edge);
  while (edge.length) {
    const found = edge.map((v) => mean(v, reached));
    const next = [];
    edge.forEach((v, i) => { colors.set(found[i].map(Math.round), v * 4); reached[v] = 1; order.push(v); enqueue(v, next); });
    edge = next;
  }
  for (let pass = 0; pass < 40; pass += 1) for (const v of order) { const c = mean(v, reached); if (c) colors.set(c.map(Math.round), v * 4); }
  // Pieces that touch nothing seen: the average of what was.
  if (order.length + known.reduce((a, b) => a + b, 0) < count) {
    const sum = [0, 0, 0]; let n = 0;
    for (let v = 0; v < count; v += 1) if (known[v]) { for (let k = 0; k < 3; k += 1) sum[k] += colors[v * 4 + k]; n += 1; }
    const flat = sum.map((x) => Math.round(n ? x / n : 160));
    for (let v = 0; v < count; v += 1) if (!reached[v]) colors.set(flat, v * 4);
  }
}
