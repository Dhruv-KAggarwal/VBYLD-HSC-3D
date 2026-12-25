/** GPU feature detection that survives a full graphics card. */

/**
 * Learned feature detection holds a whole frame in GPU memory. The profiles
 * limit frame width, so an upright phone clip arrives with far more pixels than
 * a drone frame and can exceed 8 GB. Frames are shrunk for detection only
 * (COLMAP reports positions at full size), and once more if memory still runs
 * out, for example because another program is using the card.
 */
const DETECTION_PIXELS = 1920 * 1080;
export async function detectFeatures({ run, commands, args, frame, learned, work, job, label, options, logger, beforeRetry = null }) {
  const { width, height } = frame;
  const longest = Math.max(width, height);
  const fit = Math.floor(longest * Math.min(1, Math.sqrt(DETECTION_PIXELS / (width * height))));
  const limits = !learned ? [null] : [fit < longest * 0.98 ? fit : null, Math.round(fit * 0.7), Math.round(fit * 0.5)];
  for (let i = 0; i < limits.length; i += 1) {
    try {
      await run(commands.colmap, [...args, ...(limits[i] ? ['--FeatureExtraction.max_image_size', String(limits[i])] : [])], work, job, label, options);
      return;
    } catch (error) {
      if (job.cancelled || i === limits.length - 1 || !/out of memory|3221226505|onnxruntime|CUDA/i.test(error.message)) throw error;
      logger?.warn(`The graphics card ran out of memory. Retrying feature detection at ${limits[i + 1]}px; closing other 3D programs helps.`);
      await beforeRetry?.();
    }
  }
}

/** Windows exit codes, or Mac signals, for a memory fault or a failed allocation. */
const CRASHED = /failed with code (3221225477|3221226505|3221225725|SIGSEGV|SIGBUS|SIGABRT|SIGKILL)\b|bad.?alloc|not enough memory/i;

/**
 * Runs an engine step again after it crashes, which on a busy PC almost always
 * means memory ran out. OpenMVS leaves finished depth maps on disk and picks
 * them up, so the second start is much shorter than the first.
 */
export async function restartCrashed({ start, job, logger, label, attempts = 2, pauseMs = 8000 }) {
  for (let i = 1; ; i += 1) {
    try {
      return await start();
    } catch (error) {
      if (job.cancelled || i >= attempts || !CRASHED.test(error.message)) throw error;
      logger?.warn(`${label} ran out of memory and stopped. Starting it again; closing other programs helps.`);
      await new Promise((resolve) => { setTimeout(resolve, pauseMs); });
    }
  }
}

/**
 * Matching, resumed after a GPU fault. COLMAP saves each pair as it goes and
 * skips the ones it has, so a second start only does what is left.
 */
export async function matchFeatures({ start, job, logger, attempts = 3, pauseMs = 5000 }) {
  for (let i = 1; ; i += 1) {
    try {
      await start();
      return;
    } catch (error) {
      if (job.cancelled || i >= attempts || !/out of memory|3221226505|onnxruntime|CUDA|CUBLAS/i.test(error.message)) throw error;
      logger?.warn(`The graphics card reported a fault while matching. Resuming (${i} of ${attempts - 1}).`);
      await new Promise((resolve) => { setTimeout(resolve, pauseMs); });
    }
  }
}
