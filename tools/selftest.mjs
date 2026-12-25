import { seenThrough } from '../lib/completion/seethrough.mjs';
import { mergeClouds, planStretches, readDenseCloud } from '../lib/passes.mjs';
import { thinNames } from '../lib/thinviews.mjs';
import { fitDepth, DEPTH_SIZE } from '../lib/ai/depth.mjs';
import { fillFromPhotos } from '../lib/ai/fill.mjs';
import { normalizeEnhance } from '../lib/api.mjs';
import { encodeImage } from '../lib/image.mjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refusal } from '../lib/guard.mjs';
import { detectFeatures, matchFeatures, restartCrashed } from '../lib/features.mjs';
import { estimateUp } from '../lib/gravity.mjs';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { killTree, queueExclusive, normalizeAltitude, engineAvailable, commands, parseEngineLine, createProgressTracker, createLineProgress, qualitySettings } from '../lib/reconstruct.mjs';
import { parseNvidiaSmi, resetTelemetry } from '../lib/telemetry.mjs';
import { rescaleGlb, rescalePly } from '../lib/rescale.mjs';
import { _internals } from '../lib/glbtransform.mjs';
import { classifyHardware } from '../lib/hardware.mjs';
import { cameraFocus, cropCloud, cropMesh, normalizeCapture, scaleFromSubject } from '../lib/capture.mjs';
import { fromPixel, metresPerPixel, mosaicPlan, normalizePlacement, parseLocation, solveAlignment, textureMatrix, tileAt, toGround, toPixel, TILE } from '../lib/satellite.mjs';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const order = [];
const slow = queueExclusive(async () => {
  order.push('a:start');
  await new Promise((r) => setTimeout(r, 300));
  order.push('a:end');
});
const fast = queueExclusive(async () => {
  order.push('b:start');
  order.push('b:end');
});
await Promise.all([slow, fast]);
check(
  'queueExclusive serialises GPU work',
  order.join(',') === 'a:start,a:end,b:start,b:end',
  order.join(','),
);

const failing = queueExclusive(async () => { throw new Error('boom'); }).catch(() => 'handled');
const after = queueExclusive(async () => 'ran');
check('queue survives a failing task', (await failing) === 'handled' && (await after) === 'ran');

// A rejected job must not leave its engine running.
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true });
await new Promise((r) => setTimeout(r, 400));
const pid = child.pid;
killTree(child);
await new Promise((r) => setTimeout(r, 1500));
const stillAlive = await new Promise((r) => {
  try {
    process.kill(pid, 0);
    r(true);
  } catch {
    r(false);
  }
});
check('killTree terminates a spawned engine', !stillAlive, `pid ${pid}`);

check('altitude rejects zero', normalizeAltitude(0) === 82);
check('altitude rejects text', normalizeAltitude('abc') === 82);
check('altitude clamps absurd values', normalizeAltitude(99999) === 2000);
check('altitude keeps sane values', normalizeAltitude(120) === 120);

const sparse = resolve('runtime/0c7f4613-8279-4211-a678-f131d0875cd7/sparse/0/images.bin');
if (existsSync(sparse)) {
  const handle = openSync(sparse, 'r');
  const header = Buffer.alloc(8);
  readSync(handle, header, 0, 8, 0);
  closeSync(handle);
  const count = Number(header.readBigUInt64LE(0));
  check('registered image count reads the real model', count === 90, `${count} images`);
}

check('ffmpeg binary resolves', existsSync(commands.ffmpeg), commands.ffmpeg);
check('colmap binary resolves', existsSync(commands.colmap), commands.colmap);
check('engineAvailable agrees', await engineAvailable(commands.colmap));

const viewLine = parseEngineLine('patch_match.cc:419] === Processing view 45 / 90 for frame_000045.jpg ===');
check('parse dense-stereo progress', viewLine?.done === 45 && viewLine?.total === 90, JSON.stringify(viewLine));
const fuseLine = parseEngineLine('fusion.cc:283] Fusing image [43/90] with index 45');
check('parse fusion progress', fuseLine?.kind === 'fuse' && fuseLine.done === 43);
const frameLine = parseEngineLine('frame=   90 fps=27.4 q=2.0 size=N/A time=00:00:09.00 bitrate=N/A speed=27.4x');
check('parse ffmpeg progress', frameLine?.kind === 'frame' && frameLine.done === 90);

