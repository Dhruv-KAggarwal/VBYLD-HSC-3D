/**
 * A whole model of one person or object that was filmed from one side only.
 *
 * Photogrammetry cannot help here: it only knows what the camera saw. Instead an
 * AI model looks at one picture and estimates the full shape, and the picture is
 * laid over the front. The result says it is an estimate everywhere it is shown.
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeCapture } from '../capture.mjs';
import { writeMeshGlb } from '../glbmesh.mjs';
import { decodeImage, encodeImage } from '../image.mjs';
import { createLogger } from '../logger.mjs';
import { simplifierReady, simplifyGeometry } from '../lod/simplify.mjs';
import { splitMesh } from '../meshdata.mjs';
import { readInputs, writeJson } from '../multivideo/manifest.mjs';
import { frameJpeg } from '../multivideo/video-input.mjs';
import { projectPath } from '../paths.mjs';
import { commands, createProgressTracker, normalizeQuality, run } from '../reconstruct.mjs';
import { createSegmenter, maskAt, maskExtent } from '../segment.mjs';
import { normalizeSubject } from '../subject.mjs';
import { renderTurntable, turntablePath, turntableSettings } from '../turntable.mjs';
import { boundsOf, facing, paint, quarterTurn } from './paint.mjs';
import { aiInstalled, aiPython, aiWeights } from './setup.mjs';

const PLAN = [
  { key: 'cutout', label: 'Cutting out the subject', detail: 'One picture, everything around it removed', weight: 0.08 },
  { key: 'estimate', label: 'Estimating the whole shape', detail: 'The AI works out the sides that were not filmed', weight: 0.62 },
  { key: 'texture', label: 'Applying the photo texture', detail: 'The picture on the front, matching colours elsewhere', weight: 0.1 },
  { key: 'turntable', label: 'Rendering turntable video', detail: '360-degree flyaround of the finished model', weight: 0.2 },
];
const PROFILE = {
  fast: { steps: 25, depth: 8, faces: 120_000 },
  balanced: { steps: 50, depth: 9, faces: 300_000 },
  detailed: { steps: 75, depth: 9, faces: 600_000 },
};
export const ESTIMATE_NOTE = 'The sides that were not filmed are an AI estimate. Use this model for looking, not for measuring or as evidence of what is there.';
const DEFAULT_HEIGHT = { person: 1.7, object: 1 };

/** The subject on white in a square with a tenth of air around it, as raw RGB. */
export function cutOut(image, logits) {
  const { box } = maskExtent(logits);
  const [x0, y0, x1, y1] = [box[0] * image.width, box[1] * image.height, box[2] * image.width, box[3] * image.height].map(Math.round);
  const size = Math.round(Math.max(x1 - x0, y1 - y0) * 1.2);
  const left = Math.round((x0 + x1 - size) / 2); const top = Math.round((y0 + y1 - size) / 2);
  const data = new Uint8Array(size * size * 3).fill(255);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const [sx, sy] = [left + x, top + y];
      if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue;
      const inside = 1 / (1 + Math.exp(-2 * maskAt(logits, (sx + 0.5) / image.width, (sy + 0.5) / image.height)));
      if (inside < 0.02) continue;
      const from = (sy * image.width + sx) * 3; const to = (y * size + x) * 3;
      for (let k = 0; k < 3; k += 1) data[to + k] = Math.round(image.data[from + k] * inside + 255 * (1 - inside));
    }
  }
  return { data, size };
}

/** The frame the operator pointed at, and the outline of what they meant. */
async function subjectPicture(job, pick) {
  let video = job.input;
  if (job.mode === 'multi') {
    const { videos } = await readInputs(job.work);
    const chosen = videos.find((v) => v.id === pick.video) || videos.find((v) => v.settings.enabled);
    video = join(job.work, chosen.file);
  }
  const image = decodeImage(await frameJpeg(commands.ffmpeg, video, pick.time));
  const segmenter = await createSegmenter();
  try {
    const [best] = await segmenter.outline(await segmenter.embed(image), { points: pick.points });
    if ((maskExtent(best.logits)?.share || 0) < 0.002) throw new Error('Nothing could be outlined where you clicked. Pick a clearer moment, with the subject larger in the picture.');
    return { image, logits: best.logits };
  } finally { await segmenter.close(); }
}

const floats = async (path) => { const b = await readFile(path); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const ints = async (path) => { const b = await readFile(path); return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

/** Raw network output to the finished GLB. Pure apart from encoding the picture. */
export async function buildModel({ positions: raw, indices: rawIndices, image, logits, height, faces }) {
  await simplifierReady();
  const { turns, scores } = facing(raw, rawIndices, logits, image.width / image.height);
  // Marching cubes makes far more triangles than the shape has detail.
  let { indices } = simplifyGeometry(raw, rawIndices, faces, 0.002, { prune: true });
  const used = new Int32Array(raw.length / 3).fill(-1);
  let count = 0;
  indices = indices.map((v) => { if (used[v] < 0) { used[v] = count; count += 1; } return used[v]; });
  const compact = new Float32Array(count * 3);
  used.forEach((to, from) => { if (to >= 0) compact.set(raw.subarray(from * 3, from * 3 + 3), to * 3); });
  const positions = quarterTurn(compact, turns);
  // Consistently outward, whatever order the triangles came in.
  let volume = 0;
  for (let f = 0; f < indices.length; f += 3) {
    const [a, b, c] = [indices[f] * 3, indices[f + 1] * 3, indices[f + 2] * 3];
    volume += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1])
      - positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c])
      + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  if (volume < 0) for (let f = 0; f < indices.length; f += 3) [indices[f + 1], indices[f + 2]] = [indices[f + 2], indices[f + 1]];

  const { seenFaces, uvs, colors, seenShare } = paint({ positions, indices, image, logits });
  // Standing on the ground, centred, at its real height.
  const { min, max } = boundsOf(positions);
  const scale = height / (max[1] - min[1]);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - (min[0] + max[0]) / 2) * scale;
    positions[i + 1] = (positions[i + 1] - min[1]) * scale;
    positions[i + 2] = (positions[i + 2] - (min[2] + max[2]) / 2) * scale;
  }
  const photo = await encodeImage(image, { format: 'jpeg', quality: 92 });
  const { primitives } = splitMesh({
    positions, indices, uvs, colors,
    facePrim: Uint16Array.from(seenFaces, (seen) => (seen ? 0 : 1)),
    prims: [
      { material: { name: 'Photo' }, imageIndex: 0, hasUv: true, hasColor: false },
      { material: { name: 'SkyforgeEstimated' }, imageIndex: null, hasUv: false, hasColor: true },
    ],
  });
  const glb = writeMeshGlb({ primitives, images: [photo], unlit: true, extras: { skyforge: { estimatedByAi: true, note: ESTIMATE_NOTE } } });
  return { glb, faces: indices.length / 3, vertices: count, seenShare, turns, scores };
}

