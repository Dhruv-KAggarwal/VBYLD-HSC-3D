/**
 * Keeps only the thing the operator pointed at.
 *
 * They click it in one frame. The cameras are solved from the whole scene (the
 * background is what makes that reliable), then the outline is carried from
 * frame to frame: tracked points that fall inside one outline show where the
 * same thing is in the next frame. Finally every part of the mesh that lies
 * outside the outlines is cut away.
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { cropMesh, meshPly } from './capture.mjs';
import { readCameraIntrinsics } from './colmap.mjs';
import { decodeImage, resizeImage } from './image.mjs';
import { parsePly } from './ply.mjs';
import { createSegmenter, maskAt, maskExtent, MASK_SIZE } from './segment.mjs';
import { median } from './spatial.mjs';

const unit = (v) => Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Validate the operator's pick: where (fractions of the picture), when
 * (seconds) and, with several videos, in which one. null when there is none.
 */
export function normalizeSubject(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const points = (Array.isArray(raw.points) ? raw.points : []).slice(0, 24)
    .map((p) => [Number(p?.[0]), Number(p?.[1]), Number(p?.[2]) ? 1 : 0])
    .filter(([u, v]) => unit(u) && unit(v));
  if (!points.some((p) => p[2])) return null;
  const time = Number(raw.time);
  return {
    points,
    time: Number.isFinite(time) && time >= 0 ? time : 0,
    video: /^video_\d{3,}$/.test(raw.video || '') ? raw.video : null,
  };
}

/** Poses and tracked points of every image in a COLMAP images.bin. */
export function readObservations(buffer) {
  const images = [];
  for (let i = 0, at = 8; i < Number(buffer.readBigUInt64LE(0)); i += 1) {
    const [w, x, y, z, tx, ty, tz] = [0, 1, 2, 3, 4, 5, 6].map((k) => buffer.readDoubleLE(at + 4 + k * 8));
    const cameraId = buffer.readUInt32LE(at + 60);
    const nameEnd = buffer.indexOf(0, at + 64);
    const name = buffer.toString('utf8', at + 64, nameEnd);
    const count = Number(buffer.readBigUInt64LE(nameEnd + 1));
    const observations = [];
    at = nameEnd + 9;
    for (let k = 0; k < count; k += 1, at += 24) {
      const id = buffer.readBigUInt64LE(at + 16);
      if (id !== 0xffffffffffffffffn) observations.push([buffer.readDoubleLE(at), buffer.readDoubleLE(at + 8), Number(id)]);
    }
    images.push({
      name,
      cameraId,
      observations,
      t: [tx, ty, tz],
      R: [
        1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
        2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
        2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
      ],
    });
  }
  return images.sort((a, b) => a.name.localeCompare(b.name));
}

/** The previous outline's box, moved the way the points inside it moved. */
export function carryBox(box, moves, margin = 0.06) {
  let [u0, v0, u1, v1] = box;
  if (moves.length >= 4) {
    const du = median(moves.map((m) => m[2] - m[0]));
    const dv = median(moves.map((m) => m[3] - m[1]));
    u0 += du; u1 += du; v0 += dv; v1 += dv;
  }
  const w = (u1 - u0) * margin; const h = (v1 - v0) * margin;
  return [u0 - w, v0 - h, u1 + w, v1 + h].map((v) => Math.min(1, Math.max(0, v)));
}

