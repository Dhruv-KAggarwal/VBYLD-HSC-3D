/**
 * Surface for places the video shows but the reconstruction could not measure.
 *
 * Stereo needs the same detail from several directions. Plain lawns, glass,
 * trees and anything filmed in passing give holes or smears, although a person
 * sees perfectly well what is there. An AI model estimates the depth of those
 * pixels from single photographs. It is fitted to the measured surface around
 * each hole, checked against what the other cameras saw, and coloured with the
 * photograph itself. Measured surface is never moved. The result is an estimate.
 */

import { readFile } from 'node:fs/promises';
import { connectedComponents, percentile } from '../buildings.mjs';
import { pushPull } from '../completion/topview.mjs';
import { DepthRasterizer, visibleAt } from '../confidence/visibility.mjs';
import { decodeImage, encodeImage, sampleImage } from '../image.mjs';
import { DEPTH_SIZE, createDepthEstimator, fitDepth } from './depth.mjs';

const MAX_VIEWS = 48;
const WIDTH = 518;
const ATLAS = 4096;
/** Neighbouring pixels further apart than this belong to different things. */
const JUMP = 1.05;
/** Smallest hole worth filling, in pixels of the WIDTH-wide picture. */
const MIN_PIXELS = 60;
/** Never take over more of a picture than this; then the fit has no footing. */
const MIN_MEASURED = 0.12;
/** Farther than this many times the usual distance, a pixel covers too much. */
const MAX_REACH = 2;
/** Only surface below the horizon by this much: above it may be sky. */
const BELOW_HORIZON = 0.03;
/** Surface seen flatter than this is a smear from anywhere else. */
const MIN_FACING = 0.1;

const subset = (indices, test) => {
  const out = [];
  for (let f = 0; f < indices.length / 3; f += 1) if (test(f)) out.push(indices[f * 3], indices[f * 3 + 1], indices[f * 3 + 2]);
  return Uint32Array.from(out);
};

function sampleSquare(values, u, v) {
  const x = Math.min(DEPTH_SIZE - 1.001, Math.max(0, u * DEPTH_SIZE - 0.5));
  const y = Math.min(DEPTH_SIZE - 1.001, Math.max(0, v * DEPTH_SIZE - 0.5));
  const x0 = x | 0; const y0 = y | 0; const fx = x - x0; const fy = y - y0; const at = y0 * DEPTH_SIZE + x0;
  return (values[at] * (1 - fx) + values[at + 1] * fx) * (1 - fy) + (values[at + DEPTH_SIZE] * (1 - fx) + values[at + DEPTH_SIZE + 1] * fx) * fy;
}

const project = (view, p, scale) => {
  const d = [p[0] - view.center[0], p[1] - view.center[1], p[2] - view.center[2]];
  const [x, y, z] = view.R.map((r) => r[0] * d[0] + r[1] * d[1] + r[2] * d[2]);
  return [((view.fx * x) / z + view.cx) * scale, ((view.fy * y) / z + view.cy) * scale, z];
};
const unproject = (view, x, y, z, scale) => {
  const a = ((x / scale - view.cx) / view.fx) * z; const b = ((y / scale - view.cy) / view.fy) * z;
  return [0, 1, 2].map((k) => view.center[k] + view.R[0][k] * a + view.R[1][k] * b + view.R[2][k] * z);
};

/**
 * Real depth for the pixels of one picture that have no measured surface.
 * `measured` is Infinity there. Returns null when the estimate does not agree
 * with what was measured in the same picture.
 */
