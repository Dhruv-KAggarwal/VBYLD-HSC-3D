/** Has anything in the installed service been changed, damaged or removed? */
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

/** The files that differ from the list; empty when all is well. */
function changedFiles(root, list) {
  return Object.keys(list).filter((file) => {
    try { return createHash('sha256').update(readFileSync(join(root, file))).digest('hex') !== list[file]; } catch { return true; }
  });
}
module.exports = { changedFiles };
