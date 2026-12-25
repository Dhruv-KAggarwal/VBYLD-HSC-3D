/**
 * Where this installation's files live.
 * ---------------------------------------------------------------------------
 * Every engine path used to be written as `resolve('engines/...')`, which
 * resolves against `process.cwd()` — the shell's working directory, not the
 * project. Starting the server from anywhere but the project root therefore
 * found no engines at all, and said so only as "colmap: false" in /api/health.
 * `server.mjs` fixed this for itself ("Anchor every path to this file, not to
 * the shell working directory"); lib/ never got the same treatment.
 *
 * This matters beyond tidiness: a packaged desktop build launches from
 * C:\Program Files\... or from the user's home directory, never from the
 * project, so cwd-relative paths break the installed app outright.
 *
 * SKYFORGE_ENGINES relocates the engine tree, which is what the installer uses
 * to keep ~3 GB of binaries in %LOCALAPPDATA% instead of inside the app bundle.
 * The per-engine overrides (FFMPEG_PATH, COLMAP_PATH, ...) still win over both.
 */

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The project root: the directory holding lib/, engines/ and server.mjs. */
export const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The engine tree, relocatable for packaged installs. */
export const enginesRoot = process.env.SKYFORGE_ENGINES
  ? resolve(process.env.SKYFORGE_ENGINES)
  : join(projectRoot, 'engines');

/** A path inside the engine tree, e.g. enginePath('ffmpeg', 'bin', 'ffmpeg.exe'). */
export const enginePath = (...parts) => join(enginesRoot, ...parts);

/** A program's file name here: `colmap.exe` on Windows, `colmap` on a Mac. */
export const exe = (name) => (process.platform === 'win32' ? `${name}.exe` : name);

/** A path inside the project, for scripts and bundled assets. */
export const projectPath = (...parts) => join(projectRoot, ...parts);
