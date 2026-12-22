/**
 * How long does COLMAP take on a handful of keyframes?
 *
 * The fast path needs poses it can trust, and DA3-BASE's drift by 12-27% of
 * track extent against a bundle-adjusted reference (tools/python/da3_compare.py)
 * rules out using its own. The hybrid answer is COLMAP for pose on a small set
 * of keyframes and a neural model for depth -- but that is only worth building
 * if the COLMAP front end on ~16 frames costs seconds, not minutes.
 *
 * Measured cost on 80 frames was features 39s + match 386s + mapper 180s. Pair
 * count drives match time and is superlinear, so a sixth of the frames should
 * cost far less than a sixth of the time. This measures it instead of assuming.
 *
 *   node tools/bench-keyframes.mjs --frames runtime/<job>/frames --count 16
 */

import { spawn } from 'node:child_process';
import { cp, mkdir, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { enginePath, projectPath } from '../lib/paths.mjs';
import { engineEnv, cudnnAvailable } from '../lib/reconstruct.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`)) ?? (() => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? `--${name}=${argv[i + 1]}` : null;
  })();
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};

const framesDir = arg('frames');
const count = Number(arg('count', '16'));
const keep = argv.includes('--keep');
if (!framesDir || !existsSync(framesDir)) {
  console.error('usage: node tools/bench-keyframes.mjs --frames <dir of jpgs> [--count 16] [--keep]');
  process.exit(2);
}

const colmap = enginePath('colmap', 'bin', 'colmap.exe');
if (!existsSync(colmap)) {
  console.error(`COLMAP not found at ${colmap}`);
  process.exit(2);
}

const work = projectPath('tmp', `keyframe-bench-${count}`);
const images = join(work, 'images');
const database = join(work, 'database.db');
const sparse = join(work, 'sparse');

await rm(work, { recursive: true, force: true });
await mkdir(images, { recursive: true });
await mkdir(sparse, { recursive: true });

// Spread the keyframes across the whole flight, which is what the fast path
// would do; consecutive frames would understate both cost and difficulty.
const all = (await readdir(framesDir)).filter((n) => n.toLowerCase().endsWith('.jpg')).sort();
const step = all.length / count;
const chosen = Array.from({ length: Math.min(count, all.length) }, (_, i) => all[Math.min(all.length - 1, Math.round(i * step))]);
for (const name of chosen) await cp(join(framesDir, name), join(images, name));
console.log(`keyframes: ${chosen.length} of ${all.length} (${chosen[0]} .. ${chosen[chosen.length - 1]})`);
console.log(`learned path (ALIKED + LightGlue): ${cudnnAvailable() ? 'yes' : 'no, SIFT'}`);
console.log();

const env = engineEnv();

function stage(label, args) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(colmap, args, { cwd: work, env, windowsHide: true });
    let tail = '';
    const collect = (chunk) => { tail = (tail + chunk.toString()).slice(-4000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('close', (code) => {
      const seconds = (Date.now() - started) / 1000;
      console.log(`${label.padEnd(10)} ${seconds.toFixed(1).padStart(7)}s   ${code === 0 ? 'ok' : `FAILED (${code})`}`);
      if (code !== 0) console.log(tail.split(/\r?\n/).filter(Boolean).slice(-6).map((l) => `             ${l}`).join('\n'));
      resolve({ label, seconds, ok: code === 0 });
    });
  });
}

const learned = cudnnAvailable();
const results = [];

results.push(await stage('features', [
  'feature_extractor',
  '--database_path', database,
  '--image_path', images,
  '--ImageReader.single_camera', '1',
  ...(learned
    ? ['--FeatureExtraction.type', 'ALIKED_N16ROT', '--AlikedExtraction.max_num_features', '4096']
    : ['--FeatureExtraction.type', 'SIFT', '--SiftExtraction.max_num_features', '8192']),
  '--FeatureExtraction.use_gpu', '1',
  '--FeatureExtraction.gpu_index', '0',
]));

const overlap = Number(arg('overlap', String(Math.max(8, count))));
results.push(await stage('match', [
  'sequential_matcher',
  '--database_path', database,
  ...(learned ? ['--FeatureMatching.type', 'ALIKED_LIGHTGLUE'] : ['--FeatureMatching.guided_matching', '1']),
  '--FeatureMatching.use_gpu', '1',
  '--FeatureMatching.gpu_index', '0',
  '--SequentialMatching.overlap', String(overlap),
  ...(argv.includes('--no-quadratic') ? [] : ['--SequentialMatching.quadratic_overlap', '1']),
  '--SequentialMatching.loop_detection', '0',
]));

// Incremental bundle adjustment on CPU Ceres dominated the first measurement
// (90s of 146s on sixteen images). global_mapper solves the whole graph at once
// and puts global positioning on the GPU, so it is the obvious thing to try.
const globalMapper = argv.includes('--global');
results.push(globalMapper
  ? await stage('mapper', [
    'global_mapper',
    '--database_path', database,
    '--image_path', images,
    '--output_path', sparse,
    '--GlobalMapper.gp_use_gpu', '1',
    '--GlobalMapper.gp_gpu_index', '0',
    '--GlobalMapper.ba_gpu_index', '0',
  ])
  : await stage('mapper', [
    'mapper',
    '--database_path', database,
    '--image_path', images,
    '--output_path', sparse,
    '--Mapper.init_min_tri_angle', '4',
    '--Mapper.abs_pose_min_num_inliers', '15',
    ...(argv.includes('--light-ba') ? [
      // Fewer refinements: the preview needs a pose set, not the last 0.1% of
      // reprojection error, and every refinement is a CPU Ceres solve.
      '--Mapper.ba_global_max_refinements', '1',
      '--Mapper.ba_local_max_refinements', '1',
      '--Mapper.ba_global_max_num_iterations', '20',
      '--Mapper.ba_local_max_num_iterations', '15',
    ] : []),
  ]));

const total = results.reduce((sum, r) => sum + r.seconds, 0);
console.log('-'.repeat(34));
console.log(`${'total'.padEnd(10)} ${total.toFixed(1).padStart(7)}s`);

// Did it actually solve the cameras, or just finish quickly?
let registered = 0;
try {
  const { readModelPoses } = await import('../lib/colmap.mjs');
  const models = (await readdir(sparse)).filter((n) => /^\d+$/.test(n));
  for (const model of models) {
    const poses = await readModelPoses(join(sparse, model));
    registered = Math.max(registered, poses.length);
  }
} catch (error) {
  console.log(`could not read the sparse model: ${error.message}`);
}
console.log(`registered ${registered} of ${chosen.length} keyframes`
  + (registered === chosen.length ? '' : '  <-- an incomplete solve is not a usable pose set'));
console.log();
console.log(total <= 20
  ? `VERDICT: pose in ${total.toFixed(1)}s leaves ${(20 - total).toFixed(1)}s of the 20s budget for depth, fusion and export.`
  : `VERDICT: ${total.toFixed(1)}s for pose alone. The 20s budget is not reachable this way; this is the honest number for a hybrid.`);

if (!keep) await rm(work, { recursive: true, force: true });