export function depthForHoles({ estimate, measured, hole, width, height }) {
  const inverse = new Float32Array(width * height);
  const pairs = [];
  const known = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      inverse[at] = sampleSquare(estimate, (x + 0.5) / width, (y + 0.5) / height);
      if (hole[at] || !Number.isFinite(measured[at])) continue;
      known.push(measured[at]);
      if (x % 3 === 0 && y % 3 === 0) pairs.push([inverse[at], 1 / measured[at]]);
    }
  }
  if (known.length < width * height * MIN_MEASURED) return null;
  const fit = fitDepth(pairs);
  if (!fit) return null;
  // Beyond the measured scene lies the horizon, where the estimate means nothing.
  const farthest = Math.min(percentile(known, 0.97), percentile(known, 0.5) * MAX_REACH);
  // How far off the fit is where the truth is known, carried smoothly into the
  // holes, so that the new surface meets the old one.
  const correction = new Float32Array(width * height);
  const trusted = new Uint8Array(width * height);
  for (let at = 0; at < correction.length; at += 1) {
    inverse[at] = fit.scale * inverse[at] + fit.offset;
    if (hole[at] || !Number.isFinite(measured[at]) || inverse[at] <= 0) continue;
    const ratio = Math.log(measured[at] * inverse[at]);
    if (Math.abs(ratio) > 0.22) continue;
    correction[at] = ratio; trusted[at] = 1;
  }
  const smooth = pushPull(correction, trusted, width, height, 1);
  const depth = new Float32Array(width * height).fill(Infinity);
  for (let at = 0; at < depth.length; at += 1) {
    if (!hole[at] || inverse[at] <= 0) continue;
    const z = Math.exp(smooth[at]) / inverse[at];
    if (z <= farthest) depth[at] = z;
  }
  return { depth, error: fit.error };
}

/** Shelf packing of the photo crops into one square; shrinks them until they fit. */
function layOut(crops) {
  for (let shrink = 1; shrink > 0.1; shrink *= 0.85) {
    let x = 0; let y = 0; let shelf = 0; let fits = true;
    for (const crop of [...crops].sort((a, b) => b.h - a.h)) {
      crop.width = Math.max(4, Math.round(crop.w * shrink)); crop.height = Math.max(4, Math.round(crop.h * shrink));
      if (x + crop.width > ATLAS) { x = 0; y += shelf; shelf = 0; }
      if (crop.width > ATLAS || y + crop.height > ATLAS) { fits = false; break; }
      crop.x = x; crop.y = y; x += crop.width; shelf = Math.max(shelf, crop.height);
    }
    if (fits) return true;
  }
  return false;
}

/**
 * @param {object} args
 * @param {object} args.mesh  unified mesh; returned extended, never modified
 * @param {Uint8Array} args.keep  faces that count as measured
 * @param {Array} args.views  solved cameras in the mesh's frame
 * @param {(local:number[]) => boolean} args.inRegion  where new surface is wanted
 * @param {number[]} [args.up]  unit vector away from the ground, in the mesh's frame
 * @returns {Promise<null | {mesh:object, keep:Uint8Array, replaced:Uint8Array, slot:number, triangles:number, views:number, tried:number, error:number}>}
 */