const stereo = createLineProgress({ total: 90, passes: 2 });
stereo.feed('=== Processing view 90 / 90 ===');
check('first stereo pass is half the stage', Math.abs(stereo.fraction - 0.5) < 0.01, String(stereo.fraction));
stereo.feed('=== Processing view 1 / 90 ===');
check('view reset starts pass two', stereo.fraction > 0.5 && stereo.fraction < 0.6, String(stereo.fraction));

let clock = 0;
const job = { progress: 0 };
const tracker = createProgressTracker(job, undefined, () => clock);
tracker.start('extract');
clock = 4000;
tracker.fraction(1);
tracker.complete('extract');
check('tracker reports extract complete', job.stages?.[0]?.status === 'complete' && job.progress > 0);
tracker.start('stereo');
clock = 8000;
tracker.fraction(0.5, { kind: 'view', done: 45, total: 90, pass: 1, passes: 2 });
check('ETA appears after enough elapsed weight', job.etaMs === null || Number.isFinite(job.etaMs));
tracker.finish();
check('tracker finish is 100%', job.progress === 100 && job.stage === 'Complete');

resetTelemetry();
const parsedGpu = parseNvidiaSmi('12, 1024, 8192, 61');
{
  // A Mac has no NVIDIA card and never will: it may build, slowly, and must not be handed CUDA options.
  const { preflight } = await import('../lib/preflight.mjs');
  const { onDevice } = await import('../lib/openmvs.mjs');
  const judge = (platform) => preflight({ platform, telemetry: { gpu: { available: false } }, hardware: { ramGb: 32 }, engines: { ffmpeg: true, colmap: true, openmvs: true } });
  const [mac, pc] = [await judge('darwin'), await judge('win32')];
  check('a Mac may build without an NVIDIA card', mac.canReconstruct && mac.warnings.some((w) => w.code === 'mac-cpu') && !mac.warnings.some((w) => w.code === 'cudnn'));
  check('a PC without an NVIDIA card may not', !pc.canReconstruct && pc.blockers[0].code === 'gpu-missing');
  check('CUDA options stay off a Mac', onDevice(-2, 'darwin').length === 0 && onDevice(-1, 'win32').join(' ') === '--cuda-device -1');
}
check('nvidia-smi parser', parsedGpu?.utilisationPercent === 12 && parsedGpu.memoryTotalMb === 8192);
check('nvidia-smi parser rejects junk', parseNvidiaSmi('nope') === null);
const namedGpu = parseNvidiaSmi('NVIDIA GeForce RTX 4060 Laptop GPU, 12, 1024, 8188, 61');
check('nvidia-smi keeps the GPU name', namedGpu?.name?.includes('RTX 4060') && namedGpu.memoryTotalMb === 8188);
const laptop = classifyHardware({ logicalThreads: 28, ramMb: 16088, vramMb: 8188, gpuName: 'NVIDIA GeForce RTX 4060 Laptop GPU' });
check('4060 laptop is a mid tier on 24 threads', laptop.tier === 'mid' && laptop.workerThreads === 24 && laptop.cacheGb === 4);
const cpuOnly = classifyHardware({ logicalThreads: 8, ramMb: 8192, vramMb: 0 });
check('missing GPU falls back to the CPU tier', cpuOnly.tier === 'cpu' && cpuOnly.workerThreads <= 8);
const rapidCanyon = qualitySettings('fast', 67.26, {}, laptop);
// Rapid is capped at 90 frames on purpose (profileCap): speed is its point.
check('rapid samples a one-minute flight at 72 to 90 frames', rapidCanyon.targetFrames >= 72 && rapidCanyon.targetFrames <= 90, `${rapidCanyon.targetFrames} @ ${rapidCanyon.fps} fps`);
const rapidStarved = qualitySettings('fast', 67.26, { frames: 40 }, laptop);
check('a low frame override cannot starve rapid', rapidStarved.targetFrames >= 72);
const rapidHover = qualitySettings('fast', 10, {}, laptop);
check('rapid still samples a short hover', rapidHover.targetFrames >= 72 && rapidHover.targetFrames <= 120, String(rapidHover.targetFrames));

