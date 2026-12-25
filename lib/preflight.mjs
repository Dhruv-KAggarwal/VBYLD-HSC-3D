/**
 * Can this machine actually finish a reconstruction?
 * ---------------------------------------------------------------------------
 * Every engine check used to be a separate boolean in /api/health, and the UI
 * turned them into a green dot. That is fine on the development machine, where
 * everything is present, and useless on a stranger's: the run started anyway
 * and failed forty minutes in, inside COLMAP, with a CUDA error.
 *
 * This answers the question up front and names the specific thing that is
 * missing, so the app can refuse the run instead of wasting hours of someone's
 * evening. It deliberately distinguishes:
 *
 *   blockers  - the run cannot succeed. Refuse it.
 *   warnings  - the run will succeed but worse, or slower. Say so, allow it.
 *
 * The thresholds are measured, not guessed: the reference 8 GB/16 GB machine
 * peaked at 4.1 GB resident during texturing and was already paging, and a
 * single balanced run leaves ~20 GB in runtime/.
 */

import { existsSync, statfs } from 'node:fs';

/** Below this much VRAM, OpenMVS depth-map estimation will not fit. */
const MIN_VRAM_GB = 6;
/** Below this much RAM the texture stage pages hard; 16 GB is the reference. */
const MIN_RAM_GB = 15;
const WARN_RAM_GB = 24;
/** A balanced run leaves roughly 20 GB in runtime/ and never auto-deletes it. */
const MIN_FREE_DISK_GB = 30;

/** Free space on the volume holding `path`, in GB. null when it cannot be read. */
export function freeDiskGb(path) {
  return new Promise((resolve) => {
    try {
      statfs(path, (error, stats) => {
        if (error || !stats) return resolve(null);
        resolve((stats.bfree * stats.bsize) / 1073741824);
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * Judge a machine against what the pipeline needs.
 *
 * `engines` is the already-probed availability map, because probing shells out
 * and /api/health is polled.
 */
export async function preflight({ telemetry, hardware, engines = {}, runtimeRoot, sampleAvailable = false, platform = process.platform }) {
  const mac = platform === 'darwin';
  const blockers = [];
  const warnings = [];

  const engineChecks = [
    ['ffmpeg', 'FFmpeg', 'Frame extraction cannot run.'],
    ['colmap', 'COLMAP', 'Camera solving cannot run.'],
    ['openmvs', 'OpenMVS', 'The textured mesh cannot be built.'],
  ];
  for (const [key, name, consequence] of engineChecks) {
    if (!engines[key]) {
      blockers.push({
        code: `engine-${key}`,
        requirement: `${name} is not installed`,
        detail: `${consequence} Run the engine setup to download it.`,
      });
    }
  }

  const gpu = Boolean(telemetry?.gpu?.available);
  const vramGb = (telemetry?.gpu?.memoryTotalMb || 0) / 1024;
  if (mac) {
    warnings.push({
      code: 'mac-cpu',
      requirement: 'Building runs on the processor',
      detail: 'The 3D engines have no Apple graphics support, so a model takes much longer than on a PC with '
        + 'an NVIDIA card. Start with a short clip on the fastest setting, or connect a PC with one '
        + 'under Rented GPU.',
    });
  } else if (!gpu) {
    blockers.push({
      code: 'gpu-missing',
      requirement: 'No NVIDIA GPU detected',
      detail: 'COLMAP feature matching and OpenMVS depth maps are CUDA. A run on '
        + 'the CPU path would take many hours and is not supported.',
    });
  } else if (vramGb > 0 && vramGb < MIN_VRAM_GB) {
    blockers.push({
      code: 'gpu-vram',
      requirement: `${vramGb.toFixed(1)} GB of video memory, ${MIN_VRAM_GB} GB needed`,
      detail: 'Depth-map estimation will not fit in this much VRAM.',
    });
  }

  const ramGb = hardware?.ramGb ?? (telemetry?.memory?.totalMb || 0) / 1024;
  if (ramGb && ramGb < MIN_RAM_GB) {
    blockers.push({
      code: 'ram',
      requirement: `${ramGb.toFixed(1)} GB of system memory, ${MIN_RAM_GB} GB needed`,
      detail: 'The texture stage alone peaks above 4 GB and will page to disk.',
    });
  } else if (ramGb && ramGb < WARN_RAM_GB) {
    warnings.push({
      code: 'ram-tight',
      requirement: `${ramGb.toFixed(1)} GB of system memory`,
      detail: 'Enough to finish, but the texture stage will page. Expect the '
        + 'detailed profile to be slow; balanced is the safe choice.',
    });
  }

  const freeGb = runtimeRoot ? await freeDiskGb(runtimeRoot) : null;
  if (freeGb !== null && freeGb < MIN_FREE_DISK_GB) {
    blockers.push({
      code: 'disk',
      requirement: `${freeGb.toFixed(1)} GB free, ${MIN_FREE_DISK_GB} GB needed`,
      detail: 'A single run writes roughly 20 GB of intermediate data, which is '
        + 'kept until you delete it.',
    });
  }

  if (!mac && !engines.cudnn) {
    warnings.push({
      code: 'cudnn',
      requirement: 'cuDNN 9 is not installed',
      detail: 'Falling back to SIFT features. The learned ALIKED + LightGlue path '
        + 'is markedly more robust on repetitive facades and flat roofs.',
    });
  }

  return {
    canReconstruct: blockers.length === 0,
    // With no way to reconstruct, the app still opens on the bundled sample so
    // the viewer and the outputs can be judged before anyone pays for it.
    demoMode: blockers.length > 0 && sampleAvailable,
    blockers,
    warnings,
    measured: {
      gpu,
      gpuName: telemetry?.gpu?.name || null,
      vramGb: vramGb ? Math.round(vramGb * 10) / 10 : 0,
      ramGb: ramGb ? Math.round(ramGb * 10) / 10 : 0,
      freeDiskGb: freeGb === null ? null : Math.round(freeGb * 10) / 10,
      logicalThreads: hardware?.logicalThreads ?? null,
    },
    requires: {
      vramGb: mac ? 0 : MIN_VRAM_GB,
      ramGb: MIN_RAM_GB,
      freeDiskGb: MIN_FREE_DISK_GB,
    },
  };
}

/** True when a bundled or previously produced sample model exists to show. */
export const sampleModelExists = (...paths) => paths.some((path) => path && existsSync(path));
