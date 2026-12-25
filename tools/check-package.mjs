/**
 * Checks the unpacked app in release/ before anyone downloads it: every module the
 * server imports must be inside, and the packaged server must start and answer.
 * Runs after `npm run dist`, because a file left out by electron-builder.yml
 * shows only in the packaged app, as a window that never opens.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fingerprint } from '../lib/integrity.mjs';
import { projectPath } from '../lib/paths.mjs';

const app = process.platform === 'darwin'
  ? projectPath('release', 'mac-arm64', 'Skyforge.app', 'Contents', 'Resources', 'app.asar.unpacked')
  : projectPath('release', 'win-unpacked', 'resources', 'app.asar.unpacked');
const missing = [];
const sources = [join(app, 'server.mjs'), ...(await readdir(join(app, 'lib'), { recursive: true })).filter((f) => f.endsWith('.mjs')).map((f) => join(app, 'lib', f))];
for (const file of sources) {
  const text = await readFile(file, 'utf8');
  for (const m of text.matchAll(/^\s*(?:import\s*|(?:import|export)\b[^;'"]*?\bfrom\s*)['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)) {
    const name = m[1] || m[2];
    if (name.startsWith('node:')) continue;
    let found = false;
    try {
      const path = name.startsWith('.') ? resolve(dirname(file), name) : createRequire(file).resolve(name);
      // Found inside the package, not in this checkout's own node_modules.
      found = existsSync(path) && !relative(app, path).startsWith('..');
    } catch { /* missing */ }
    if (!found) missing.push(`${relative(app, file)} needs ${name}`);
  }
}
for (const file of ['models/sam2.1-tiny-encoder.onnx', 'models/sam2.1-tiny-decoder.onnx', 'models/depth-anything-v2-small-fp16.onnx', 'output/latest/model.glb', 'dist/index.html', 'tools/python/complete_ai.py', 'tools/python/ai-requirements.txt']) {
  if (!existsSync(join(app, file))) missing.push(file);
}
// The desktop shell refuses to start when these differ.
const sealed = JSON.parse(await readFile(projectPath('desktop', 'integrity.json'), 'utf8'));
const packed = await fingerprint(app);
for (const file of Object.keys(sealed)) if (packed[file] !== sealed[file]) missing.push(`${file} differs from desktop/integrity.json`);
if (missing.length) { console.error(`The package is incomplete:\n  ${missing.join('\n  ')}`); process.exit(1); }

const runtime = await mkdtemp(join(tmpdir(), 'skyforge-check-'));
const port = 8900 + Math.floor(Math.random() * 90);
let said = '';
const server = spawn(process.execPath, ['server.mjs'], { cwd: app, windowsHide: true, env: { ...process.env, PORT: String(port), SKYFORGE_RUNTIME: runtime } });
for (const stream of [server.stdout, server.stderr]) stream.on('data', (chunk) => { said += chunk; });
let health = null;
for (let i = 0; i < 120 && !health && server.exitCode === null; i += 1) {
  await new Promise((done) => { setTimeout(done, 500); });
  health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json()).catch(() => null);
}
server.kill();
await new Promise((done) => { if (server.exitCode !== null || server.signalCode) done(); else server.once('exit', done); });
await rm(runtime, { recursive: true, force: true }).catch(() => {});
if (!health?.outline) { console.error(`The packaged server ${health ? 'cannot find the subject picker' : 'did not start'}.\n${said.slice(-1500)}`); process.exit(1); }
console.log(`Package checked: ${sources.length} modules, and its server answers.`);