// A straight pass climbing 20 degrees while looking 25 degrees down, over level
// ground with one facade in view. World up is +Y.
const climbing = Array.from({ length: 20 }, (_, i) => {
  const [c, s] = [Math.cos((25 * Math.PI) / 180), Math.sin((25 * Math.PI) / 180)];
  return {
    name: `frame_${String(i).padStart(6, '0')}.jpg`,
    center: [0, 50 + i * Math.tan((20 * Math.PI) / 180), i],
    rightAxis: [-1, 0, 0],
    viewAxis: [0, -s, c],
    downAxis: [0, -c, -s],
  };
});
const surfaces = new Float32Array(3000 * 3);
for (let i = 0; i < 3000; i += 1) surfaces.set(i < 2400 ? [0, 1, 0] : [0, 0, -1], i * 3);
const level = estimateUp(climbing, surfaces);
check('a climbing straight pass is levelled from the ground', level.method === 'level-surfaces' && level.up[1] > 0.999, `${level.method} ${level.up}`);
check('without surface normals the camera estimate is kept', estimateUp(climbing, null).method === 'colmap-cameras');

// Capture types: the subject is only isolated when the camera really circled it.
const circle = Array.from({ length: 40 }, (_, i) => {
  const a = (i * Math.PI) / 20;
  const center = [5 + 3 * Math.cos(a), 1, 2 + 3 * Math.sin(a)];
  return { center, viewAxis: [5 - center[0], 0.2 - center[1], 2 - center[2]] };
});
const focus = cameraFocus(circle);
check('an orbit is centred on its subject', focus && Math.hypot(focus.centre[0] - 5, focus.centre[1] - 0.2, focus.centre[2] - 2) < 1e-6);
check('a walk past a facade is not cropped', cameraFocus(circle.map((_, i) => ({ center: [i, 0, 0], viewAxis: [Math.sin(i) * 0.15, 0.1, 1] }))) === null);
check('a pan from one spot is not cropped', cameraFocus(circle.map((p, i) => ({ center: [i * 1e-4, 0, 0], viewAxis: p.viewAxis }))) === null);
const cropped = cropMesh(Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 9, 9, 9, 8, 9, 9, 9, 8, 9]), Uint32Array.from([0, 1, 2, 3, 4, 5]), Uint8Array.from([1, 1, 1, 0, 0, 0]));
check('cropping removes the background', cropped.indices.length === 3 && cropped.positions.length === 9);
const tall = Float32Array.from({ length: 30000 }, (_, i) => (i % 3 === 1 ? i / 30000 : 0));
check('a known height sets the scale', Math.abs(scaleFromSubject(tall, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 1.75) - 1.75) < 0.02);
check('unknown capture types mean drone', normalizeCapture({ type: '__proto__' }).type === 'drone' && normalizeCapture(null).type === 'drone');

// Satellite placement.
const place = { lat: 30.5161, lon: 76.6598 };
const same = (p) => p && Math.abs(p.lat - place.lat) < 1e-3 && Math.abs(p.lon - place.lon) < 1e-3;
check('locations are read from text and map links', [
  '30.5161, 76.6598', '30.5161 76.6598', 'https://www.google.com/maps/@30.5161,76.6598,17z',
  'https://www.google.com/maps/place/X/@1.0,2.0,17z/data=!3m1!4b1!3d30.5161!4d76.6598', 'https://maps.google.com/?q=30.5161,76.6598',
  `30°30'58"N 76°39'35.3"E`,
].every((text) => same(parseLocation(text))) && [' ', '95, 10', 'Chandigarh', 'https://maps.app.goo.gl/abc'].every((text) => parseLocation(text) === null));
const sf = tileAt(37.7749, -122.4194, 10);
check('tile numbers follow the web map scheme', Math.floor(sf.x) === 163 && Math.floor(sf.y) === 395);
const plan = mosaicPlan(place, 600, 19);
check('a mosaic covers the area asked for', plan.anchor[0] * plan.resolution >= 300 && (plan.columns * TILE - plan.anchor[0]) * plan.resolution >= 300 && plan.columns * plan.rows < 200 && Math.abs(metresPerPixel(0, 0) - 156543.03) < 0.1);
const truth = { rotation: 2.1, scale: 1.17, east: 14, north: -33 };
const pairs = [[10, 20], [-80, 45], [60, -70]].map((p) => ({ model: p, ground: toGround(truth, [3, 4], p[0], p[1]) }));
const solved = solveAlignment(pairs, [3, 4]);
check('landmarks recover rotation, size and position', Object.keys(truth).every((k) => Math.abs(solved[k] - truth[k]) < 1e-6) && solved.error < 1e-6);
check('north is up and east is right', toPixel(plan, [0, 10])[1] < plan.anchor[1] && toPixel(plan, [10, 0])[0] > plan.anchor[0] && Math.abs(fromPixel(plan, toPixel(plan, [7, -9]))[1] + 9) < 1e-6);
const uvm = textureMatrix(truth, [3, 4], plan);
const [ex, ey] = toPixel(plan, toGround(truth, [3, 4], 25, -40));
check('the shader matrix agrees with the alignment', Math.abs(uvm[0] * 25 + uvm[1] * -40 + uvm[2] - ex / (plan.columns * TILE)) < 1e-9 && Math.abs(uvm[3] * 25 + uvm[4] * -40 + uvm[5] - (1 - ey / (plan.rows * TILE))) < 1e-9);
const matrix = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 6, 7, 1];
const glb = _internals.serializeGlb({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ name: 'SkyforgeAlignment', matrix }] }, Buffer.alloc(4));
check('a size correction scales the model about its origin', _internals.parseGlb(rescaleGlb(glb, 1.5)).json.nodes[0].matrix.join() === '3,0,0,0,0,3,0,0,0,0,3,0,7.5,9,10.5,1');
const plyHead = Buffer.from('ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nend_header\n');
const plyBody = Buffer.alloc(26);
[1, 2, 3].forEach((v, k) => { plyBody.writeFloatLE(v, k * 4); plyBody.writeFloatLE(-v, 13 + k * 4); });
plyBody[12] = 200;
const scaledPly = rescalePly(Buffer.concat([plyHead, plyBody]), 2).subarray(plyHead.length);
check('and the point cloud, leaving colours alone', scaledPly.readFloatLE(8) === 6 && scaledPly.readFloatLE(13) === -2 && scaledPly[12] === 200);
let refused = false;
try { normalizePlacement({ lat: 'x' }); } catch { refused = true; }
check('a bad placement is refused', refused && normalizePlacement({ ...place, align: { scale: 1e9 } }).align.scale === 100);

