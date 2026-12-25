/**
 * A second copy of the solved scene holding fewer photographs, for texturing.
 *
 * Every triangle takes its colour from one photograph, and choosing which costs
 * time for every photograph that sees it. Neighbouring video frames show nearly
 * the same thing, so on long captures most of that choice is wasted. The shape
 * is still built from all of them.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { videoOfImage } from './multivideo/manifest.mjs';

const recordEnd = (buffer, start) => {
  const nameEnd = buffer.indexOf(0, start + 64);
  return { name: buffer.toString('utf8', start + 64, nameEnd), end: nameEnd + 9 + Number(buffer.readBigUInt64LE(nameEnd + 1)) * 24 };
};

const counted = (count, parts) => {
  const head = Buffer.alloc(8);
  head.writeBigUInt64LE(BigInt(count));
  return Buffer.concat([head, ...parts]);
};

/** Every `step`-th image of each video, always with its first and last. */
export function thinNames(names, step) {
  const videos = new Map();
  for (const name of [...names].sort()) {
    const video = videoOfImage(name) || '';
    if (!videos.has(video)) videos.set(video, []);
    videos.get(video).push(name);
  }
  return new Set([...videos.values()].flatMap((list) => list.filter((_, i) => i % step === 0 || i === list.length - 1)));
}

/** Every image name in images.bin. */
export function imageNames(images) {
  const names = [];
  for (let i = 0, at = 8; i < Number(images.readBigUInt64LE(0)); i += 1) {
    const { name, end } = recordEnd(images, at);
    names.push(name);
    at = end;
  }
  return names;
}

/** Drop images from images.bin, and their observations from points3D.bin. */
export function thinModel(images, points, keepName) {
  const kept = [];
  const ids = new Set();
  for (let i = 0, at = 8; i < Number(images.readBigUInt64LE(0)); i += 1) {
    const { name, end } = recordEnd(images, at);
    if (keepName(name)) { kept.push(images.subarray(at, end)); ids.add(images.readUInt32LE(at)); }
    at = end;
  }
  const solid = [];
  const gone = new Set();
  for (let i = 0, at = 8; i < Number(points.readBigUInt64LE(0)); i += 1) {
    const length = Number(points.readBigUInt64LE(at + 43));
    const track = [];
    for (let k = 0; k < length; k += 1) {
      const entry = at + 51 + k * 8;
      if (ids.has(points.readUInt32LE(entry))) track.push(points.subarray(entry, entry + 8));
    }
    if (track.length >= 2) {
      const head = Buffer.from(points.subarray(at, at + 51));
      head.writeBigUInt64LE(BigInt(track.length), 43);
      solid.push(head, ...track);
    } else gone.add(points.readBigUInt64LE(at));
    at += 51 + length * 8;
  }
  // Observations of dropped points become "no point" (all ones).
  const cleaned = kept.map((record) => {
    const copy = Buffer.from(record);
    const nameEnd = copy.indexOf(0, 64);
    for (let at = nameEnd + 9 + 16; at < copy.length; at += 24) {
      if (gone.has(copy.readBigUInt64LE(at))) copy.writeBigUInt64LE(0xffffffffffffffffn, at);
    }
    return copy;
  });
  return { images: counted(cleaned.length, cleaned), points: counted(Number(points.readBigUInt64LE(0)) - gone.size, solid), kept: cleaned.length };
}

/** Writes `<out>/sparse`; the photographs themselves stay where they are. */
export async function thinWorkspace(dense, out, step) {
  const source = join(dense, 'sparse');
  if (!['cameras.bin', 'images.bin', 'points3D.bin'].every((name) => existsSync(join(source, name)))) return null;
  const images = await readFile(join(source, 'images.bin'));
  const names = imageNames(images);
  const keep = thinNames(names, step);
  const thin = thinModel(images, await readFile(join(source, 'points3D.bin')), (name) => keep.has(name));
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'sparse'), { recursive: true });
  await writeFile(join(out, 'sparse', 'cameras.bin'), await readFile(join(source, 'cameras.bin')));
  await writeFile(join(out, 'sparse', 'images.bin'), thin.images);
  await writeFile(join(out, 'sparse', 'points3D.bin'), thin.points);
  return { kept: thin.kept, total: names.length };
}
