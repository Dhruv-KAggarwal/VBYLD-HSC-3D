/**
 * Does the finished Mac app work on a Mac that is not a developer's? Copies it out
 * of the disk image, hides Homebrew from it, downloads the last engine with the
 * app's own installer, starts the app and asks its service what it can do.
 *
 *   node tools/mac/try-app.mjs <disk image> <folder>
 */
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const [image, out] = process.argv.slice(2).map((path) => resolve(path));
const sh = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const mount = join(out, 'image');
sh('hdiutil', 'attach', image, '-nobrowse', '-readonly', '-mountpoint', mount);
try { sh('ditto', join(mount, 'Skyforge.app'), join(out, 'Skyforge.app')); } finally { sh('hdiutil', 'detach', mount, '-force'); }
const app = join(out, 'Skyforge.app');
sh('codesign', '--verify', '--deep', '--strict', app);

const engines = join(app, 'Contents', 'Resources', 'engines');
const sandbox = '(version 1)(allow default)(deny file-read* (subpath "/opt/homebrew"))';
for (const [name, ...args] of [['ffmpeg/bin/ffmpeg', '-version'], ['ffmpeg/bin/ffprobe', '-version'], ['colmap/bin/colmap', 'help']]) {
  console.log(sh('sandbox-exec', '-p', sandbox, join(engines, name), ...args).split('\n')[0]);
}

const user = join(homedir(), 'Library', 'Application Support', 'Skyforge');
const require = createRequire(import.meta.url);
const { installEngines } = require('../../desktop/installer.cjs');
await installEngines({ manifest: require('../../desktop/engines.manifest.mac.json'), enginesRoot: join(user, 'engines'), cacheDir: join(user, 'cache'), report: ({ name, phase, message }) => { if (phase !== 'download') console.log(name, phase, message || ''); } });

const log = createWriteStream(join(out, 'app.log'));
const running = spawn(join(app, 'Contents', 'MacOS', 'Skyforge'), [], { stdio: ['ignore', 'pipe', 'pipe'] });
let said = '';
for (const stream of [running.stdout, running.stderr]) stream.on('data', (chunk) => { said += chunk; log.write(chunk); });
let health = null;
for (let i = 0; i < 120 && !health && running.exitCode === null; i += 1) {
  await wait(500);
  const port = said.match(/localhost:(\d+)/)?.[1];
  if (port) health = await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json()).catch(() => null);
}
await wait(6000);
try { sh('screencapture', '-x', join(out, 'app.png')); } catch { console.log('No screenshot: this Mac does not allow it.'); }
const children = () => sh('ps', '-axo', 'command=').split('\n').filter((line) => line.startsWith(join(app, 'Contents')));
running.kill('SIGTERM');
await wait(5000);
const left = children();
if (!health) throw new Error(`The app did not start.\n${said.slice(-3000)}`);
console.log(JSON.stringify({ mac: health.mac, ffmpeg: health.ffmpeg, colmap: health.colmap, openmvs: health.openmvs, outline: health.outline, aiFill: health.aiFill, latest: health.latest, hardware: health.hardwareLabel, blockers: health.readiness.blockers, warnings: health.readiness.warnings }, null, 1));
if (!(health.mac && health.ffmpeg && health.colmap && health.openmvs && health.outline && health.aiFill && health.latest)) throw new Error('Something is missing from the app.');
if (left.length) throw new Error(`Still running after quitting:\n${left.join('\n')}`);
// A small test machine is not the app's fault, but anything else would be.
const other = health.readiness.blockers.filter(({ code }) => !['ram', 'disk'].includes(code));
if (other.length) throw new Error(`The app refuses to build: ${other.map((b) => b.requirement).join('; ')}`);