/** Runs like reconstruct(job), for a job with `oneSide` set. */
export async function completeFromPicture(job) {
  const products = join(job.work, 'products');
  const scratch = join(job.work, 'ai');
  job.log = [];
  job.logSeq = 0;
  job.lastOutputAt = Date.now();
  const logger = createLogger({
    label: `${job.fileName || 'capture'} · one side`,
    files: [join(job.work, 'pipeline.log'), projectPath('logs', 'skyforge.log')],
    quiet: Boolean(job.quietLog),
    onLine: (line) => {
      job.lastOutputAt = line.at;
      job.logSeq += 1;
      job.log.push({ seq: job.logSeq, level: line.level, message: line.message, at: line.at });
      if (job.log.length > 1500) job.log.splice(0, job.log.length - 1500);
    },
  });
  job.logger = logger;
  const tracker = createProgressTracker(job, PLAN, () => Date.now(), logger);
  job.tracker = tracker;
  const stop = () => { if (job.cancelled) throw new Error('Cancelled by the operator.'); };

  if (!aiInstalled()) throw new Error('The AI add-on is not installed on this PC. Install it under "I only filmed one side".');
  const pick = normalizeSubject(job.pick);
  if (!pick) throw new Error('Click on the person or object first, so the AI knows what to complete.');
  job.capture = normalizeCapture(job.capture);
  const quality = normalizeQuality(job.quality);
  const profile = PROFILE[quality] || PROFILE.balanced;
  const height = job.capture.subjectHeight || DEFAULT_HEIGHT[job.capture.type] || 1;
  await mkdir(products, { recursive: true });
  await mkdir(scratch, { recursive: true });

  tracker.start('cutout');
  const { image, logits } = await subjectPicture(job, pick);
  const cut = cutOut(image, logits);
  await writeFile(join(scratch, 'cut.rgb'), cut.data);
  logger.metric('subject', `${cut.size} pixels square`);
  if (cut.size < 300) logger.warn('The subject is small in this picture, so expect a rough shape.');
  stop();

  await run(aiPython(), [
    projectPath('tools', 'python', 'complete_ai.py'),
    '--picture', join(scratch, 'cut.rgb'), '--size', String(cut.size), '--weights', aiWeights(), '--out', scratch,
    '--steps', String(profile.steps), '--depth', String(profile.depth),
  ], scratch, job, 'Estimating the whole shape', { stage: 'estimate', timeoutMs: 60 * 60_000 });
  stop();

  tracker.start('texture');
  const model = await buildModel({
    positions: await floats(join(scratch, 'vertices.f32')), indices: await ints(join(scratch, 'faces.u32')),
    image, logits, height, faces: profile.faces,
  });
  logger.metric('facing', `${model.turns * 90} degrees (outline match ${model.scores.map((s) => s.toFixed(2)).join(', ')})`);
  await writeFile(join(products, 'model.glb'), model.glb);
  job.metrics = {
    generatedAt: new Date().toISOString(),
    source: job.fileName,
    captureType: job.capture.type,
    aiEstimated: true,
    photographedShare: Math.round(model.seenShare * 100) / 100,
    meshFaces: model.faces,
    meshVertices: model.vertices,
    profile: quality,
    scaleSource: job.capture.subjectHeight ? 'subject-height' : 'assumed',
    scaleReliable: false,
    subjectPicked: true,
  };
  await writeJson(join(products, 'metadata.json'), job.metrics);
  job.warning = ESTIMATE_NOTE;
  job.result = { model: join(products, 'model.glb'), texturedModel: join(products, 'model.glb'), metadata: join(products, 'metadata.json'), format: 'GLB 3D mesh, partly estimated by AI' };
  job.modelReady = true;
  stop();

  tracker.start('turntable');
  const film = await renderTurntable({
    glbPath: join(products, 'model.glb'), outPath: turntablePath(products), ffmpeg: commands.ffmpeg,
    ...turntableSettings(quality), elevation: 8, focus: { whole: true },
    onProgress: ({ fraction }) => { job.lastOutputAt = Date.now(); tracker.fraction(fraction); },
  });
  if (film.ok) Object.assign(job.result, { video: film.path, poster: film.posterPath });
  else logger.warn(`Turntable not rendered: ${film.reason}`);
  if (existsSync(scratch)) await rm(scratch, { recursive: true, force: true }).catch(() => {});
  tracker.finish();
}
