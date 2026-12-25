/** Worker-thread entry: sky masks for a share of the frames. */

import { parentPort, workerData } from 'node:worker_threads';
import { buildSkyMasks } from './skymask.mjs';

const { framesDir, outDir, names } = workerData;
parentPort.postMessage(await buildSkyMasks(framesDir, outDir, { names, onFrame: () => parentPort.postMessage('frame') }));
