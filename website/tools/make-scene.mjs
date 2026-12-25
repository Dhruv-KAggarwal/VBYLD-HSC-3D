/**
 * Packs a light model version and its camera path for the home page.
 *   node website/tools/make-scene.mjs <project>/products [level]
 * Writes static/media/campus.bin (gzip) and the texture as campus-atlas.jpg.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const [products, level = '3'] = process.argv.slice(2);
const out = new URL('../static/media/', import.meta.url);
const glb = readFileSync(join(products, 'lod', `lod${level}.glb`));
const headerLength = glb.readUInt32LE(12);
const gltf = JSON.parse(glb.subarray(20, 20 + headerLength));
const bin = glb.subarray(28 + headerLength);
const slice = (view) => { const v = gltf.bufferViews[view]; return bin.subarray(v.byteOffset, v.byteOffset + v.byteLength); };
const copy = (Type, view) => { const b = slice(view); return new Type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
const primitive = gltf.meshes[0].primitives[0];
const accessor = (i) => gltf.accessors[i];
const positions = copy(Float32Array, accessor(primitive.attributes.POSITION).bufferView);
const uvs = copy(Float32Array, accessor(primitive.attributes.TEXCOORD_0).bufferView);
const indexAccessor = accessor(primitive.indices);
const indices = copy(indexAccessor.componentType === 5123 ? Uint16Array : Uint32Array, indexAccessor.bufferView);
const m = gltf.nodes.find((n) => n.matrix).matrix;

const { views, focus } = JSON.parse(readFileSync(join(products, 'views.json'), 'utf8'));
const count = positions.length / 3;
const world = new Float32Array(positions.length);
const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < count; i += 1) {
  const [x, y, z] = positions.subarray(i * 3, i * 3 + 3);
  for (let k = 0; k < 3; k += 1) {
    const v = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
    world[i * 3 + k] = v;
    min[k] = Math.min(min[k], v);
    max[k] = Math.max(max[k], v);
  }
}

// Each stream is stored as differences between neighbours, low bytes then high
// bytes, which gzip packs about three times better than the raw numbers.
const zigzag = (n) => (n << 1) ^ (n >> 31);
const pack = (length, at, bytes) => {
  const b = Buffer.alloc(length * bytes);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    const value = at(i);
    const d = zigzag(value - last);
    last = value;
    for (let k = 0; k < bytes; k += 1) b[k * length + i] = (d >>> (8 * k)) & 255;
  }
  return b;
};
const quantised = (k) => (i) => Math.round(((world[i * 3 + k] - min[k]) / (max[k] - min[k])) * 32767);
const parts = [
  pack(count, quantised(0), 2), pack(count, quantised(1), 2), pack(count, quantised(2), 2),
  pack(count, (i) => Math.round(uvs[i * 2] * 32767), 2), pack(count, (i) => Math.round(uvs[i * 2 + 1] * 32767), 2),
  pack(indices.length, (i) => indices[i], 3),
];
const cameras = views.map((v) => ({ video: v.video, position: v.position.map((n) => +n.toFixed(1)), target: v.target.map((n) => +n.toFixed(1)) }));
const meta = Buffer.from(JSON.stringify({ count, indices: indices.length, min, max, focus, cameras }));
const size = Buffer.alloc(4);
size.writeUInt32LE(meta.length);
const packed = gzipSync(Buffer.concat([size, meta, ...parts]), { level: 9 });
writeFileSync(new URL('campus.bin', out), packed);
writeFileSync(new URL('campus-atlas.jpg', out), slice(gltf.images[0].bufferView));
console.log({ count, triangles: indices.length / 3, packedMB: (packed.length / 1e6).toFixed(2), viewKeys: Object.keys(views[0]) });
