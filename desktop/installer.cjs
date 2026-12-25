/**
 * First-run engine installer.
 * ---------------------------------------------------------------------------
 * The app ships small and fetches ~460 MB of required engines (plus an optional
 * 668 MB cuDNN) on first launch. That is the only way the installer stays a
 * reasonable download while the pipeline still needs 1.1 GB of native binaries.
 *
 * Rules this follows, because a half-installed engine tree is worse than none:
 *
 * - Every download is checksummed against the manifest before it is unpacked.
 *   An entry with no published checksum is REFUSED, not trusted.
 * - Downloads resume, because a 364 MB file on a hotel connection will fail.
 * - Nothing is moved into place until it has been verified, so a failed or
 *   cancelled install leaves the previous state untouched.
 */

const { createHash } = require('node:crypto');
const { createReadStream, createWriteStream, existsSync, statSync } = require('node:fs');
const { mkdir, rename, rm, readdir, stat, cp } = require('node:fs/promises');
const { join, dirname } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');

/** SHA-256 of a file on disk, streamed so a 700 MB wheel does not sit in memory. */
async function sha256(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex').toLowerCase();
}

/**
 * Download with resume.
 *
 * A partial file is continued with a Range request rather than restarted. The
 * server may ignore Range and answer 200, which means start over -- handled
 * rather than silently appending to a stale prefix and failing the checksum.
 */
async function download(url, destination, onProgress) {
  await mkdir(dirname(destination), { recursive: true });
  const partial = `${destination}.part`;
  let already = existsSync(partial) ? statSync(partial).size : 0;

  const headers = already > 0 ? { Range: `bytes=${already}-` } : {};
  const response = await fetch(url, { headers, redirect: 'follow' });
  if (!response.ok && response.status !== 206) {
    throw new Error(`download failed with HTTP ${response.status}`);
  }
  if (already > 0 && response.status === 200) {
    // Range was ignored: the body is the whole file, so the prefix is useless.
    await rm(partial, { force: true });
    already = 0;
  }

  const declared = Number(response.headers.get('content-length') || 0);
  const total = declared ? declared + already : 0;
  let received = already;

  const sink = createWriteStream(partial, { flags: already > 0 ? 'a' : 'w' });
  for await (const chunk of response.body) {
    received += chunk.length;
    if (!sink.write(chunk)) await new Promise((resolve) => sink.once('drain', resolve));
    onProgress?.(received, total);
  }
  await new Promise((resolve, reject) => sink.end((error) => (error ? reject(error) : resolve())));
  await rename(partial, destination);
  return destination;
}

/**
 * The system's own bsdtar, by absolute path; a Mac has one too.
 *
 * NOT a bare "tar.exe": anything else on PATH wins, and GNU tar -- which Git
 * for Windows installs -- reads "C:\\..." as host:path and fails with
 * "Cannot connect to C: resolve failed". Measured: the bare name resolved to
 * Git's GNU tar and could not unpack a single archive; the absolute System32
 * path worked first time.
 */
