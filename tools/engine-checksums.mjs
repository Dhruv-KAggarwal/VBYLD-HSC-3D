/**
 * Compute the real SHA-256 of every engine the desktop manifest downloads.
 *
 * desktop/installer.cjs refuses any entry whose checksum is null, so this has
 * to be run -- and its output pasted into desktop/engines.manifest.json --
 * before a release can install anything. Nothing here writes the manifest
 * automatically: a checksum is a claim about bytes somebody fetched, and it
 * should be pasted deliberately.
 *
 *   node tools/engine-checksums.mjs [--only colmap,ffmpeg]
 */

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { projectPath } from '../lib/paths.mjs';

const only = (() => {
  const i = process.argv.indexOf('--only');
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1].split(',') : null;
})();

const manifest = JSON.parse(await readFile(projectPath('desktop', 'engines.manifest.json'), 'utf8'));
const work = await mkdtemp(join(tmpdir(), 'skyforge-sums-'));
const results = [];

for (const engine of manifest.engines) {
  if (only && !only.includes(engine.id)) continue;
  const target = join(work, engine.id);
  process.stdout.write(`${engine.id.padEnd(9)} downloading `);
  try {
    const response = await fetch(engine.url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const hash = createHash('sha256');
    const sink = createWriteStream(target);
    let received = 0;
    let mark = 0;
    for await (const chunk of response.body) {
      hash.update(chunk);
      received += chunk.length;
      if (!sink.write(chunk)) await new Promise((r) => sink.once('drain', r));
      if (received - mark > 52428800) { mark = received; process.stdout.write('.'); }
    }
    await new Promise((resolve, reject) => sink.end((e) => (e ? reject(e) : resolve())));
    const bytes = (await stat(target)).size;
    const digest = hash.digest('hex');
    console.log(` ${(bytes / 1048576).toFixed(1)} MB`);
    console.log(`          sha256 ${digest}`);
    results.push({ id: engine.id, bytes, sha256: digest });
  } catch (error) {
    console.log(` FAILED: ${error.message}`);
    results.push({ id: engine.id, error: error.message });
  }
  await rm(target, { force: true });
}

await rm(work, { recursive: true, force: true });

console.log('\nPaste into desktop/engines.manifest.json:');
for (const r of results) {
  if (r.error) { console.log(`  ${r.id}: COULD NOT VERIFY (${r.error})`); continue; }
  console.log(`  "${r.id}": { "sha256": "${r.sha256}", "approxBytes": ${r.bytes} }`);
}