/** Up to `count` points spread over the thing, starting nearest its middle. */
export function spreadPoints(points, count) {
  if (points.length <= count) return points;
  const mu = median(points.map((p) => p[0])); const mv = median(points.map((p) => p[1]));
  const far = points.map((p) => Math.hypot(p[0] - mu, p[1] - mv));
  // The outermost points are the likeliest to be on the background.
  const limit = [...far].sort((a, b) => a - b)[Math.floor(points.length * 0.8)];
  const pool = points.filter((_, i) => far[i] <= limit);
  const chosen = [pool.reduce((a, b) => (Math.hypot(a[0] - mu, a[1] - mv) <= Math.hypot(b[0] - mu, b[1] - mv) ? a : b))];
  while (chosen.length < count) {
    let best = null; let distance = 0;
    for (const p of pool) {
      const d = Math.min(...chosen.map((c) => Math.hypot(c[0] - p[0], c[1] - p[1])));
      if (d > distance) { distance = d; best = p; }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen;
}

/**
 * Outline the subject in every solved frame.
 * @param {number} startIndex the frame the operator's points belong to
 * @returns Map of image name to mask logits, frames that failed left out
 */
export async function trackSubject({ images, loadImage, size, startIndex, points, segmenter, job = null, onProgress = null }) {
  const inside = new Map(); // tracked point -> [times inside, times seen]
  const masks = new Map();
  const known = (id) => { const v = inside.get(id); return v ? v[0] / v[1] : null; };
  const relative = (image) => image.observations.map(([x, y, id]) => [x / size(image).width, y / size(image).height, id]);

  const settle = (image, spots, candidates, expected) => {
    // Score each reading by the points we already know the answer for.
    let best = null;
    for (const { logits, score } of candidates) {
      const extent = maskExtent(logits);
      if (!extent) continue;
      let right = 0; let total = 0;
      for (const [u, v, id] of spots) {
        const belief = known(id);
        if (belief === null || (belief > 0.3 && belief < 0.7)) continue;
        total += 1;
        if ((maskAt(logits, u, v) > 0) === (belief >= 0.7)) right += 1;
      }
      const growth = expected ? Math.abs(Math.log(extent.share / expected)) : 0;
      const quality = score + (total >= 8 ? 2 * (right / total) : 1) - growth;
      if (!best || quality > best.quality) best = { logits, extent, quality, growth };
    }
    // Suddenly twice or half the size: it jumped to something else.
    if (!best || best.growth > 0.7) return null;
    for (const [u, v, id] of spots) {
      const tally = inside.get(id) || [0, 0];
      if (maskAt(best.logits, u, v) > 0) tally[0] += 1;
      tally[1] += 1;
      inside.set(id, tally);
    }
    masks.set(image.name, best.logits);
    return best;
  };

  const first = images[startIndex];
  const opening = await segmenter.outline(await segmenter.embed(await loadImage(first)), { points });
  // The operator saw and accepted the leading candidate, so take it as it is.
  const seed = settle(first, relative(first), opening.slice(0, 1), null);
  if (!seed) return masks;

  let done = 1;
  // Work outwards in both directions, so the two meet on the far side.
  const heads = [{ at: startIndex, step: 1, last: seed }, { at: startIndex, step: -1, last: seed }];
  for (const head of heads) head.spots = new Map(relative(first).map(([u, v, id]) => [id, [u, v]]));
  while (heads.length) {
    const head = heads.shift();
    const next = images[head.at + head.step];
    if (!next) continue;
    if (job?.cancelled) throw new Error('Operation was cancelled.');
    const spots = relative(next);
    const moves = [];
    for (const [u, v, id] of spots) {
      const before = head.spots.get(id);
      if (before && maskAt(head.last.logits, before[0], before[1]) > 0) moves.push([before[0], before[1], u, v]);
    }
    const box = carryBox(head.last.extent.box, moves);
    const on = spots.filter(([u, v, id]) => known(id) >= 0.7 && u > box[0] && u < box[2] && v > box[1] && v < box[3]);
    const embedding = await segmenter.embed(await loadImage(next));
    const candidates = await segmenter.outline(embedding, { box, points: spreadPoints(on, 5).map(([u, v]) => [u, v, 1]) });
    const found = settle(next, spots, candidates, head.last.extent.share);
    done += 1;
    onProgress?.(done, images.length);
    head.at += head.step;
    if (found) { head.last = found; head.spots = new Map(spots.map(([u, v, id]) => [id, [u, v]])); head.lost = 0; } else head.lost = (head.lost || 0) + 1;
    if (head.lost < 6 || found) heads.push(head);
  }
  return masks;
}

/** Which mesh vertices lie inside the outlines, judged over all the views. */
export function verticesInside(positions, views, { share = 0.72, minViews = 3 } = {}) {
  const keep = new Uint8Array(positions.length / 3);
  for (let i = 0; i < keep.length; i += 1) {
    const x = positions[i * 3]; const y = positions[i * 3 + 1]; const z = positions[i * 3 + 2];
    let seen = 0; let hit = 0;
    for (const { R, t, fx, fy, cx, cy, width, height, logits } of views) {
      const depth = R[6] * x + R[7] * y + R[8] * z + t[2];
      if (depth <= 0) continue;
      const u = ((R[0] * x + R[1] * y + R[2] * z + t[0]) / depth * fx + cx) / width;
      const v = ((R[3] * x + R[4] * y + R[5] * z + t[1]) / depth * fy + cy) / height;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      seen += 1;
      if (maskAt(logits, u, v) > 0) hit += 1;
    }
    keep[i] = seen >= minViews && hit / seen >= share ? 1 : 0;
  }
  return keep;
}

/** Degrees of arc the cameras cover around a point, 0 to 360. */
export function arcAround(centres, target) {
  const rays = centres.map((c) => c.map((v, k) => v - target[k])).map((d) => { const n = Math.hypot(...d) || 1; return d.map((v) => v / n); });
  let widest = 0;
  for (const a of rays) for (const b of rays) widest = Math.max(widest, Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))));
  // Past 180 degrees the widest pair says nothing more; look for the gap instead.
  if (widest < Math.PI * 0.85) return Math.round((widest * 180) / Math.PI);
  const mean = [0, 1, 2].map((k) => rays.reduce((s, r) => s + r[k], 0) / rays.length);
  // The orbit plane's normal: the direction the rays vary least in.
  const reference = rays[0];
  let normal = [0, 0, 0];
  for (const r of rays) {
    const n = [reference[1] * r[2] - reference[2] * r[1], reference[2] * r[0] - reference[0] * r[2], reference[0] * r[1] - reference[1] * r[0]];
    const sign = n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] < 0 ? -1 : 1;
    normal = normal.map((v, k) => v + sign * n[k]);
  }
  const length = Math.hypot(...normal) || 1;
  normal = normal.map((v) => v / length);
  const along = reference.map((v, k) => v - normal[k] * reference.reduce((s, c, j) => s + c * normal[j], 0));
  const across = [normal[1] * along[2] - normal[2] * along[1], normal[2] * along[0] - normal[0] * along[2], normal[0] * along[1] - normal[1] * along[0]];
  const angles = rays.map((r) => Math.atan2(r[0] * across[0] + r[1] * across[1] + r[2] * across[2], r[0] * along[0] + r[1] * along[1] + r[2] * along[2])).sort((a, b) => a - b);
  let gap = angles[0] + 2 * Math.PI - angles[angles.length - 1];
  for (let i = 1; i < angles.length; i += 1) gap = Math.max(gap, angles[i] - angles[i - 1]);
  return mean.every(Number.isFinite) ? Math.round(((2 * Math.PI - gap) * 180) / Math.PI) : 0;
}

