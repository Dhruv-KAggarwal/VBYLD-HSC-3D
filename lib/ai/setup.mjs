/**
 * Fetches what "estimate the sides I did not film" needs: a private Python with
 * exactly pinned packages, and the TripoSG model (MIT). About 12 GB on disk, so
 * it is fetched when someone first wants it and not shipped with the app.
 *
 * Every byte is checked against a known hash. A broken download goes on where it
 * stopped, and nothing counts as installed until it is complete.
 */

import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, rename, rm, statfs, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { enginePath, projectPath } from '../paths.mjs';

const PYTHON = { url: 'https://www.python.org/ftp/python/3.13.1/python-3.13.1-embed-amd64.zip', sha256: '7b7923ff0183a8b8fca90f6047184b419b108cb437f75fc1c002f9d2f8bcec16' };
const PIP = { url: 'https://files.pythonhosted.org/packages/07/25/ee8c38ae72d66b844ce8eb9711ba905dba21ca1a8a0c960057c41cd23337/pip-26.3-py3-none-any.whl', sha256: 'f3b60b20ffaadd4415ed7957212a38ac63fa4c5fa375bd0f4a797777940fad13' };
const MODEL = { repo: 'VAST-AI/TripoSG', revision: '2c1c516d22d58db486a058d98d31bb6177344e06' };
const WEIGHTS = ['image_encoder_dinov2/model.safetensors', 'transformer/diffusion_pytorch_model.safetensors', 'vae/diffusion_pytorch_model.safetensors'];
const NEEDED_BYTES = 20 * 1024 ** 3;

const home = () => enginePath('ai-runtime');
export const aiPython = () => join(home(), 'python.exe');
export const aiWeights = () => enginePath('models', 'triposg');
const requirements = () => projectPath('tools', 'python', 'ai-requirements.txt');
const lockHash = () => createHash('sha256').update(readFileSync(requirements())).digest('hex');
const stampPath = () => join(home(), 'installed.txt');

const runtimeReady = () => existsSync(aiPython()) && existsSync(stampPath()) && readFileSync(stampPath(), 'utf8') === lockHash();
const weightsReady = () => WEIGHTS.every((name) => existsSync(join(aiWeights(), name)));
export const aiInstalled = () => runtimeReady() && weightsReady();

async function sha256(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** Resumable, verified download. `progress` is told how many bytes came in. */
async function fetchFile({ url, sha256: wanted, size = null }, target, { signal, progress = () => {} }) {
  const part = `${target}.part`;
  await mkdir(dirname(target), { recursive: true });
  for (let attempt = 1; ; attempt += 1) {
    signal?.throwIfAborted();
    const have = existsSync(part) ? statSync(part).size : 0;
    if (size && have >= size) break;
    let counted = 0;
    try {
      const response = await fetch(url, { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
      const resumed = response.status === 206;
      if (resumed) { counted = have; progress(have); }
      const meter = new Transform({ transform(chunk, _e, done) { counted += chunk.length; progress(chunk.length); done(null, chunk); } });
      await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(part, { flags: resumed ? 'a' : 'w' }), { signal });
      break;
    } catch (error) {
      progress(-counted);
      if (signal?.aborted || attempt >= 20) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 3000); });
    }
  }
  if (wanted && await sha256(part) !== wanted) {
    await truncate(part, 0);
    throw new Error(`${target.split(/[/\\]/).pop()} arrived damaged. Start the download again.`);
  }
  await rename(part, target);
}

/** Run a program, handing its output lines on; rejects with its last words. */
function call(command, args, { signal, env, onLine = () => {} }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, signal, env: { ...process.env, PYTHONUTF8: '1', ...env } });
    let tail = '';
    const read = (chunk) => { tail = (tail + chunk).slice(-3000); String(chunk).split(/\r?\n/).forEach((line) => line && onLine(line)); };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(tail.trim().split('\n').slice(-4).join(' ') || `exit code ${code}`))));
  });
}