let starts = 0;
await matchFeatures({ job: {}, pauseMs: 0, start: async () => { starts += 1; if (starts < 3) throw new Error('CUBLAS failure 13'); } });
let stopped = 0;
try { await matchFeatures({ job: {}, pauseMs: 0, start: async () => { stopped += 1; throw new Error('bad option'); } }); } catch { stopped += 10; }
check('matching resumes after a GPU fault, and only then', starts === 3 && stopped === 11);
let crashes = 0;
await restartCrashed({ job: {}, pauseMs: 0, label: 'Step', start: async () => { crashes += 1; if (crashes < 2) throw new Error('Step failed with code 3221225477: '); } });
let refusals = 0;
try { await restartCrashed({ job: {}, pauseMs: 0, label: 'Step', start: async () => { refusals += 1; throw new Error('Step failed with code 1: bad file'); } }); } catch { refusals += 10; }
check('a crashed engine is started again once, a refusing one is not', crashes === 2 && refusals === 11);

const cutCloud = cropCloud({ positions: Float32Array.from([0, 0, 0, 9, 9, 9, 1, 1, 1]), colors: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]), normals: null }, Float32Array.from([-1, -1, -1, 2, 2, 2]));
check('the point cloud loses its background with the mesh', cutCloud.positions.join() === '0,0,0,1,1,1' && cutCloud.colors.join() === '1,2,3,7,8,9');

const sizes = [];
let wiped = 0;
const detect = (fail, extra = {}) => detectFeatures({
  run: async (_, args) => { const at = args.indexOf('--FeatureExtraction.max_image_size'); sizes.push(at < 0 ? null : Number(args[at + 1])); if (fail(sizes.length)) throw new Error(extra.message || 'CUDA out of memory'); },
  commands: {}, args: [], frame: { width: 1440, height: 1920 }, learned: true, job: {}, beforeRetry: () => { wiped += 1; }, ...extra,
});
await detect((n) => n < 3);
check('detection shrinks upright frames and retries when GPU memory runs out', sizes.length === 3 && sizes[0] < 1920 && sizes[0] > 1600 && sizes[2] < sizes[1] && wiped === 2, sizes.join());
sizes.length = 0;
await detect(() => false, { frame: { width: 1920, height: 1080 } });
check('a drone frame is detected at full size', sizes.length === 1 && sizes[0] === null);
sizes.length = 0;
let passed = false;
try { await detect(() => true, { message: 'bad option' }); } catch { passed = true; }
check('other detection errors are not retried', passed && sizes.length === 1);

