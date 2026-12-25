/**
 * What kind of video this is, and what the pipeline must do differently for it.
 *
 * Every default in this project was tuned on drone footage: sky is masked out,
 * scale comes from flight altitude, unseen walls are estimated down to the
 * ground, and the whole landscape is kept. Applied to a chair or a person, those
 * mask the white wall behind it as "sky", call the room 82 m tall and spend most
 * of the triangles on the background.
 *
 * `focus`  keeps only what the camera circled, as a multiple of the median
 *          camera-to-subject distance. null keeps the whole scene.
 * `height` metres from the camera to the ground, for scale. Ignored when the
 *          operator gives the subject's real height.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { parsePly } from './ply.mjs';
import { median } from './spatial.mjs';

export const CAPTURE_TYPES = Object.freeze({
  drone: { label: 'Drone flight', skyMask: true, focus: null, height: 82, completion: true },
  building: { label: 'Building or street', skyMask: true, focus: null, height: 1.6, completion: false },
  indoor: { label: 'Room or interior', skyMask: false, focus: null, height: 1.5, completion: false },
  object: { label: 'Object or product', skyMask: false, focus: 0.62, height: 1, completion: false },
  person: { label: 'Person', skyMask: false, focus: 0.8, height: 1.4, completion: false },
});

/** Validate what a client sent. Unknown or absent means drone, as before. */
export function normalizeCapture(raw) {
  const type = Object.hasOwn(CAPTURE_TYPES, raw?.type) ? raw.type : 'drone';
  const height = Number(raw?.subjectHeight);
  return {
    type,
    subjectHeight: type !== 'drone' && Number.isFinite(height) && height >= 0.01 && height <= 1000 ? height : null,
  };
}

/** The settings a job runs with; jobs from before capture types are drone jobs. */
export const captureProfile = (job) => CAPTURE_TYPES[job?.capture?.type] || CAPTURE_TYPES.drone;

/**
 * The point the cameras circle and how far away it is.
 *
 * Least-squares intersection of the viewing rays. Returns null when they do not
 * converge (a walk past a facade, a pan from one spot), because cropping around
 * a meaningless point would throw the subject away.
 */
export function cameraFocus(poses) {
  if (poses.length < 8) return null;
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const b = [0, 0, 0];
  const rays = poses.map((p) => {
    const n = Math.hypot(...p.viewAxis) || 1;
    return { c: p.center, d: p.viewAxis.map((v) => v / n) };
  });
  for (const { c, d } of rays) {
    for (let i = 0; i < 3; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        const m = (i === j ? 1 : 0) - d[i] * d[j];
        A[i][j] += m;
        b[i] += m * c[j];
      }
    }
  }
  const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
    - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
    + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const det = det3(A);
  // Parallel rays make this singular; det/n^3 is 0 for them and ~0.3 for an orbit.
  if (Math.abs(det) / rays.length ** 3 < 0.004) return null;
  const centre = [0, 1, 2].map((k) => det3(A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)))) / det);
  const along = rays.map(({ c, d }) => d.reduce((sum, v, k) => sum + v * (centre[k] - c[k]), 0));
  const inFront = along.filter((v) => v > 0).length / rays.length;
  if (inFront < 0.8) return null;
  const distance = median(rays.map(({ c }) => Math.hypot(...centre.map((v, k) => v - c[k]))));
  const miss = median(rays.map(({ c }, i) => Math.sqrt(Math.max(0,
    centre.reduce((sum, v, k) => sum + (v - c[k]) ** 2, 0) - along[i] ** 2))));
  if (miss > distance * 0.5) return null;
  return { centre, distance };
}

/** Which vertices lie inside a sphere. */
export function verticesInSphere(positions, centre, radius) {
  const inside = new Uint8Array(positions.length / 3);
  for (let i = 0; i < inside.length; i += 1) {
    inside[i] = Math.hypot(positions[i * 3] - centre[0], positions[i * 3 + 1] - centre[1], positions[i * 3 + 2] - centre[2]) <= radius ? 1 : 0;
  }
  return inside;
}