async function installRuntime({ signal, report }) {
  report({ step: 'Preparing Python', share: 0 });
  await rm(home(), { recursive: true, force: true }).catch(() => { throw new Error('An earlier installation is still holding its files. Restart the PC and try again.'); });
  await mkdir(home(), { recursive: true });
  const zip = join(home(), 'python.zip');
  const pip = join(home(), 'pip-26.3-py3-none-any.whl');
  await fetchFile(PYTHON, zip, { signal });
  await fetchFile(PIP, pip, { signal });
  // Windows' own tar, by path: Git's would be found first and cannot read zip.
  await promisify(execFile)(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\tar.exe`, ['-xf', zip, '-C', home()], { windowsHide: true });
  // With this file Python looks nowhere else, so no other installation on the
  // PC can change what runs here.
  await writeFile(join(home(), 'python313._pth'), 'python313.zip\n.\npackages\n');
  const total = readFileSync(requirements(), 'utf8').split('\n').filter((line) => line.includes('==')).length;
  // Unpacked on the same drive, so the finished packages are moved into place
  // and not copied a second time.
  const scratch = join(home(), 'tmp');
  await mkdir(scratch, { recursive: true });
  let seen = 0;
  await call(aiPython(), [join(pip, 'pip'), 'install', '--require-hashes', '--no-deps', '-r', requirements(), '--target', join(home(), 'packages'),
    '--no-compile', '--disable-pip-version-check', '--no-input', '--progress-bar', 'off'], {
    signal,
    env: { TEMP: scratch, TMP: scratch },
    onLine: (line) => {
      if (/^Collecting /.test(line)) { seen += 1; report({ step: `Downloading ${line.split(/[ =]/)[1]}`, share: (seen / total) * 0.8 }); }
      if (/^Installing collected/.test(line)) report({ step: 'Installing the packages', share: 0.85 });
    },
  });
  await rm(scratch, { recursive: true, force: true });
  await rm(zip, { force: true });
  await rm(pip, { force: true });
  await writeFile(stampPath(), lockHash());
}

async function installWeights({ signal, report }) {
  const listing = await fetch(`https://huggingface.co/api/models/${MODEL.repo}/tree/${MODEL.revision}?recursive=true`, { signal });
  if (!listing.ok) throw new Error(`Could not list the model files: ${listing.status}`);
  const files = (await listing.json()).filter((f) => f.type === 'file' && /\.(json|safetensors)$/.test(f.path) && !f.path.includes('..'));
  const total = files.reduce((sum, f) => sum + f.size, 0);
  let got = 0;
  const progress = (bytes) => {
    got += bytes;
    report({ step: `Downloading the model, ${(got / 1e9).toFixed(1)} of ${(total / 1e9).toFixed(1)} GB`, share: got / total });
  };
  for (const file of files) {
    const target = join(aiWeights(), file.path);
    if (existsSync(target) && statSync(target).size === file.size) { progress(file.size); continue; }
    await fetchFile({ url: `https://huggingface.co/${MODEL.repo}/resolve/${MODEL.revision}/${file.path}`, sha256: file.lfs?.oid, size: file.size }, target, { signal, progress });
  }
}

/** @param {{signal?: AbortSignal, report?: (p: {step: string, share: number}) => void}} o share runs from 0 to 1 */
export async function installAi({ signal, report = () => {} } = {}) {
  if (process.platform !== 'win32') throw new Error('This add-on is only made for Windows.');
  await mkdir(enginePath(), { recursive: true });
  if (!aiInstalled()) {
    const disk = await statfs(enginePath());
    if (disk.bavail * disk.bsize < NEEDED_BYTES) throw new Error('This needs 20 GB of free disk space while it installs.');
  }
  if (!runtimeReady()) await installRuntime({ signal, report: (p) => report({ ...p, share: p.share * 0.35 }) });
  if (!weightsReady()) await installWeights({ signal, report: (p) => report({ ...p, share: 0.35 + p.share * 0.65 }) });
  report({ step: 'Ready', share: 1 });
}

/** The one installation this server may have running, and what it says. */
export function createAiInstaller() {
  let running = null;
  let state = { step: null, share: 0, error: null };
  return {
    view: () => ({ supported: process.platform === 'win32', installed: aiInstalled(), installing: Boolean(running), ...state }),
    start() {
      if (running) return;
      running = new AbortController();
      state = { step: 'Starting', share: 0, error: null };
      installAi({ signal: running.signal, report: (p) => { state = { ...p, error: null }; } })
        .catch((error) => { state = { step: null, share: 0, error: running?.signal.aborted ? null : error.message }; })
        .finally(() => { running = null; });
    },
    stop: () => running?.abort(),
  };
}
