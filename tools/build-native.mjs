/**
 * Build lib/native/unthrottle.exe with the C# compiler that ships in Windows,
 * so no toolchain is needed. Skipped elsewhere; the app runs without it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { projectPath } from '../lib/paths.mjs';

const csc = `${process.env.SystemRoot || 'C:\\Windows'}\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe`;
if (process.platform !== 'win32' || !existsSync(csc)) {
  console.log('build-native: no Windows C# compiler, skipping unthrottle.exe');
} else {
  execFileSync(csc, [
    '/nologo', '/optimize+', '/platform:x64', '/target:winexe',
    `/out:${projectPath('lib', 'native', 'unthrottle.exe')}`,
    projectPath('lib', 'native', 'unthrottle.cs'),
  ], { stdio: 'inherit' });
  console.log('build-native: lib/native/unthrottle.exe');
}
