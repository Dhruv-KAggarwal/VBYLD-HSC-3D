/**
 * Estimated walls that the video proves wrong.
 *
 * A canopy on pillars, a gate or an overhanging roof looks like an unseen wall
 * from above. But where cameras look through that wall at measured surface
 * behind it, there is no wall.
 */

import { DepthRasterizer } from '../confidence/visibility.mjs';

const MAX_VIEWS = 100;
const WIDTH = 400;
/** Cameras that must agree, and how much of a tile they must look through. */
const WITNESSES = 3;
const SHARE = 1 / 3;

/**
 * @param {object} args
 * @param {Array<Array<number[]>>} args.tiles  sample points of each tile
 * @returns {Uint8Array} 1 for every tile that cameras see through
 */
export function seenThrough({ tiles, positions, indices, views }) {
  const step = Math.max(1, Math.ceil(views.length / MAX_VIEWS));
  const surface = new DepthRasterizer(positions, indices, WIDTH);
  const witnesses = tiles.map((points) => new Uint8Array(points.length));
  for (let i = 0; i < views.length; i += step) {
    const view = views[i];
    const { width, height, depth, scale } = surface.render(view);
    tiles.forEach((points, t) => points.forEach((p, n) => {
      const d = [p[0] - view.center[0], p[1] - view.center[1], p[2] - view.center[2]];
      const [x, y, z] = view.R.map((r) => r[0] * d[0] + r[1] * d[1] + r[2] * d[2]);
      if (!(z > 1e-6)) return;
      const u = Math.floor(((view.fx * x) / z + view.cx) * scale);
      const v = Math.floor(((view.fy * y) / z + view.cy) * scale);
      if (u < 0 || v < 0 || u >= width || v >= height) return;
      const behind = depth[v * width + u];
      if (Number.isFinite(behind) && behind > z * 1.03 && witnesses[t][n] < 255) witnesses[t][n] += 1;
    }));
  }
  return Uint8Array.from(witnesses, (list) => (list.filter((n) => n >= WITNESSES).length >= list.length * SHARE ? 1 : 0));
}
