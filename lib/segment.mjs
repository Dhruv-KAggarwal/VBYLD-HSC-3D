/**
 * Outlines one thing in a photograph from a click on it.
 *
 * SAM 2.1 (tiny) through ONNX Runtime, on the GPU via DirectML with the CPU as
 * fallback. An image is embedded once (the slow half); each click after that
 * takes milliseconds.
 */

import { existsSync } from 'node:fs';
import { enginePath, projectPath } from './paths.mjs';

const INPUT = 1024;
/** Mask edge length. Masks cover the whole image, whatever its shape. */
export const MASK_SIZE = 256;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

// Packaged builds carry the model inside the app; a checkout keeps it with the engines.
const modelPath = (name) => [projectPath('models', name), enginePath('models', name)].find(existsSync) || enginePath('models', name);
const encoderPath = () => modelPath('sam2.1-tiny-encoder.onnx');
const decoderPath = () => modelPath('sam2.1-tiny-decoder.onnx');

export const segmenterInstalled = () => existsSync(encoderPath()) && existsSync(decoderPath());

/** RGB(A) pixels to the network's normalised 1024x1024 planes, box-averaged when shrinking. */
export function toInput({ data, width, height }, size = INPUT) {
  const channels = Math.round(data.length / (width * height));
  const out = new Float32Array(3 * size * size);
  const span = (i, extent) => {
    const from = Math.floor((i * extent) / size);
    return [from, Math.max(from + 1, Math.ceil(((i + 1) * extent) / size))];
  };
  const columns = Array.from({ length: size }, (_, x) => span(x, width));
  for (let y = 0; y < size; y += 1) {
    const [y0, y1] = span(y, height);
    for (let x = 0; x < size; x += 1) {
      const [x0, x1] = columns[x];
      let r = 0; let g = 0; let b = 0;
      for (let v = y0; v < y1; v += 1) {
        for (let u = x0; u < x1; u += 1) {
          const at = (v * width + u) * channels;
          r += data[at]; g += data[at + 1]; b += data[at + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0) * 255;
      const at = y * size + x;
      out[at] = (r / n - MEAN[0]) / STD[0];
      out[at + size * size] = (g / n - MEAN[1]) / STD[1];
      out[at + 2 * size * size] = (b / n - MEAN[2]) / STD[2];
    }
  }
  return out;
}

/** Mask logit at a position given as a fraction of the image; positive is inside. */
export function maskAt(logits, u, v) {
  const x = Math.min(MASK_SIZE - 1.001, Math.max(0, u * MASK_SIZE - 0.5));
  const y = Math.min(MASK_SIZE - 1.001, Math.max(0, v * MASK_SIZE - 0.5));
  const x0 = Math.floor(x); const y0 = Math.floor(y);
  const fx = x - x0; const fy = y - y0;
  const at = y0 * MASK_SIZE + x0;
  return (logits[at] * (1 - fx) + logits[at + 1] * fx) * (1 - fy)
    + (logits[at + MASK_SIZE] * (1 - fx) + logits[at + MASK_SIZE + 1] * fx) * fy;
}

/** Bounding box [u0, v0, u1, v1] and covered share of a mask, or null if empty. */
export function maskExtent(logits) {
  let x0 = MASK_SIZE; let y0 = MASK_SIZE; let x1 = -1; let y1 = -1; let count = 0;
  for (let y = 0; y < MASK_SIZE; y += 1) {
    for (let x = 0; x < MASK_SIZE; x += 1) {
      if (logits[y * MASK_SIZE + x] <= 0) continue;
      count += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!count) return null;
  return { box: [x0, y0, x1 + 1, y1 + 1].map((v) => v / MASK_SIZE), share: count / MASK_SIZE ** 2 };
}

/** DirectML adapter to use, -1 for the processor. Found once per run of the app. */
let adapter = null;

/**
 * Laptops list the slow built-in graphics first (2,150 ms a frame against 77 ms
 * on the NVIDIA chip beside it), so time each one instead of taking the default.
 */
async function fastestAdapter(ort) {
  const blank = () => new ort.Tensor('float32', new Float32Array(3 * INPUT * INPUT), [1, 3, INPUT, INPUT]);
  let best = { id: -1, ms: Infinity };
  for (const id of [1, 0, 2]) {
    let session = null;
    try {
      session = await ort.InferenceSession.create(encoderPath(), { executionProviders: [{ name: 'dml', deviceId: id }, 'cpu'], logSeverityLevel: 3 });
      await session.run({ [session.inputNames[0]]: blank() });
      const from = performance.now();
      await session.run({ [session.inputNames[0]]: blank() });
      const ms = performance.now() - from;
      if (ms < best.ms) best = { id, ms };
    } catch { /* no such adapter, or it cannot run this */ } finally { await session?.release(); }
    if (best.ms < 400) break;
  }
  return best.id;
}

export async function createSegmenter() {
  if (!segmenterInstalled()) throw new Error('The subject-picking model is not installed.');
  const { default: ort } = await import('onnxruntime-node');
  const open = (path) => ort.InferenceSession.create(path, {
    executionProviders: device === 'cpu' ? ['cpu'] : [{ name: 'dml', deviceId: adapter }, 'cpu'], logSeverityLevel: 3,
  });
  adapter ??= await fastestAdapter(ort);
  let device = adapter < 0 ? 'cpu' : 'dml';
  let encoder = await open(encoderPath());
  let decoder = await open(decoderPath());

  return {
    get device() { return device; },

    async embed(image) {
      const input = new ort.Tensor('float32', toInput(image), [1, 3, INPUT, INPUT]);
      try {
        return await encoder.run({ [encoder.inputNames[0]]: input });
      } catch (error) {
        if (device === 'cpu') throw error;
        // Out of video memory, usually. Slower on the processor, but it works.
        device = 'cpu';
        await encoder.release(); await decoder.release();
        encoder = await open(encoderPath());
        decoder = await open(decoderPath());
        return encoder.run({ [encoder.inputNames[0]]: input });
      }
    },

    /**
     * Candidate masks, best first. `points` are [u, v, label] with label 1 on
     * the thing and 0 beside it; `box` is [u0, v0, u1, v1]; `prior` is an
     * earlier mask of the same image to refine. All as fractions of the image.
     */
    async outline(embedding, { points = [], box = null, prior = null }) {
      const prompts = points.map(([u, v, label]) => [u, v, label ? 1 : 0]);
      if (box) prompts.push([box[0], box[1], 2], [box[2], box[3], 3]);
      const feeds = {
        ...embedding,
        input_points: new ort.Tensor('float32', Float32Array.from(prompts.flatMap(([u, v]) => [u * INPUT, v * INPUT])), [1, 1, prompts.length, 2]),
        input_labels: new ort.Tensor('int64', BigInt64Array.from(prompts.map((p) => BigInt(p[2]))), [1, 1, prompts.length]),
        input_masks: new ort.Tensor('float32', prior || new Float32Array(MASK_SIZE ** 2), [1, 1, MASK_SIZE, MASK_SIZE]),
        has_mask_input: new ort.Tensor('float32', [prior ? 1 : 0], [1]),
      };
      const result = await decoder.run(feeds);
      const scores = result.iou_scores.data;
      const masks = result.pred_masks.data;
      const all = [...scores].map((score, i) => ({
        slot: i, score, logits: Float32Array.from(masks.subarray(i * MASK_SIZE ** 2, (i + 1) * MASK_SIZE ** 2)),
      }));
      // One click is ambiguous (a shirt or the person wearing it?), so weigh the
      // three readings. With more to go on, slot 0 is the trained answer.
      const settled = prior || box || points.length > 1;
      return settled ? [all[0], ...all.slice(1)] : [...all.slice(1).sort((a, b) => b.score - a.score), all[0]];
    },

    async close() { await encoder.release(); await decoder.release(); },
  };
}
