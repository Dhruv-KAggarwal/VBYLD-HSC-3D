/**
 * Fetches the SAM 2.1 tiny model (Apache-2.0) that outlines the thing you click,
 * and Depth Anything V2 Small (Apache-2.0) that fills gaps in a model.
 * The installer ships it, so this is only needed after cloning the repository.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { DEPTH_MODEL } from '../lib/ai/depth.mjs';
import { enginePath } from '../lib/paths.mjs';

const BASE = 'https://huggingface.co/Geo-IA/evo-sam2.1-onnx/resolve/b3234dc2bf3cfd9475755d20a5dd11308c56e6ae/sam2.1_hiera_tiny';
const FILES = [
  { name: 'sam2.1-tiny-encoder.onnx', from: 'vision_encoder_fp16.onnx', sha256: 'f4ca896cf99816ad0cb7062e9ebef44a211e6f0d0a0656a7eb13349204cb6caa' },
  { name: 'sam2.1-tiny-decoder.onnx', from: 'prompt_encoder_mask_decoder_fp16.onnx', sha256: 'f362ed5bbcfbece283ce970a2162486da9f018645a382b927755677b9d267e6d' },
  DEPTH_MODEL,
];
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

await mkdir(enginePath('models'), { recursive: true });
for (const { name, from, url, sha256 } of FILES) {
  const target = enginePath('models', name);
  if (existsSync(target) && digest(await readFile(target)) === sha256) { console.log(`${name} is already here`); continue; }
  const response = await fetch(url || `${BASE}/${from}`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== sha256) throw new Error(`${name} does not match its checksum`);
  await writeFile(target, bytes);
  console.log(`${name} saved`);
}