const SYSTEM_TAR = process.platform === 'win32' ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\tar.exe` : '/usr/bin/tar';

/**
 * Unpack an archive using Windows' own tools.
 *
 * bsdtar has shipped in Windows 10 since 1803 and reads both zip and 7z, so the
 * installer carries no extraction library of its own.
 */
function extract(archivePath, intoDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(SYSTEM_TAR, ['-xf', archivePath, '-C', intoDir], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0
      ? resolve()
      : reject(new Error(`extracting ${archivePath} failed (${code}): ${stderr.slice(-400)}`))));
  });
}

/**
 * Move one path to another, surviving Windows.
 *
 * Renaming a DIRECTORY on Windows fails with EPERM whenever anything holds a
 * handle on it -- Defender scanning what was just unpacked, the search
 * indexer, Explorer -- and that is routine immediately after extracting an
 * archive. It is usually transient, so retry with a short backoff;
 * electron-builder hits the same fault on this very machine and logs
 * "directory rename failed, retrying" before succeeding.
 *
 * If it never clears, copy and delete instead. Slower, but a first-run
 * install that takes a few seconds longer beats one that fails outright.
 */
async function move(from, to) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY' && error.code !== 'EACCES') throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
  await cp(from, to, { recursive: true, force: true });
  await rm(from, { recursive: true, force: true });
}

/** Archives wrap their payload in one top folder; lift it out. */
async function stripRoot(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const folders = entries.filter((entry) => entry.isDirectory());
  if (entries.length !== 1 || folders.length !== 1) return;
  const inner = join(dir, folders[0].name);
  for (const entry of await readdir(inner)) {
    await move(join(inner, entry), join(dir, entry));
  }
  await rm(inner, { recursive: true, force: true });
}

/**
 * Install every engine the manifest lists that is not already present.
 *
 * `report` receives { id, name, phase, received, total, message } so the setup
 * screen can show which engine, and how far through, rather than a spinner.
 */
async function installEngines({ manifest, enginesRoot, cacheDir, report = () => {}, includeOptional = true }) {
  const results = [];
  const engines = manifest.engines.filter((engine) => includeOptional || !engine.optional);

  for (const engine of engines) {
    const target = join(enginesRoot, engine.into);
    const verified = () => engine.verify.every((relative) => existsSync(join(target, ...relative.split('/'))));

    if (verified()) {
      report({ id: engine.id, name: engine.name, phase: 'present' });
      results.push({ id: engine.id, status: 'present' });
      continue;
    }

    if (!engine.sha256) {
      // Refusing is the point. Unpacking an unverified 364 MB binary that the
      // app then runs as a child process is not a risk worth taking to save a
      // release-time chore.
      const message = `${engine.name} has no published checksum in the manifest; refusing to install it.`;
      report({ id: engine.id, name: engine.name, phase: 'blocked', message });
      results.push({ id: engine.id, status: 'blocked', message });
      if (engine.optional) continue;
      throw new Error(message);
    }

    try {
      await mkdir(cacheDir, { recursive: true });
      const archive = join(cacheDir, `${engine.id}${engine.archive === '7z' ? '.7z' : '.zip'}`);

      // A previous attempt may have downloaded this already and then failed
      // while unpacking. Re-fetching 363 MB to redo an extract is a miserable
      // thing to do to someone on a metered connection, so trust the cached
      // archive -- but only if it still hashes to the manifest value.
      let digest = null;
      if (existsSync(archive)) {
        report({ id: engine.id, name: engine.name, phase: 'verify' });
        const cached = await sha256(archive);
        if (cached === engine.sha256.toLowerCase()) {
          digest = cached;
        } else {
          await rm(archive, { force: true });
        }
      }

      if (!digest) {
        report({ id: engine.id, name: engine.name, phase: 'download', received: 0, total: engine.approxBytes });
        await download(engine.url, archive, (received, total) => {
          report({ id: engine.id, name: engine.name, phase: 'download', received, total: total || engine.approxBytes });
        });

        report({ id: engine.id, name: engine.name, phase: 'verify' });
        digest = await sha256(archive);
      }
      if (digest !== engine.sha256.toLowerCase()) {
        await rm(archive, { force: true });
        throw new Error(`checksum mismatch: expected ${engine.sha256.toLowerCase().slice(0, 16)}…, got ${digest.slice(0, 16)}…`);
      }

      // Unpack beside the target and only swap it in once it verifies, so a
      // failure never leaves a broken engine where a working one was.
      report({ id: engine.id, name: engine.name, phase: 'extract' });
      const staging = `${target}.staging`;
      await rm(staging, { recursive: true, force: true });
      await mkdir(staging, { recursive: true });
      await extract(archive, staging);
      if (engine.stripRoot) await stripRoot(staging);

      const missing = engine.verify.filter((relative) => !existsSync(join(staging, ...relative.split('/'))));
      if (missing.length) {
        await rm(staging, { recursive: true, force: true });
        throw new Error(`archive did not contain ${missing.join(', ')}`);
      }

      await rm(target, { recursive: true, force: true });
      await move(staging, target);
      await rm(archive, { force: true });

      report({ id: engine.id, name: engine.name, phase: 'done' });
      results.push({ id: engine.id, status: 'installed' });
    } catch (error) {
      const message = error.message || String(error);
      report({ id: engine.id, name: engine.name, phase: 'failed', message });
      results.push({ id: engine.id, status: 'failed', message });
      // An optional engine failing costs quality, not function: carry on and
      // let the preflight explain the consequence.
      if (!engine.optional) throw error;
    }
  }

  return results;
}

module.exports = { installEngines, download, sha256, extract, stripRoot, move };