/** Keep the faces whose corners are all marked, then drop loose fragments. */
export function cropMesh(positions, indices, inside) {
  const parent = Int32Array.from(inside, (_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const kept = [];
  for (let f = 0; f < indices.length; f += 3) {
    const [a, b, c] = [indices[f], indices[f + 1], indices[f + 2]];
    if (!inside[a] || !inside[b] || !inside[c]) continue;
    kept.push(f);
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
  }
  const size = new Map();
  for (const f of kept) { const r = find(indices[f]); size.set(r, (size.get(r) || 0) + 1); }
  const largest = Math.max(0, ...size.values());
  const remap = new Int32Array(inside.length).fill(-1);
  const outPositions = [];
  const outIndices = [];
  for (const f of kept) {
    if (size.get(find(indices[f])) < largest * 0.1) continue;
    for (let k = 0; k < 3; k += 1) {
      const v = indices[f + k];
      if (remap[v] < 0) {
        remap[v] = outPositions.length / 3;
        outPositions.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
      }
      outIndices.push(remap[v]);
    }
  }
  return { positions: Float32Array.from(outPositions), indices: Uint32Array.from(outIndices) };
}

/** Geometry-only binary PLY, as OpenMVS TextureMesh reads it. */
export function meshPly(positions, indices) {
  const vertices = positions.length / 3;
  const faces = indices.length / 3;
  const head = Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${vertices}\nproperty float x\nproperty float y\nproperty float z\nelement face ${faces}\nproperty list uchar int vertex_indices\nend_header\n`);
  const body = Buffer.alloc(faces * 13);
  for (let f = 0; f < faces; f += 1) {
    body[f * 13] = 3;
    for (let k = 0; k < 3; k += 1) body.writeInt32LE(indices[f * 3 + k], f * 13 + 1 + k * 4);
  }
  return Buffer.concat([head, Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength), body]);
}

/**
 * Cut the background away from a mesh on disk, in place.
 * Returns what was kept, or null with the file untouched if cropping is unsafe.
 */
export async function isolateSubject(path, poses, focusRatio) {
  const focus = cameraFocus(poses);
  if (!focus) return null;
  const mesh = parsePly(await readFile(path));
  if (!mesh.indices?.length) return null;
  const cropped = cropMesh(mesh.positions, mesh.indices, verticesInSphere(mesh.positions, focus.centre, focus.distance * focusRatio));
  if (cropped.indices.length / 3 < 2000) return null;
  await writeFile(path, meshPly(cropped.positions, cropped.indices));
  return { before: mesh.indices.length / 3, after: cropped.indices.length / 3, positions: cropped.positions };
}

/** Keep only the cloud points inside the box around the isolated subject. */
export function cropCloud(cloud, subject) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < subject.length; i += 1) {
    low[i % 3] = Math.min(low[i % 3], subject[i]);
    high[i % 3] = Math.max(high[i % 3], subject[i]);
  }
  const { positions } = cloud;
  const kept = [];
  for (let i = 0; i < positions.length; i += 3) {
    if ([0, 1, 2].every((k) => positions[i + k] >= low[k] && positions[i + k] <= high[k])) kept.push(i);
  }
  const pick = (source) => {
    if (!source) return source;
    const out = new source.constructor(kept.length * 3);
    kept.forEach((from, to) => { for (let k = 0; k < 3; k += 1) out[to * 3 + k] = source[from + k]; });
    return out;
  };
  return { ...cloud, positions: pick(positions), colors: pick(cloud.colors), normals: pick(cloud.normals) };
}

/** Scale that makes the subject its real height, given the up rotation. */
export function scaleFromSubject(positions, rotation, realHeight, isolated = false) {
  const up = rotation[1];
  const heights = new Float32Array(positions.length / 3);
  for (let i = 0; i < heights.length; i += 1) {
    heights[i] = up[0] * positions[i * 3] + up[1] * positions[i * 3 + 1] + up[2] * positions[i * 3 + 2];
  }
  heights.sort();
  // Strays sit at the extremes of a whole scene; an isolated subject has none.
  const [low, high] = isolated ? [0, 1] : [0.002, 0.999];
  const at = (p) => heights[Math.min(heights.length - 1, Math.floor(heights.length * p))];
  const extent = at(high) - at(low);
  return extent > 0 ? realHeight / extent : null;
}

const ADVICE = {
  drone: 'Fly slowly, keep at least 60% overlap between neighbouring views, and avoid pure panning from one spot.',
  building: 'Walk sideways along or around the building instead of standing still and turning.',
  indoor: 'Move through the room sideways; turning on the spot gives no depth. Plain white walls need furniture or pictures in view.',
  object: 'Keep the object still and walk the camera all the way around it. A turntable only works against a plain background.',
  person: 'The person must stand completely still while the camera walks all the way around them. A talking, walking or fixed-camera clip cannot be turned into 3D.',
};

/** What to film differently, for the error shown when a clip cannot be solved. */
export const captureAdvice = (job) => ADVICE[job?.capture?.type] || ADVICE.drone;
