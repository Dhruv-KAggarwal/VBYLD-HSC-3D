/**
 * Correct the size of a finished model.
 *
 * Scale comes from a flight altitude the operator typed, so it can be wrong
 * while everything else is right. Matching the model to satellite imagery
 * measures it independently. Nothing is reconstructed again: the correction is
 * applied to the model's root matrix and to every file that stores metres, and
 * products derived from the model are regenerated.
 */

import { existsSync } from 'node:fs';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { artifactState, originalModelPath, productsDir } from './artifacts.mjs';
import { _internals } from './glbtransform.mjs';
import { readJson, writeJson } from './multivideo/manifest.mjs';

const { parseGlb, serializeGlb } = _internals;

async function replace(path, content) {
  await writeFile(`${path}.tmp`, content);
  await rename(`${path}.tmp`, path);
}

/** Scale the alignment node of a GLB; the geometry is copied through untouched. */
export function rescaleGlb(buffer, factor) {
  const { json, bin } = parseGlb(buffer);
  const node = json.nodes?.find((n) => n.name === 'SkyforgeAlignment' && n.matrix);
  if (!node) throw new Error('This model stores its size in every vertex. Reconstruct it again with the right altitude.');
  node.matrix = node.matrix.map((v, i) => (i % 4 === 3 ? v : v * factor));
  return serializeGlb(json, bin);
}

/** Scale x, y, z of a binary PLY whose vertices start with three floats. */
export function rescalePly(buffer, factor) {
  const end = buffer.indexOf('end_header\n') + 11;
  const header = buffer.toString('latin1', 0, end);
  const vertex = header.match(/element vertex (\d+)\r?\n((?:property \w+ \w+\r?\n)+)/);
  if (end < 11 || !vertex || !header.includes('binary_little_endian')) throw new Error('Unexpected point cloud format.');
  const sizes = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, float: 4, int32: 4, uint32: 4, float32: 4, double: 8, float64: 8 };
  const properties = vertex[2].trim().split(/\r?\n/).map((line) => line.split(' '));
  if (properties.slice(0, 3).some(([, type, name], i) => !/^float(32)?$/.test(type) || name !== 'xyz'[i])) throw new Error('Unexpected point cloud layout.');
  const stride = properties.reduce((sum, [, type]) => sum + sizes[type], 0);
  const out = Buffer.from(buffer);
  for (let i = 0; i < Number(vertex[1]); i += 1) {
    for (let k = 0; k < 3; k += 1) {
      const at = end + i * stride + k * 4;
      out.writeFloatLE(out.readFloatLE(at) * factor, at);
    }
  }
  return out;
}

/**
 * @param {number} factor   true size divided by current size
 * @param {Function} rerun  (operation, settings, onProgress) for derived products
 */
export async function rescaleJob(work, factor, onProgress, rerun) {
  if (!(factor > 0.05 && factor < 20)) throw new Error('The size correction must be between 0.05 and 20.');
  const products = productsDir(work);
  const at = (name) => join(products, name);
  const model = originalModelPath(work);
  if (!model) throw new Error('This job has no 3D mesh.');

  // Decide what to rebuild while the old model is still in place.
  const derived = [];
  for (const [kind, operation] of [['repair', 'repair'], ['confidence', 'confidence'], ['completion', 'completion'], ['lod', 'lod']]) {
    const state = await artifactState(work, kind);
    if (state.current) derived.push([operation, state.entry.settings || {}]);
  }

  onProgress(0.02, 'Correcting the model size');
  // Everything that can fail is computed before anything is replaced.
  const changed = [[model, rescaleGlb(await readFile(model), factor)]];
  if (existsSync(at('pointcloud.ply'))) changed.push([at('pointcloud.ply'), rescalePly(await readFile(at('pointcloud.ply')), factor)]);
  const times = (list) => list?.map((v) => v * factor);

  const metadata = await readJson(at('metadata.json'));
  if (metadata) {
    metadata.extentM = times(metadata.extentM);
    if (metadata.bbox) metadata.bbox = { min: times(metadata.bbox.min), max: times(metadata.bbox.max) };
    if (metadata.altitudeM) metadata.altitudeM = Math.round(metadata.altitudeM * factor * 10) / 10;
    metadata.scaleApplied *= factor;
    metadata.scaleSource = 'satellite';
    metadata.scaleReliable = true;
    metadata.notes = `${String(metadata.notes || '').replace(/ Size corrected by .*?imagery\./, '')} Size corrected by ${factor.toFixed(3)}x to match landmarks in satellite imagery.`;
    changed.push([at('metadata.json'), JSON.stringify(metadata, null, 2)]);
  }
  const transform = await readJson(at('transform.json'));
  if (transform) {
    changed.push([at('transform.json'), JSON.stringify({ ...transform, scale: transform.scale * factor, scaleSource: 'satellite' }, null, 2)]);
  }
  const placement = await readJson(at('satellite.json'));
  if (placement?.align) {
    placement.align.scale /= factor;
    changed.push([at('satellite.json'), JSON.stringify(placement, null, 2)]);
  }
  for (const [path, content] of changed) await replace(path, content);
  // Camera positions are cached in metres and rebuilt from transform.json.
  await rm(at('views.json'), { force: true });
  if (existsSync(at('report.md'))) {
    const report = await readFile(at('report.md'), 'utf8');
    const extent = metadata?.extentM?.map((v) => (v < 10 ? v.toFixed(2) : Math.round(v))).join(' × ');
    await replace(at('report.md'), report.replace(/^- Extent: .*$/m, `- Extent: **${extent} m** · scale: **satellite** (corrected by ${factor.toFixed(3)}x after the run; other sizes in this report are as first measured)`));
  }

  for (let i = 0; i < derived.length; i += 1) {
    const [operation, settings] = derived[i];
    await rerun(operation, settings, (f, message) => onProgress(0.1 + (0.9 * (i + f)) / derived.length, message));
  }
  onProgress(1);
  return { summary: `Size corrected by ${factor.toFixed(3)}x. Measurements now match the satellite landmarks.` };
}
