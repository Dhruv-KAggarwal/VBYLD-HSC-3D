/**
 * Depth measured in short stretches of flight, then merged.
 *
 * OpenMVS merges the depth of every frame at once. When a drone flies in from
 * far away, or a second video looks at the same place from a distance, the
 * coarse far frames are merged with the sharp near ones and the detail is gone:
 * on one flight, leaving out the far half turned mush into windows and balconies.
 * Frames far apart in time also agree less exactly on where a wall is.
 *
 * So each stretch is measured by itself. Where several saw the same surface, the
 * one that measured it most densely keeps it and the coarser copies are dropped.
 * A place that only one stretch saw always stays.
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { videoOfImage } from './multivideo/manifest.mjs';
import { imageNames, thinModel } from './thinviews.mjs';

/** Frames per stretch, and how many it borrows from its neighbours each side. */
const STRETCH = 24;
const BORROW = 3;

/** 17 bits an axis: the most that three axes fit into an exact number. */
const wrap = (v) => ((v % 131072) + 131072) % 131072;
const KEY = (x, y, z) => (wrap(x) * 131072 + wrap(y)) * 131072 + wrap(z);

/** Where each point starts in an OpenMVS dense cloud, and what it holds. */
export function readDenseCloud(buffer) {
  const headerEnd = buffer.indexOf('end_header\n') + 11;
  const header = buffer.toString('latin1', 0, headerEnd);
  const count = Number((header.match(/element vertex (\d+)/) || [])[1] || 0);
  const lines = header.split('\n').filter((line) => line.startsWith('property ')).map((line) => line.trim());
  const lists = lines.findIndex((line) => line.startsWith('property list'));
  if (!header.includes('binary_little_endian') || !count || lists < 0
    || lines[lists] !== 'property list uint8 uint32 view_indices'
    || !lines.slice(lists).every((line) => /^property list uint8 (uint32|float32) /.test(line))) return null;
  const SIZE = { uint8: 1, float32: 4, uint32: 4 };
  const fixed = lines.slice(0, lists).reduce((sum, line) => sum + (SIZE[line.split(' ')[1]] || NaN), 0);
  if (!Number.isFinite(fixed) || !/^property float32 x$/.test(lines[0])) return null;
  const starts = new Float64Array(count + 1);
  let at = headerEnd;
  for (let i = 0; i < count; i += 1) {
    starts[i] = at;
    at += fixed;
    for (let l = lists; l < lines.length; l += 1) at += 1 + buffer[at] * 4;
  }
  starts[count] = at;
  return at === buffer.length ? { header, count, fixed, starts } : null;
}

/** Consecutive frames of one video, in stretches of about STRETCH, overlapping. */
export function planStretches(names, size = STRETCH, borrow = BORROW) {
  const videos = new Map();
  for (const name of [...names].sort()) {
    const video = videoOfImage(name) || '';
    if (!videos.has(video)) videos.set(video, []);
    videos.get(video).push(name);
  }
  return [...videos.values()].flatMap((list) => {
    const parts = Math.max(1, Math.round(list.length / size));
    return Array.from({ length: parts }, (_, i) => list.slice(
      Math.max(0, Math.round((i * list.length) / parts) - borrow),
      Math.min(list.length, Math.round(((i + 1) * list.length) / parts) + borrow),
    ));
  });
}

/**
 * Which points to keep. `source` is the stretch each point came from; `spacing`
 * the distance within which two copies count as the same surface.
 */
