/**
 * Builds a model on another PC and brings it home.
 *
 * The local job looks like any other: its stages are the other PC's stages with
 * the two transfers added at the ends, and it finishes with the same files on
 * disk, so nothing else in the app has to know where the work was done.
 */

import { createReadStream, createWriteStream, statSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readInputs } from '../multivideo/manifest.mjs';
import { ask, askJson, explain, parseAddress } from './link.mjs';

const SEND = 6; // share of the bar, in percent, for each transfer
const BRING = 6;
const GIVE_UP_MS = 15 * 60_000; // how long a broken line may stay broken
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const megabytes = (n) => `${(n / 1024 ** 2).toFixed(0)} MB`;
const cancelled = () => new Error('Cancelled by the operator.');

/** The path inside `work`, or an error: names come from another machine. */
export function inside(work, name) {
  const base = resolve(work);
  const target = resolve(base, name);
  if (!target.startsWith(base + sep) || !/^(products|manifests|sparse|dense\/sparse)\/|^sparse_points\.ply$/.test(name)) throw new Error(`The other PC sent an unexpected file name: ${name}`);
  return target;
}

export async function runRemote(job, link, { pollMs = 1500, giveUpMs = GIVE_UP_MS } = {}) {
  const started = Date.now();
  const stage = (key, label, detail) => ({ key, label, detail, status: 'pending', progress: 0, startedAt: null, endedAt: null, durationMs: null });
  const send = stage('send', 'Sending the video to the other PC', 'Encrypted, straight to the machine you chose');
  const bring = stage('bring', 'Bringing the model back', 'Copying the finished files to this PC');
  let theirs = [];
  let current = null;
  let remoteId = null;
  let uploadId = null;

  job.log = [];
  job.logSeq = 0;
  job.startedAt = new Date(started).toISOString();
  const note = (message, level = 'info') => {
    job.lastOutputAt = Date.now();
    job.log.push({ seq: ++job.logSeq, level, message, at: job.lastOutputAt });
    if (job.log.length > 1500) job.log.splice(0, job.log.length - 1500);
  };
  const paint = () => { job.stages = [send, ...theirs, bring]; job.elapsedMs = Date.now() - started; };
  const begin = (s) => { s.status = 'active'; s.startedAt = new Date().toISOString(); job.stage = s.label; job.stageKey = s.key; paint(); };
  const finish = (s) => { s.status = 'complete'; s.progress = 100; s.endedAt = new Date().toISOString(); s.durationMs = Date.parse(s.endedAt) - Date.parse(s.startedAt); paint(); };
  const track = (request) => { current = request; };

  const onCancel = () => {
    current?.destroy(cancelled());
    if (remoteId) askJson(link, `/api/reconstruct/${remoteId}/cancel`, { method: 'POST' }).catch(() => {});
  };
  job.cancelHooks?.add(onCancel);
  const stopIfCancelled = () => { if (job.cancelled) throw cancelled(); };

  /** Repeat something harmless to repeat until the line is back. */
  const patiently = async (work) => {
    const until = Date.now() + giveUpMs;
    for (let wait = 1000; ; wait = Math.min(15_000, wait * 2)) {
      stopIfCancelled();
      try { return await work(); } catch (error) {
        stopIfCancelled();
        // An answer, even an unhappy one, means the line works.
        if (error.status || Date.now() > until) throw error;
        note(`Connection problem: ${explain(error)} Trying again.`, 'warn');
        await sleep(wait);
      }
    }
  };

  try {
    paint();
    begin(send);
    const { host } = parseAddress(link.address);
    note(`Building on ${host}`);
    const inputs = job.mode === 'multi' ? (await readInputs(job.work)).videos.filter((v) => v.settings.enabled)
      : [{ id: 'video_001', originalName: job.fileName, file: job.input.slice(job.work.length + 1), settings: {} }];
    const total = inputs.reduce((sum, v) => sum + statSync(join(job.work, v.file)).size, 0);
    uploadId = (await patiently(() => askJson(link, '/api/uploads', { method: 'POST' }))).id;
    const settings = {};
    const names = new Map();
    let sent = 0;
    for (const video of inputs) {
      const path = join(job.work, video.file);
      const size = statSync(path).size;
      const entry = await patiently(async () => {
        let bytes = 0;
        const meter = new Transform({
          transform(chunk, _encoding, done) {
            bytes += chunk.length;
            job.lastOutputAt = Date.now();
            send.progress = ((sent + bytes) / total) * 100;
            job.progress = (send.progress / 100) * SEND;
            job.stageDetail = `${megabytes(sent + bytes)} of ${megabytes(total)}`;
            done(null, chunk);
          },
        });
        const source = createReadStream(path);
        source.on('error', (error) => meter.destroy(error));
        try {
          // The other PC inspects the clip after the last byte, so allow a pause.
          return await askJson(link, `/api/uploads/${uploadId}/videos`, {
            method: 'POST', stream: source.pipe(meter), timeout: 300_000, onRequest: track,
            headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'X-File-Name': encodeURIComponent(video.originalName || 'video.mp4') },
          });
        } catch (error) {
          if (error.status !== 409) throw error;
          // It had arrived; only the answer was lost.
          const { videos } = await askJson(link, `/api/uploads/${uploadId}`, { method: 'PATCH', body: {} });
          const there = videos.find((v) => v.bytes === size && !Object.hasOwn(settings, v.id));
          if (!there) throw error;
          return there;
        } finally { source.destroy(); }
      });
      sent += size;
      names.set(video.id, entry.id);
      settings[entry.id] = video.settings;
      note(`Sent ${video.originalName}, ${megabytes(size)}`, 'ok');
    }
    await patiently(() => askJson(link, `/api/uploads/${uploadId}`, { method: 'PATCH', body: { settings } }));
    stopIfCancelled();
    const pick = job.pick ? { ...job.pick, video: names.get(job.pick.video) || (job.pick.video ? null : inputs.length === 1 ? 'video_001' : null) } : null;
    // Not repeated on failure: a lost answer could otherwise start two builds.
    remoteId = (await askJson(link, '/api/reconstruct', { method: 'POST', body: { uploadId, options: { ...job.options, pick } } })).id;
    uploadId = null;
    if (!/^[0-9a-f-]{36}$/.test(remoteId)) throw new Error('The other PC gave an answer Skyforge does not understand. Install the same version on both.');
    if (job.cancelled) onCancel();
    finish(send);

    // ---- Their work, shown as ours -----------------------------------------
    let since = 0;
    let state;
    for (;;) {
      state = await patiently(() => askJson(link, `/api/reconstruct/${remoteId}`));
      const { lines = [] } = await askJson(link, `/api/reconstruct/${remoteId}/log?since=${since}`).catch(() => ({}));
      for (const line of lines) { since = line.seq; note(line.message, line.level); }
      theirs = state.stages || [];
      job.stage = state.stage;
      job.stageKey = state.stageKey;
      job.stageDetail = state.stageDetail;
      job.stageProgress = state.stageProgress;
      job.progress = SEND + (Number(state.progress) || 0) * ((100 - SEND - BRING) / 100);
      job.etaMs = state.etaMs;
      if (Number.isFinite(state.idleMs)) job.lastOutputAt = Date.now() - state.idleMs;
      paint();
      if (state.status !== 'processing') break;
      await sleep(pollMs);
    }
    stopIfCancelled();
    if (state.status !== 'complete') throw new Error(state.error || 'The build failed on the other PC.');

    // ---- Home ----------------------------------------------------------------
    begin(bring);
    job.etaMs = null;
    const { files } = await patiently(() => askJson(link, `/jobs/${remoteId}/files`, { timeout: 300_000 }));
    const weight = files.reduce((sum, f) => sum + f.bytes, 0) || 1;
    let have = 0;
    for (const file of files) {
      const target = inside(job.work, file.path);
      await mkdir(dirname(target), { recursive: true });
      await patiently(async () => {
        const response = await ask(link, `/jobs/${remoteId}/file?path=${encodeURIComponent(file.path)}`, { timeout: 120_000, onRequest: track });
        let bytes = 0;
        const meter = new Transform({
          transform(chunk, _encoding, done) {
            bytes += chunk.length;
            job.lastOutputAt = Date.now();
            bring.progress = ((have + bytes) / weight) * 100;
            job.progress = 100 - BRING + (bring.progress / 100) * BRING;
            job.stageDetail = `${megabytes(have + bytes)} of ${megabytes(weight)}`;
            done(null, chunk);
          },
        });
        await pipeline(response, meter, createWriteStream(`${target}.part`));
        if (bytes !== file.bytes) throw new Error(`${file.path} arrived incomplete.`);
        await rename(`${target}.part`, target);
      });
      have += file.bytes;
    }
    finish(bring);
    job.metrics = { ...state.metrics, builtOn: 'another PC' };
    job.warning = state.warning;
    job.modelReady = true;
    job.progress = 100;
    job.stage = 'Complete';
    // The rented disk is someone else's: leave nothing of the user's on it.
    await askJson(link, `/jobs/${remoteId}`, { method: 'DELETE', timeout: 120_000 })
      .then(() => note('Your video and model were deleted from the other PC', 'ok'))
      .catch((error) => { job.warning = [job.warning, `The copy on the other PC could not be deleted (${explain(error)}). Delete it there yourself.`].filter(Boolean).join(' '); });
    remoteId = null;
  } catch (error) {
    if (uploadId) askJson(link, `/api/uploads/${uploadId}`, { method: 'DELETE' }).catch(() => {});
    if (remoteId) cleanUp(link, remoteId, sleep).catch(() => {});
    for (const s of [send, bring]) if (s.status === 'active') s.status = 'error';
    paint();
    if (job.cancelled) throw cancelled();
    throw error.status ? error : new Error(explain(error));
  } finally {
    job.cancelHooks?.delete(onCancel);
  }
}

/** After a failure: once the other PC has let go of the job, remove it there. */
async function cleanUp(link, id, wait) {
  for (let i = 0; i < 20; i += 1) {
    await askJson(link, `/api/reconstruct/${id}/cancel`, { method: 'POST' }).catch(() => {});
    try { await askJson(link, `/jobs/${id}`, { method: 'DELETE' }); return; } catch (error) { if (error.status === 404) return; }
    await wait(3000);
  }
}