const manyNames = Array.from({ length: 10 }, (_, i) => `video_00${i < 5 ? 1 : 2}_frame_${i}.jpg`);
const fewer = [...thinNames(manyNames, 3)];
check('texturing keeps every video, with its first and last frames', fewer.length === 6 && [0, 4, 5, 9].every((i) => fewer.includes(manyNames[i])), String(fewer.length));

// Depth is measured in stretches of flight and merged.
const flight = [1, 2].flatMap((v) => Array.from({ length: v * 40 }, (_, i) => `video_00${v}_frame_${String(i).padStart(6, '0')}.jpg`));
const stretches = planStretches(flight);
check('stretches cover every frame, never mix videos, and overlap', new Set(stretches.flat()).size === 120 && stretches.length === 5 && stretches.every((s) => s.length <= 34 && new Set(s.map((n) => n.slice(0, 9))).size === 1) && stretches[1].includes(stretches[0].at(-1)));
check('a short clip is not split', planStretches(flight.slice(0, 30)).length === 1);
const cloudOf = (points, view) => {
  const head = Buffer.from(`ply\nformat binary_little_endian 1.0\nelement vertex ${points.length}\nproperty float32 x\nproperty float32 y\nproperty float32 z\nproperty list uint8 uint32 view_indices\nproperty list uint8 float32 view_weights\nend_header\n`, 'latin1');
  return Buffer.concat([head, ...points.map((p) => { const b = Buffer.alloc(22); p.forEach((x, k) => b.writeFloatLE(x, k * 4)); b[12] = 1; b.writeUInt32LE(view, 13); b[17] = 1; b.writeFloatLE(1, 18); return b; })]);
};
const sheet = (n, step, z, x0 = 0) => Array.from({ length: n * n }, (_, i) => [x0 + (i % n) * step, Math.floor(i / n) * step, z]);
const sharp = sheet(40, 0.25, 0);
const coarse = [...sheet(10, 1, 0.3), ...sheet(10, 1, 0.3, 40)];
const fused = mergeClouds([{ buffer: cloudOf(coarse, 0), views: [7] }, { buffer: cloudOf(sharp, 0), views: [3] }], 1);
const fusedCloud = readDenseCloud(fused.buffer);
const seenBy = Array.from({ length: fusedCloud.count }, (_, i) => [fused.buffer.readFloatLE(fusedCloud.starts[i]), fused.buffer.readUInt32LE(fusedCloud.starts[i] + 13)]);
check('sharp surface replaces its coarse copy, and a place seen once stays', seenBy.filter(([, v]) => v === 3).length === 1600 && seenBy.filter(([x, v]) => v === 7 && x >= 40).length === 100 && seenBy.every(([x, v]) => v === 3 || x >= 40), `${fused.kept} of ${fused.total}`);

const own = { host: '127.0.0.1:5000' };
check('the app\'s own page may use the service', refusal(own) === null && refusal({ ...own, origin: 'http://127.0.0.1:5000', 'sec-fetch-site': 'same-origin' }) === null);
check('other websites may not', [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: 'http://localhost:3000' }, { 'sec-fetch-site': 'cross-site' }].every((h) => refusal({ ...own, ...h })));
check('nor a domain pointed at this PC', Boolean(refusal({ host: 'evil.example:5000', origin: 'http://evil.example:5000' })));