export async function fillFromPhotos({ mesh, keep, views, inRegion, up = null, estimator = null, onProgress = () => {} }) {
  const step = Math.max(1, Math.ceil(views.length / MAX_VIEWS));
  const used = views.filter((_, i) => i % step === 0);
  const faces = mesh.indices.length / 3;
  const good = new DepthRasterizer(mesh.positions, subset(mesh.indices, (f) => keep[f]), WIDTH);
  const badFaces = []; for (let f = 0; f < faces; f += 1) if (!keep[f]) badFaces.push(f);
  const bad = new DepthRasterizer(mesh.positions, subset(mesh.indices, (f) => !keep[f]), WIDTH);
  const frames = used.map((view, i) => {
    const front = good.render(view);
    const frame = { ...front, depth: Float32Array.from(front.depth) };
    const torn = Float32Array.from(bad.render(view).depth);
    const hole = new Uint8Array(torn.length);
    let holes = 0;
    for (let at = 0; at < hole.length; at += 1) if (!Number.isFinite(frame.depth[at]) || torn[at] < frame.depth[at] * 0.985) { hole[at] = 1; holes += 1; }
    onProgress(((i + 1) / used.length) * 0.2);
    return { view, frame, torn, hole, holes };
  });

  const positions = []; const pixels = []; const triangles = []; const crops = [];
  const replaced = new Uint8Array(faces);
  const errors = [];
  const ai = estimator || await createDepthEstimator();
  try {
    const order = frames.filter((f) => f.holes >= MIN_PIXELS).sort((a, b) => b.holes - a.holes);
    for (const [n, { view, frame, torn, hole }] of order.entries()) {
      onProgress(0.2 + (n / order.length) * 0.75, n % 8 === 0 ? `AI is looking at photograph ${n + 1} of ${order.length}` : undefined);
      const { width, height, scale } = frame;
      // Leave out what an earlier photograph has already filled.
      const open = Uint8Array.from(hole);
      if (triangles.length) {
        const done = new DepthRasterizer(Float32Array.from(positions), Uint32Array.from(triangles), WIDTH).render(view);
        for (let at = 0; at < open.length; at += 1) if (Number.isFinite(done.depth[at])) open[at] = 0;
      }
      if (connectedComponents(open, width, height).every((c) => c.length < MIN_PIXELS)) continue;
      const image = decodeImage(await readFile(view.path));
      const found = depthForHoles({ estimate: await ai.estimate(image), measured: frame.depth, hole, width, height });
      if (!found) continue;

      // A point standing where another camera looked straight through is wrong.
      const usable = new Uint8Array(open.length);
      for (let at = 0; at < open.length; at += 1) {
        if (!open[at] || !Number.isFinite(found.depth[at])) continue;
        const p = unproject(view, (at % width) + 0.5, Math.floor(at / width) + 0.5, found.depth[at], scale);
        if (!inRegion(p)) continue;
        if (up) {
          const ray = [0, 1, 2].map((k) => p[k] - view.center[k]);
          if (ray[0] * up[0] + ray[1] * up[1] + ray[2] * up[2] > -BELOW_HORIZON * Math.hypot(...ray)) continue;
        }
        let against = 0;
        for (const other of frames) {
          if (other.view === view) continue;
          const [x, y, z] = project(other.view, p, other.frame.scale);
          if (!(z > 0) || x < 0 || y < 0 || x >= other.frame.width || y >= other.frame.height) continue;
          const behind = Math.floor(y) * other.frame.width + Math.floor(x);
          if (!other.hole[behind] && z < other.frame.depth[behind] * 0.93) { against += 1; if (against > 2) break; }
        }
        if (against <= 2) usable[at] = 1;
      }
      const patch = new Uint8Array(open.length);
      for (const part of connectedComponents(usable, width, height)) if (part.length >= MIN_PIXELS) for (const at of part) patch[at] = 1;

      // One pixel of overlap onto the measured surface, just behind it.
      const depth = Float32Array.from(found.depth, (z, at) => (patch[at] ? z : Infinity));
      for (let y = 1; y < height - 1; y += 1) {
        for (let x = 1; x < width - 1; x += 1) {
          const at = y * width + x;
          if (!patch[at] && !hole[at] && (patch[at - 1] || patch[at + 1] || patch[at - width] || patch[at + width])) depth[at] = frame.depth[at] * 1.002;
        }
      }
      const vertex = new Map();
      const box = [Infinity, Infinity, -1, -1];
      const crop = { view, slot: crops.length };
      const corner = (at) => {
        if (!vertex.has(at)) {
          const x = at % width; const y = Math.floor(at / width);
          vertex.set(at, positions.length / 3);
          positions.push(...unproject(view, x + 0.5, y + 0.5, depth[at], scale));
          pixels.push(crop.slot, (x + 0.5) / width, (y + 0.5) / height);
          box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
        }
        return vertex.get(at);
      };
      const add = (a, b, c) => {
        const near = Math.min(depth[a], depth[b], depth[c]); const far = Math.max(depth[a], depth[b], depth[c]);
        if (!(far < near * JUMP) || !(patch[a] || patch[b] || patch[c])) return;
        const [p, q, r] = [a, b, c].map((at) => unproject(view, (at % width) + 0.5, Math.floor(at / width) + 0.5, depth[at], scale));
        const s = [0, 1, 2].map((k) => q[k] - p[k]); const t = [0, 1, 2].map((k) => r[k] - p[k]); const ray = [0, 1, 2].map((k) => p[k] - view.center[k]);
        const normal = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]];
        if (Math.abs(normal[0] * ray[0] + normal[1] * ray[1] + normal[2] * ray[2]) < MIN_FACING * Math.hypot(...normal) * Math.hypot(...ray)) return;
        triangles.push(corner(a), corner(b), corner(c));
      };
      const before = triangles.length;
      for (let y = 0; y < height - 1; y += 1) {
        for (let x = 0; x < width - 1; x += 1) {
          const at = y * width + x;
          add(at, at + width, at + 1); add(at + 1, at + width, at + width + 1);
        }
      }
      if (triangles.length === before) continue;
      errors.push(found.error);
      Object.assign(crop, { u0: box[0] / width, v0: box[1] / height, u1: (box[2] + 1) / width, v1: (box[3] + 1) / height });
      crop.w = Math.ceil((crop.u1 - crop.u0) * image.width); crop.h = Math.ceil((crop.v1 - crop.v0) * image.height);
      crops.push(crop);
      // Broken faces the new surface now stands in for.
      for (const f of badFaces) {
        if (replaced[f]) continue;
        const [a, b, c] = [0, 1, 2].map((k) => mesh.indices[f * 3 + k] * 3);
        const [x, y, z] = project(view, [0, 1, 2].map((k) => (mesh.positions[a + k] + mesh.positions[b + k] + mesh.positions[c + k]) / 3), scale);
        if (!(z > 0) || x < 0 || y < 0 || x >= width || y >= height) continue;
        if (patch[Math.floor(y) * width + Math.floor(x)] && visibleAt({ width, height, depth: torn }, x, y, z)) replaced[f] = 1;
      }
    }
  } finally { if (!estimator) await ai.close(); }
  if (!triangles.length || !layOut(crops)) return null;

  onProgress(0.96, 'Colouring the estimated surface from the video');
  const atlasHeight = 2 ** Math.ceil(Math.log2(Math.max(...crops.map((c) => c.y + c.height))));
  const atlas = new Uint8Array(ATLAS * atlasHeight * 3).fill(128);
  const colour = [0, 0, 0];
  for (const crop of crops) {
    const image = decodeImage(await readFile(crop.view.path));
    for (let y = 0; y < crop.height; y += 1) {
      for (let x = 0; x < crop.width; x += 1) {
        sampleImage(image, crop.u0 + ((x + 0.5) / crop.width) * (crop.u1 - crop.u0), crop.v0 + ((y + 0.5) / crop.height) * (crop.v1 - crop.v0), colour);
        atlas.set(colour, ((crop.y + y) * ATLAS + crop.x + x) * 3);
      }
    }
  }
  const { bytes, mime } = await encodeImage({ width: ATLAS, height: atlasHeight, data: atlas }, { format: 'jpeg', quality: 90 });

  const base = mesh.positions.length / 3; const count = positions.length / 3; const extra = triangles.length / 3;
  const join = (Type, a, b) => { const out = new Type(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
  const uvs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    const crop = crops[pixels[i * 3]];
    uvs[i * 2] = (crop.x + ((pixels[i * 3 + 1] - crop.u0) / (crop.u1 - crop.u0)) * crop.width) / ATLAS;
    uvs[i * 2 + 1] = (crop.y + ((pixels[i * 3 + 2] - crop.v0) / (crop.v1 - crop.v0)) * crop.height) / atlasHeight;
  }
  const slot = mesh.prims.length;
  return {
    mesh: {
      ...mesh,
      positions: join(Float32Array, mesh.positions, positions),
      uvs: join(Float32Array, mesh.uvs || new Float32Array(base * 2), uvs),
      colors: mesh.colors ? join(Uint8Array, mesh.colors, new Uint8Array(count * 4).fill(255)) : null,
      indices: join(Uint32Array, mesh.indices, triangles.map((v) => v + base)),
      facePrim: join(Uint16Array, mesh.facePrim, new Uint16Array(extra).fill(slot)),
      prims: [...mesh.prims, { material: { name: 'SkyforgeEstimatedByAi' }, imageIndex: mesh.images.length, hasUv: true, hasColor: false }],
      images: [...mesh.images, { bytes, mime }],
    },
    keep: join(Uint8Array, keep, new Uint8Array(extra).fill(1)),
    replaced, slot, triangles: extra, views: crops.length, tried: used.length,
    error: percentile(errors, 0.5),
  };
}
