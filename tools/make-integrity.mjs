/** Writes desktop/integrity.json for the build that follows. See lib/integrity.mjs. */
import { writeFile } from 'node:fs/promises';
import { fingerprint } from '../lib/integrity.mjs';
import { projectPath } from '../lib/paths.mjs';

const list = await fingerprint(projectPath());
await writeFile(projectPath('desktop', 'integrity.json'), `${JSON.stringify(list, null, 1)}\n`);
console.log(`Fingerprinted ${Object.keys(list).length} files.`);