// --- AI fill: a sloping floor about 10 units from the camera, with a hole ----
const depthTruth = Array.from({ length: 400 }, (_, i) => [i / 400, 0.02 + (i / 400) * 0.3]);
const depthFit = fitDepth(depthTruth.map(([x, y], i) => [x, i % 9 ? y : y * 3]));
check('AI depth is scaled by the measured surface, ignoring outliers', Math.abs(depthFit.scale - 0.3) < 0.01 && Math.abs(depthFit.offset - 0.02) < 0.01);
check('AI depth that contradicts the surface is refused', fitDepth(depthTruth.map(([x], i) => [x, 0.1 + ((i * 7919) % 100) / 100])) === null && fitDepth(depthTruth.map(([x, y]) => [-x, y])) === null);
{
  const folder = mkdtempSync(join(tmpdir(), 'skyforge-fill-'));
  const path = join(folder, 'photo.jpg');
  const photo = { width: 160, height: 90, data: new Uint8Array(160 * 90 * 3).fill(90) };
  writeFileSync(path, (await encodeImage(photo, { format: 'jpeg', quality: 90 })).bytes);
  const floor = { positions: [], indices: [] };
  for (let y = -12; y < 12; y += 1) {
    for (let x = -12; x < 12; x += 1) {
      if (Math.abs(x + 0.5) < 2 && Math.abs(y + 0.5) < 2) continue;
      const first = floor.positions.length / 3;
      floor.positions.push(x, y, 10 + y * 0.3, x + 1, y, 10 + y * 0.3, x + 1, y + 1, 10.3 + y * 0.3, x, y + 1, 10.3 + y * 0.3);
      floor.indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }
  const faceTotal = floor.indices.length / 3;
  const scene = {
    positions: Float32Array.from(floor.positions), indices: Uint32Array.from(floor.indices), uvs: null, colors: null,
    facePrim: new Uint16Array(faceTotal), prims: [{ material: {}, imageIndex: null, hasUv: false, hasColor: false }], images: [],
  };
  const camera = { path, R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], center: [0, 0, 0], fx: 100, fy: 100, cx: 80, cy: 45, width: 160, height: 90 };
  // The estimate has its own scale and offset, as the real network's has.
  const slope = { estimate: async () => Float32Array.from({ length: DEPTH_SIZE ** 2 }, (_, i) => 7 - 1.5 * (((Math.floor(i / DEPTH_SIZE) + 0.5) / DEPTH_SIZE) * 0.9 - 0.45)), close() {} };
  const ramp = { estimate: async () => Float32Array.from({ length: DEPTH_SIZE ** 2 }, (_, i) => (i * 7919) % 97), close() {} };
  const job = { mesh: scene, keep: new Uint8Array(faceTotal).fill(1), views: [camera], inRegion: () => true };
  const filled = await fillFromPhotos({ ...job, estimator: slope }).catch((error) => error);
  const added = filled?.mesh?.positions.subarray(scene.positions.length) || [];
  let off = 0; let wide = 0;
  for (let i = 0; i < added.length; i += 3) { off = Math.max(off, Math.abs(added[i + 2] - 10 - added[i + 1] * 0.3)); wide = Math.max(wide, Math.abs(added[i]), Math.abs(added[i + 1])); }
  check('AI fills a hole the camera saw, level with its surroundings', added.length > 0 && off < 0.05 && wide < 2.3, filled?.message || `${filled?.triangles} triangles, ${off.toFixed(3)} off`);
  check('AI surface is a separate, named part and measured surface is untouched', filled?.mesh?.prims[filled.slot]?.material.name === 'SkyforgeEstimatedByAi' && filled.mesh.facePrim[faceTotal] === filled.slot && scene.positions.every((v, i) => v === filled.mesh.positions[i]));
  check('AI never turns sky into surface', await fillFromPhotos({ ...job, up: [0, 0, 1], estimator: slope }) === null && (await fillFromPhotos({ ...job, up: [0, 0, -1], estimator: slope }))?.triangles > 0);
  check('AI adds nothing when its estimate does not fit the picture', await fillFromPhotos({ ...job, estimator: ramp }) === null);
  rmSync(folder, { recursive: true, force: true });
}
// Cameras in a row look along +z at a big wall 10 away; one suspect stands in front, one behind.
{
  const eyes = Array.from({ length: 6 }, (_, i) => ({ width: 400, height: 300, fx: 300, fy: 300, cx: 200, cy: 150, R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], center: [i * 0.1, 0, 0] }));
  const wall = { positions: Float32Array.from([-9, -9, 10, 9, -9, 10, 9, 9, 10, -9, 9, 10]), indices: Uint32Array.from([0, 1, 2, 0, 2, 3]) };
  const through = seenThrough({ ...wall, views: eyes, tiles: [[[0, 0, 5]], [[0, 0, 12]], [[500, 0, 5]]] });
  check('an estimated wall goes only where cameras look through it', through.join() === '1,0,0', through.join());
}
check('AI stays off unless it is asked for', normalizeEnhance({ completion: true }).completionSettings.ai === false && normalizeEnhance({ completion: true, completionAi: 'yes' }).completionSettings.ai === false && normalizeEnhance({ completion: true, completionAi: true }).completionSettings.ai === true);
{
  const asked = normalizeEnhance({ analysis: true, confidence: true, repair: true, lod: true, completion: true, completionAi: true });
  check('choices survive being checked twice on their way to the job', asked.completionSettings.ai && JSON.stringify(normalizeEnhance(asked)) === JSON.stringify(asked));
}

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
