/**
 * How far away everything in one photograph is, estimated by an AI model.
 *
 * Depth Anything V2 Small (Apache-2.0; the larger sizes are non-commercial)
 * through ONNX Runtime. It returns relative inverse depth: larger is nearer, with
 * an unknown scale and offset that fitDepth() recovers from measured surface.
 */

import { existsSync } from 'node:fs';
import { enginePath, projectPath } from '../paths.mjs';
import { toInput } from '../segment.mjs';

export const DEPTH_MODEL = {
  name: 'depth-anything-v2-small-fp16.onnx',
  url: 'https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx',
  sha256: '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04',
};
/** The network's own input edge, a multiple of its 14-pixel patches. */
export const DEPTH_SIZE = 518;

const modelPath = () => [projectPath('models', DEPTH_MODEL.name), enginePath('models', DEPTH_MODEL.name)].find(existsSync) || null;
export const depthInstalled = () => Boolean(modelPath());

export async function createDepthEstimator() {
  const path = modelPath();
  if (!path) throw new Error('The AI depth model is not installed.');
  const { default: ort } = await import('onnxruntime-node');
  const blank = () => new ort.Tensor('float32', new Float32Array(3 * DEPTH_SIZE * DEPTH_SIZE), [1, 3, DEPTH_SIZE, DEPTH_SIZE]);
  const open = (executionProviders) => ort.InferenceSession.create(path, { executionProviders, logSeverityLevel: 3 });
  // Laptops list two graphics chips and the slow one may come first, so each is
  // timed. The processor works too, at many seconds a picture.
  let session = null;
  let best = Infinity;
  for (const deviceId of [1, 0]) {
    let candidate = null;
    try {
      candidate = await open([{ name: 'dml', deviceId }, 'cpu']);
      await candidate.run({ [candidate.inputNames[0]]: blank() });
      const from = performance.now();
      await candidate.run({ [candidate.inputNames[0]]: blank() });
      const ms = performance.now() - from;
      if (ms < best) { await session?.release(); session = candidate; candidate = null; best = ms; }
    } catch { /* no such adapter, or it cannot run this */ } finally { await candidate?.release(); }
    if (best < 250) break;
  }
  session ??= await open(['cpu']);
  return {
    /** Inverse depth over the whole image, DEPTH_SIZE square, row by row. */
    async estimate(image) {
      const input = new ort.Tensor('float32', toInput(image, DEPTH_SIZE), [1, 3, DEPTH_SIZE, DEPTH_SIZE]);
      const output = await session.run({ [session.inputNames[0]]: input });
      return Float32Array.from(output[session.outputNames[0]].data);
    },
    close: () => session.release(),
  };
}

const solve = (pairs) => {
  let sx = 0; let sy = 0; let sxx = 0; let sxy = 0;
  for (const [x, y] of pairs) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const n = pairs.length;
  const d = n * sxx - sx * sx;
  if (Math.abs(d) < 1e-12) return null;
  const scale = (n * sxy - sx * sy) / d;
  return { scale, offset: (sy - scale * sx) / n };
};

/**
 * Scale and offset that turn the estimate into real inverse depth, from pixels
 * where the reconstruction already has a surface. `pairs` are [estimate, 1/z].
 * Poor agreement returns null: that photograph is then not used at all.
 */
export function fitDepth(pairs, { maxError = 0.08, minPairs = 60 } = {}) {
  let kept = pairs;
  let fit = null;
  for (let round = 0; round < 6; round += 1) {
    if (kept.length < minPairs) return null;
    fit = solve(kept);
    if (!fit || fit.scale <= 0) return null;
    const errors = pairs.map(([x, y]) => Math.abs(fit.scale * x + fit.offset - y) / y);
    const limit = Math.max(0.03, [...errors].sort((a, b) => a - b)[errors.length >> 1] * 2.5);
    kept = pairs.filter((_, i) => errors[i] <= limit);
  }
  const errors = kept.map(([x, y]) => Math.abs(fit.scale * x + fit.offset - y) / y).sort((a, b) => a - b);
  const error = errors[errors.length >> 1];
  // Most of the measured surface has to agree, not just a lucky part of it.
  return error <= maxError && kept.length >= pairs.length * 0.5 ? { ...fit, error } : null;
}
