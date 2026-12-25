/**
 * The interactive half of picking a subject: the operator pauses on a frame,
 * clicks, and sees the outline straight away.
 *
 * The model stays loaded between clicks and is let go after a quiet minute, so
 * it is not holding video memory when a reconstruction starts.
 */

import { randomUUID } from 'node:crypto';
import { decodeImage, resizeImage } from './image.mjs';
import { createSegmenter, maskExtent, segmenterInstalled } from './segment.mjs';

const IDLE_MS = 60_000;
const MAX_IMAGES = 4;

export function createOutliner() {
  let segmenter = null;
  let timer = null;
  const embedded = new Map();
  // One request at a time: they share one network and one graphics card.
  let queue = Promise.resolve();
  const inTurn = (work) => {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  };
  const rest = () => {
    clearTimeout(timer);
    timer = setTimeout(() => release(), IDLE_MS);
    timer.unref?.();
  };
  const release = () => inTurn(async () => {
    clearTimeout(timer);
    embedded.clear();
    const open = segmenter;
    segmenter = null;
    await open?.close();
  });

  return {
    available: segmenterInstalled,
    release,
    /** Prepare a JPEG or PNG for clicking on. */
    prepare: (bytes) => inTurn(async () => {
      const image = resizeImage(decodeImage(bytes), 1024);
      segmenter ??= await createSegmenter();
      const id = randomUUID();
      embedded.set(id, await segmenter.embed(image));
      if (embedded.size > MAX_IMAGES) embedded.delete(embedded.keys().next().value);
      rest();
      return { id, width: image.width, height: image.height };
    }),
    /** The outline for some clicks: logits as signed bytes, inside above zero. */
    outline: (id, points) => inTurn(async () => {
      const embedding = embedded.get(id);
      if (!embedding || !segmenter) return null;
      const [best] = await segmenter.outline(embedding, { points });
      rest();
      const extent = maskExtent(best.logits);
      return {
        mask: Buffer.from(Int8Array.from(best.logits, (v) => Math.max(-127, Math.min(127, v * 8))).buffer).toString('base64'),
        box: extent?.box || null,
        share: extent?.share || 0,
        score: best.score,
      };
    }),
  };
}
