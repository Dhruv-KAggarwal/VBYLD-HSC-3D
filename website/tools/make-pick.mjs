/** Outlines one thing in a picture with the app's own model and prints it as an SVG path. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createSegmenter, maskAt } from '../../lib/segment.mjs';
import { decodeImage } from '../../lib/image.mjs';

const [file, u, v, out] = process.argv.slice(2);
const image = decodeImage(readFileSync(file));
const segmenter = await createSegmenter();
const [best] = await segmenter.outline(await segmenter.embed(image), { points: [[Number(u), Number(v), 1]] });
await segmenter.close();

const W = 480;
const H = Math.round((W * image.height) / image.width);
const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H && maskAt(best.logits, (x + 0.5) / W, (y + 0.5) / H) > 0;
// Keep the largest connected piece, then walk round its edge.
const label = new Int32Array(W * H);
let biggest = { size: 0, id: 0, start: 0 };
for (let i = 0, id = 0; i < W * H; i += 1) {
  if (label[i] || !inside(i % W, Math.floor(i / W))) continue;
  id += 1;
  const queue = [i];
  label[i] = id;
  for (let k = 0; k < queue.length; k += 1) {
    const x = queue[k] % W;
    const y = Math.floor(queue[k] / W);
    for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (inside(a, b) && !label[b * W + a]) { label[b * W + a] = id; queue.push(b * W + a); }
    }
  }
  if (queue.length > biggest.size) biggest = { size: queue.length, id, start: i };
}
const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && label[y * W + x] === biggest.id;
let [x, y] = [biggest.start % W, Math.floor(biggest.start / W)];
const first = `${x},${y}`;
let heading = 0; // right, down, left, up along pixel corners
const move = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const path = [];
do {
  path.push([x, y]);
  const right = [[0, 0], [-1, 0], [-1, -1], [0, -1]][heading];
  const left = [[0, -1], [0, 0], [-1, 0], [-1, -1]][heading];
  if (on(x + left[0], y + left[1])) heading = (heading + 3) % 4;
  else if (!on(x + right[0], y + right[1])) heading = (heading + 1) % 4;
  x += move[heading][0]; y += move[heading][1];
} while (`${x},${y}` !== first && path.length < 20000);
const simplify = (points, limit) => {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points.at(-1)];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  let far = 0; let at = 0;
  points.forEach((p, i) => { const d = length === 1 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / length; if (d > far) { far = d; at = i; } });
  return far <= limit ? [a, b] : [...simplify(points.slice(0, at + 1), limit).slice(0, -1), ...simplify(points.slice(at), limit)];
};
const d = `M${simplify(path, 1.3).map((p) => p.join(' ')).join('L')}Z`;
writeFileSync(out, JSON.stringify({ width: W, height: H, click: [Number(u), Number(v)], score: Number(best.score.toFixed(3)), d }));
console.log(best.score, biggest.size / (W * H), d.length);