export function pickBestPass(positions, source, spacing, { regionCells = 6 } = {}) {
  const count = source.length;
  const sources = source.reduce((most, s) => Math.max(most, s), 0) + 1;
  // Points per source in every occupied cell; a cell only lists who is there.
  const tally = (size) => {
    const ids = new Map();
    const of = new Uint32Array(count);
    const at = [];
    const counts = [];
    for (let i = 0; i < count; i += 1) {
      const c = [0, 1, 2].map((k) => Math.floor(positions[i * 3 + k] / size));
      const key = KEY(...c);
      let id = ids.get(key);
      if (id === undefined) { id = at.length; ids.set(key, id); at.push(c); counts.push(new Map()); }
      of[i] = id;
      counts[id].set(source[i], (counts[id].get(source[i]) || 0) + 1);
    }
    return { ids, of, at, counts };
  };
  const spread = (cells) => ({
    ...cells,
    counts: cells.at.map(([x, y, z]) => {
      const sum = new Map();
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
        const other = cells.ids.get(KEY(x + dx, y + dy, z + dz));
        if (other !== undefined) for (const [s, n] of cells.counts[other]) sum.set(s, (sum.get(s) || 0) + n);
      }
      return sum;
    }),
  });
  // Ranking per region over a wide neighbourhood, so that it does not flicker.
  const regions = spread(spread(tally(spacing * regionCells)));
  const rank = regions.counts.map((sum) => {
    const order = new Uint8Array(sources).fill(255);
    [...sum].sort((a, b) => b[1] - a[1] || a[0] - b[0]).forEach(([s], i) => { order[s] = Math.min(i, 254); });
    return order;
  });
  // A copy goes only if a better stretch has comparable surface right beside it.
  const near = spread(tally(spacing));
  const keep = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const order = rank[regions.of[i]];
    const here = near.counts[near.of[i]];
    const needed = Math.max(3, here.get(source[i]) * 0.4);
    keep[i] = 1;
    for (const [s, n] of here) if (order[s] < order[source[i]] && n >= needed) { keep[i] = 0; break; }
  }
  return keep;
}

/**
 * One cloud from several. Each part is `{ buffer, views }`: the file, and for
 * each of its image numbers the number in the full scene.
 */
export function mergeClouds(parts, spacing) {
  const clouds = parts.map(({ buffer, views }) => ({ buffer, views, ...readDenseCloud(buffer) }));
  if (clouds.some((c) => !c.count || c.header.replace(/vertex \d+/, '') !== clouds[0].header.replace(/vertex \d+/, ''))) return null;
  const total = clouds.reduce((sum, c) => sum + c.count, 0);
  const positions = new Float32Array(total * 3);
  const source = new Uint8Array(total);
  let n = 0;
  clouds.forEach((cloud, s) => {
    for (let i = 0; i < cloud.count; i += 1, n += 1) {
      const at = cloud.starts[i];
      for (let k = 0; k < 3; k += 1) positions[n * 3 + k] = cloud.buffer.readFloatLE(at + k * 4);
      const list = at + cloud.fixed;
      for (let k = 0; k < cloud.buffer[list]; k += 1) {
        const here = list + 1 + k * 4;
        cloud.buffer.writeUInt32LE(cloud.views[cloud.buffer.readUInt32LE(here)], here);
      }
      source[n] = s;
    }
  });
  const keep = pickBestPass(positions, source, spacing);
  const kept = keep.reduce((sum, k) => sum + k, 0);
  const out = [Buffer.from(clouds[0].header.replace(/vertex \d+/, `vertex ${kept}`), 'latin1')];
  n = 0;
  for (const cloud of clouds) {
    for (let i = 0; i < cloud.count;) {
      if (!keep[n + i]) { i += 1; continue; }
      let end = i;
      while (end < cloud.count && keep[n + end]) end += 1;
      out.push(cloud.buffer.subarray(cloud.starts[i], cloud.starts[end]));
      i = end;
    }
    n += cloud.count;
  }
  return { buffer: Buffer.concat(out), kept, total };
}

/** Image names in the order an OpenMVS scene file numbers them. */
export function sceneImages(buffer, names) {
  return names.map((name) => [buffer.indexOf(name, 0, 'latin1'), name])
    .filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]).map(([, name]) => name);
}

