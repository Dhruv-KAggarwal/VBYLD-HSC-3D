/**
 * Makes programs built with Homebrew run on a Mac without Homebrew: copies every
 * library they need into lib/ beside bin/, and points them at the copies.
 *
 *   node tools/mac/bundle-libs.mjs <folder with bin/>
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const root = resolve(process.argv[2]);
const lib = join(root, 'lib');
mkdirSync(lib, { recursive: true });
const sh = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' });
const brew = sh('brew', '--prefix').trim();
const isSystem = (path) => path.startsWith('/usr/lib/') || path.startsWith('/System/');

/** The libraries a file asks for, and the folders it searches for @rpath ones. */
function needs(file) {
  const lines = sh('otool', '-l', file).split('\n').map((line) => line.trim());
  const names = []; const rpaths = [];
  lines.forEach((line, i) => {
    if (/^cmd LC_(LOAD|LOAD_WEAK|REEXPORT)_DYLIB$/.test(line)) names.push(lines[i + 2].replace(/^name (.*) \(offset \d+\)$/, '$1'));
    if (line === 'cmd LC_RPATH') rpaths.push(lines[i + 2].replace(/^path (.*) \(offset \d+\)$/, '$1'));
  });
  return { names: [...new Set(names)], rpaths: [...new Set(rpaths)] };
}

/** `from` is where the file came from, since a copy has lost its neighbours. */
function locate(name, from, rpaths) {
  const near = (path) => path.replace(/^@(loader_path|executable_path)/, dirname(from));
  const tries = name.startsWith('@rpath/')
    ? [...rpaths.map((path) => join(near(path), name.slice(7))), join(dirname(from), name.slice(7)), join(brew, 'lib', name.slice(7))]
    : [near(name)];
  const found = tries.find((path) => existsSync(path));
  if (!found) throw new Error(`${from} needs ${name}, which is nowhere to be found`);
  return realpathSync(found);
}

const queue = readdirSync(join(root, 'bin')).map((name) => ({ file: join(root, 'bin', name), from: join(root, 'bin', name), inBin: true }));
const copied = new Map();
for (let i = 0; i < queue.length; i += 1) {
  const { file, from, inBin } = queue[i];
  const { names, rpaths } = needs(file);
  const changes = [];
  for (const name of names) {
    if (isSystem(name)) continue;
    const source = locate(name, from, rpaths);
    const target = join(lib, basename(source));
    if (!copied.has(target)) {
      copyFileSync(source, target);
      chmodSync(target, 0o755);
      copied.set(target, source);
      queue.push({ file: target, from: source, inBin: false });
    } else if (copied.get(target) !== source) throw new Error(`Two different libraries are called ${basename(source)}`);
    changes.push('-change', name, `@loader_path/${inBin ? '../lib/' : ''}${basename(source)}`);
  }
  for (const path of rpaths) changes.push('-delete_rpath', path);
  if (!inBin) changes.push('-id', `@loader_path/${basename(file)}`);
  if (changes.length) sh('install_name_tool', ...changes, file);
}
// Editing a file breaks its signature, and Apple chips refuse unsigned code.
for (const { file } of queue) sh('codesign', '--force', '--sign', '-', file);
for (const { file } of queue) {
  const stray = needs(file).names.filter((name) => !isSystem(name) && !name.startsWith('@loader_path/'));
  if (stray.length) throw new Error(`${file} still needs ${stray.join(', ')}`);
}
console.log(`${basename(root)}: ${copied.size} libraries bundled`);
