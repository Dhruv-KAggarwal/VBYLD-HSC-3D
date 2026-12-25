/**
 * Assemble the sample reconstruction that ships inside the installer.
 *
 * Copies a chosen run out of output/sample-source into desktop/sample, which
 * electron-builder maps to app/output/latest -- exactly where server.mjs looks
 * for the pseudo-job it serves under the id "sample". That makes the app open on
 * something real on a machine that cannot reconstruct, instead of an empty
 * console.
 *
 * Keep the result small: it is in every download. The mesh is the big one, so
 * this reports the total and warns when it grows past what is reasonable to ship.
 *
 *   node tools/make-sample.mjs [--from output/sample-source]
 */

import { cp, mkdir, rm, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { projectPath } from '../lib/paths.mjs';

const argOf = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const from = projectPath(...argOf('from', 'output/sample-source').split(/[/\\]/));
const into = projectPath('desktop', 'sample');
const BUDGET_MB = 40;

if (!existsSync(from)) {
  console.error(`no reconstruction at ${from}. Run one first, or pass --from <dir>.`);
  process.exit(2);
}

// Only what the viewer and the downloads panel actually use. The Gaussian splat
// is deliberately excluded: it is 213 MB and this project's 3D-ness comes from
// the mesh, not from splatting.
const WANTED = [
  ['model.glb', true],
  ['metadata.json', true],
  ['report.md', false],
  ['report.json', false],
  ['turning.mp4', false],
  ['turning.png', false],
  ['pointcloud.ply', false],
];

await rm(into, { recursive: true, force: true });
await mkdir(into, { recursive: true });
await cp(projectPath('desktop', 'sample.README.md'), join(into, 'README.md')).catch(() => {});

let total = 0;
const copied = [];
for (const [name, required] of WANTED) {
  const source = join(from, name);
  if (!existsSync(source)) {
    if (required) {
      console.error(`${name} is missing from ${from}; the sample needs it.`);
      process.exit(1);
    }
    console.log(`  skip  ${name} (not in this run)`);
    continue;
  }
  const bytes = (await stat(source)).size;
  await cp(source, join(into, name));
  total += bytes;
  copied.push(name);
  console.log(`  copy  ${name.padEnd(16)} ${(bytes / 1048576).toFixed(1)} MB`);
}

console.log(`\n${copied.length} files, ${(total / 1048576).toFixed(1)} MB total`);
if (total / 1048576 > BUDGET_MB) {
  console.log(`\nWARNING: over the ${BUDGET_MB} MB budget. This rides in every download.`);
  console.log('Consider shipping a decimated mesh (see lib/lod/) or dropping the point cloud.');
}
console.log('\nPacked into the build at app/output/latest by electron-builder.yml.');
