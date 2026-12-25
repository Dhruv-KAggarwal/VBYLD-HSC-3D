/**
 * The fingerprint of the app's own code, made when it is packaged.
 *
 * The service cannot run from inside Electron's sealed archive, so its files lie
 * open in the installation folder, and with them the licence check. The desktop
 * shell, which is inside the seal, compares them with this list before starting.
 */

import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const FOLDERS = ['lib', 'dist'];

export async function fingerprint(root) {
  const files = ['server.mjs'];
  for (const folder of FOLDERS) {
    for (const entry of await readdir(join(root, folder), { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) files.push(join(entry.parentPath, entry.name).slice(join(root, '/').length).replaceAll('\\', '/'));
    }
  }
  const out = {};
  for (const file of files.sort()) out[file] = createHash('sha256').update(await readFile(join(root, file))).digest('hex');
  return out;
}