/** Typical distance from a camera to what it sees, from the solved points. */
export function typicalDepth(images, points) {
  const centers = new Map();
  for (let i = 0, at = 8; i < Number(images.readBigUInt64LE(0)); i += 1) {
    const [w, x, y, z, a, b, c] = Array.from({ length: 7 }, (_, k) => images.readDoubleLE(at + 4 + k * 8));
    centers.set(images.readUInt32LE(at), [
      -((1 - 2 * (y * y + z * z)) * a + 2 * (x * y + w * z) * b + 2 * (x * z - w * y) * c),
      -(2 * (x * y - w * z) * a + (1 - 2 * (x * x + z * z)) * b + 2 * (y * z + w * x) * c),
      -(2 * (x * z + w * y) * a + 2 * (y * z - w * x) * b + (1 - 2 * (x * x + y * y)) * c),
    ]);
    const nameEnd = images.indexOf(0, at + 64);
    at = nameEnd + 9 + Number(images.readBigUInt64LE(nameEnd + 1)) * 24;
  }
  const depths = [];
  for (let i = 0, at = 8; i < Number(points.readBigUInt64LE(0)); i += 1) {
    const length = Number(points.readBigUInt64LE(at + 43));
    const camera = length ? centers.get(points.readUInt32LE(at + 51)) : null;
    if (camera) depths.push(Math.hypot(...camera.map((v, k) => v - points.readDoubleLE(at + 8 + k * 8))));
    at += 51 + length * 8;
  }
  return depths.sort((a, b) => a - b)[depths.length >> 1] || 0;
}

/**
 * Writes `cloudPath` from stretches measured one at a time. Returns null when
 * the flight is too short to split, and the caller measures it in one go.
 *
 * @param {(args:{dir:string, scene:string, index:number, count:number, frames:number}) => Promise<void>} measure
 *   imports `dir` into `scene` and leaves scene_dense.ply beside it
 */
export async function measureInStretches({ dense, scene, cloudPath, dir, measure, logger = null }) {
  const read = (name) => readFile(join(dense, 'sparse', name));
  const [cameras, images, points] = await Promise.all(['cameras.bin', 'images.bin', 'points3D.bin'].map(read));
  const names = imageNames(images);
  const plan = planStretches(names);
  if (plan.length < 2 || plan.length > 250) return null;
  const numbers = new Map(sceneImages(await readFile(scene), names).map((name, i) => [name, i]));
  if (numbers.size !== names.length) return null;
  await rm(dir, { recursive: true, force: true });
  const parts = [];
  for (const [index, stretch] of plan.entries()) {
    const work = join(dir, String(index + 1));
    await mkdir(join(work, 'sparse'), { recursive: true });
    const wanted = new Set(stretch);
    const thin = thinModel(images, points, (name) => wanted.has(name));
    await Promise.all([['cameras.bin', cameras], ['images.bin', thin.images], ['points3D.bin', thin.points]]
      .map(([name, data]) => writeFile(join(work, 'sparse', name), data)));
    const part = join(work, 'scene.mvs');
    await measure({ dir: work, scene: part, index, count: plan.length, frames: stretch.length });
    const cloud = join(work, 'scene_dense.ply');
    if (existsSync(cloud)) {
      const buffer = await readFile(cloud);
      if (readDenseCloud(buffer)) {
        parts.push({ buffer, views: sceneImages(await readFile(part), stretch).map((name) => numbers.get(name)) });
      }
    }
    await rm(work, { recursive: true, force: true });
  }
  if (!parts.length) return null;
  const merged = mergeClouds(parts, typicalDepth(images, points) * 0.006);
  if (!merged) return null;
  await writeFile(cloudPath, merged.buffer);
  await rm(dir, { recursive: true, force: true });
  logger?.ok(`Merged ${plan.length} stretches of flight: ${merged.kept.toLocaleString()} points, ${(merged.total - merged.kept).toLocaleString()} coarser copies dropped`);
  return merged;
}
