/**
 * Assemble a run-from-anywhere copy of the app with every engine inside it.
 *
 *   npm run portable          (after `npm run dist`)
 *
 * Skyforge.exe treats an `engines` folder beside itself as "engines included":
 * it skips the first-run download and keeps projects in the same folder. This
 * copies the engines of THIS checkout, so it is for local testing. Do not
 * publish it: the licences of the bundled engines and cuDNN need a check first.
 */

import { cp, link, mkdir, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { aiInstalled } from '../lib/ai/setup.mjs';
import { enginesRoot, projectPath } from '../lib/paths.mjs';

const from = projectPath('release', 'win-unpacked');
const into = projectPath('Skyforge-Test');
if (!existsSync(join(from, 'Skyforge.exe'))) {
  console.error('release/win-unpacked is missing. Run `npm run dist` first.');
  process.exit(2);
}

// Replace the app but keep `projects`: those are finished reconstructions.
await mkdir(into, { recursive: true });
for (const name of await readdir(into)) {
  if (name !== 'projects') await rm(join(into, name), { recursive: true, force: true });
}
await cp(from, into, { recursive: true });

const unwanted = (path) => /\.(log|lib|exp)$/i.test(path) || /(_test|ffplay)\.exe$/i.test(basename(path));
const copyEngine = (...parts) => cp(join(enginesRoot, ...parts), join(into, 'engines', ...parts), {
  recursive: true, filter: (source) => !unwanted(source),
});
await copyEngine('ffmpeg');
await copyEngine('colmap');
await copyEngine('openmvs');
if (existsSync(join(enginesRoot, 'openmvs-texture'))) await copyEngine('openmvs-texture');
for (const part of ['cudnn', 'cublas', 'cuda_nvrtc']) await copyEngine('cudnn', 'nvidia', part, 'bin');

// The models COLMAP would otherwise fetch on its first run.
const models = join(homedir(), '.cache', 'colmap');
if (existsSync(models)) {
  await cp(models, join(into, 'engines', 'models'), { recursive: true, filter: (source) => !/\.(tmp|part)$/i.test(source) });
} else {
  console.warn('No COLMAP model cache on this machine; the first run will download the models.');
}
// The AI add-on, when this checkout has it. Linked, not copied: it is 12 GB that
// nothing writes to, and both folders are on one disk.
async function linkTree(source, target) {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const [a, b] = [join(source, entry.name), join(target, entry.name)];
    if (entry.isDirectory()) await linkTree(a, b);
    else if (!entry.name.endsWith('.part')) await link(a, b).catch(() => cp(a, b));
  }
}
if (aiInstalled()) {
  await linkTree(join(enginesRoot, 'ai-runtime'), join(into, 'engines', 'ai-runtime'));
  await linkTree(join(enginesRoot, 'models', 'triposg'), join(into, 'engines', 'models', 'triposg'));
}
console.log(`Portable build ready: ${into}`);