const pixels = async (path) => resizeImage(decodeImage(await readFile(path)), 1024);

/** The solved frame closest to when the operator paused the video. */
export function nearestFrame(images, subject, timeOf) {
  let best = -1; let distance = Infinity;
  images.forEach((image, i) => {
    if (subject.video && !image.name.startsWith(subject.video)) return;
    const d = Math.abs(timeOf(image.name) - subject.time);
    if (d < distance) { distance = d; best = i; }
  });
  return best;
}

/**
 * Follow the picked subject through the undistorted frames of a job.
 * Returns null, with the reason logged, when it could not be followed.
 */
export async function outlineSubject({ work, subject, timeOf, job, logger, onProgress }) {
  const model = join(work, 'dense', 'sparse', 'images.bin');
  if (!existsSync(model)) return null;
  const images = readObservations(await readFile(model)).filter((i) => existsSync(join(work, 'dense', 'images', i.name)));
  const cameras = await readCameraIntrinsics(work);
  const size = (image) => cameras.get(image.cameraId) || cameras.values().next().value;
  const startIndex = nearestFrame(images, subject, timeOf);
  if (startIndex < 0) return null;
  const segmenter = await createSegmenter();
  try {
    logger?.info(`Following the picked subject through ${images.length} frames (${segmenter.device === 'dml' ? 'graphics card' : 'processor'})`);
    const masks = await trackSubject({
      images, size, startIndex, points: subject.points, segmenter, job, onProgress,
      loadImage: (image) => pixels(join(work, 'dense', 'images', image.name)),
    });
    if (masks.size < Math.max(3, images.length * 0.25)) {
      logger?.warn(`The picked subject was found in only ${masks.size} of ${images.length} frames.`);
      return null;
    }
    const folder = join(work, 'subject');
    await mkdir(folder, { recursive: true });
    const views = images.filter((i) => masks.has(i.name)).map((i) => {
      const c = size(i);
      return { name: i.name, R: i.R, t: i.t, fx: c.fx, fy: c.fy, cx: c.cx, cy: c.cy, width: c.width, height: c.height, logits: masks.get(i.name) };
    });
    await writeFile(join(folder, 'views.json'), JSON.stringify({
      pick: images[startIndex].name,
      mask: MASK_SIZE,
      views: views.map(({ name, logits }) => ({ name, extent: maskExtent(logits) })),
    }));
    return { views, total: images.length, pick: images[startIndex].name };
  } finally {
    await segmenter.close();
  }
}

/** Cut everything outside the outlines from a mesh on disk, in place. */
export async function cutToSubject(path, views) {
  const mesh = parsePly(await readFile(path));
  if (!mesh.indices?.length) return null;
  const cut = cropMesh(mesh.positions, mesh.indices, verticesInside(mesh.positions, views));
  if (cut.indices.length / 3 < 500) return null;
  await writeFile(path, meshPly(cut.positions, cut.indices));
  return { before: mesh.indices.length / 3, after: cut.indices.length / 3, positions: cut.positions };
}
