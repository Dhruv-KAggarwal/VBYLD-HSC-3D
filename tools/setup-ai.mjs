/** Installs the optional AI completion add-on: node tools/setup-ai.mjs */
import { installAi } from '../lib/ai/setup.mjs';

let last = '';
await installAi({
  report: ({ step, share }) => {
    const line = `${String(Math.floor(share * 100)).padStart(3)}%  ${step}`;
    if (line !== last) { console.log(line); last = line; }
  },
});
