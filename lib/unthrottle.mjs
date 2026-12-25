/**
 * Keep Windows from running the engines on efficiency cores.
 *
 * Windows 11 applies EcoQoS to processes it considers background work, and a
 * console program started with a hidden window by an app that is not in front
 * is exactly that. On a hybrid Intel CPU they are then parked on the slow
 * cores. Measured on an i7-14700HX, one global_mapper solve of 80 frames:
 *
 *                       default       above-normal priority   opted out
 *   pose decomposition  35-39 s       19 s                    6.5 s
 *   whole solve         > 140 s       > 130 s                 105 s
 *
 * Priority is not a substitute, so this calls a tiny helper that makes the one
 * Win32 call Node does not expose. Best effort: if the helper is missing or
 * refused, the run is only slower.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { projectPath } from './paths.mjs';

const helper = projectPath('lib', 'native', 'unthrottle.exe');

/** Macs do not slow the engines down, but go to sleep in the middle of a long build. */
function keepAwake(pid) {
  try {
    const child = spawn('/usr/bin/caffeinate', ['-i', '-w', String(pid)], { stdio: 'ignore' });
    child.on('error', () => { /* best effort */ });
    child.unref();
  } catch { /* best effort */ }
}

export function unthrottle(pid) {
  if (process.platform === 'darwin' && pid) { keepAwake(pid); return; }
  if (process.platform !== 'win32' || !pid || process.env.SKYFORGE_NO_UNTHROTTLE === '1') return;
  if (!existsSync(helper)) return;
  try {
    const child = spawn(helper, [String(pid)], { windowsHide: true, stdio: 'ignore' });
    child.on('error', () => { /* best effort */ });
    child.unref();
  } catch { /* best effort */ }
}
