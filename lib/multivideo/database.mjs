/**
 * Read (and narrowly prune) the COLMAP SQLite database.
 *
 * Uses Node's built-in `node:sqlite` (Node 22.13+), so no dependency is added.
 * On an older Node `openDatabase` returns null and callers fall back to
 * strategies that do not need it, saying so in the log.
 */

const MAX_IMAGES = 2147483647;

let sqlite;
export async function openDatabase(path, { readOnly = true } = {}) {
  if (sqlite === undefined) {
    try { sqlite = await import('node:sqlite'); } catch { sqlite = null; }
  }
  if (!sqlite) return null;
  const db = new sqlite.DatabaseSync(path, { readOnly });
  db.exec('PRAGMA busy_timeout = 10000');
  return db;
}

export function pairIds(pairId) {
  const second = pairId % MAX_IMAGES;
  return [(pairId - second) / MAX_IMAGES, second];
}

export function pairId(a, b) {
  const [low, high] = a < b ? [a, b] : [b, a];
  return low * MAX_IMAGES + high;
}

export function readImages(db) {
  const images = new Map();
  for (const row of db.prepare('SELECT image_id, name, camera_id FROM images').all()) {
    images.set(Number(row.image_id), { id: Number(row.image_id), name: row.name, cameraId: Number(row.camera_id) });
  }
  return images;
}

/** Geometric-verification results plus the raw match count of each pair. */
export function readGeometries(db) {
  const raw = new Map();
  for (const row of db.prepare('SELECT pair_id, rows FROM matches').all()) raw.set(Number(row.pair_id), Number(row.rows));
  return db.prepare('SELECT pair_id, rows, config FROM two_view_geometries').all().map((row) => {
    const id = Number(row.pair_id);
    const [a, b] = pairIds(id);
    return { a, b, inliers: Number(row.rows), config: Number(row.config), matches: raw.get(id) || 0 };
  });
}

/**
 * Local descriptors of one image as floats, evenly subsampled.
 *
 * SIFT descriptors are bytes and get the RootSIFT mapping; learned descriptors
 * are float32 stored in the same blob.
 */
export function readDescriptors(db, imageId, limit = 1200) {
  const row = db.prepare('SELECT * FROM descriptors WHERE image_id = ?').get(imageId);
  if (!row?.data || !row.rows) return null;
  const rows = Number(row.rows);
  const cols = Number(row.cols);
  const bytes = row.data;
  let dim = cols;
  let isFloat = false;
  if (bytes.length === rows * cols * 4) isFloat = true;
  else if (Number(row.type || 0) > 1 && cols % 4 === 0) { isFloat = true; dim = cols / 4; }
  else if (Number(row.type || 0) === 1 && cols % 4 === 0 && cols > 128) { isFloat = true; dim = cols / 4; }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = Math.min(rows, limit);
  const step = rows / count;
  const data = new Float32Array(count * dim);
  for (let i = 0; i < count; i += 1) {
    const source = Math.floor(i * step);
    let sum = 0;
    for (let k = 0; k < dim; k += 1) {
      const value = isFloat ? view.getFloat32((source * dim + k) * 4, true) : bytes[source * dim + k];
      data[i * dim + k] = value;
      sum += isFloat ? value * value : value;
    }
    if (sum > 0) {
      for (let k = 0; k < dim; k += 1) {
        data[i * dim + k] = isFloat ? data[i * dim + k] / Math.sqrt(sum) : Math.sqrt(data[i * dim + k] / sum);
      }
    }
  }
  return { data, count, dim };
}

/** Forget a pair so a later matching pass will attempt it again. */
export function deletePairs(db, ids) {
  const matches = db.prepare('DELETE FROM matches WHERE pair_id = ?');
  const geometry = db.prepare('DELETE FROM two_view_geometries WHERE pair_id = ?');
  db.exec('BEGIN');
  try {
    for (const id of ids) { matches.run(id); geometry.run(id); }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * How far matched points move between frames, as a fraction of image width.
 *
 * The 90th percentile over sampled pairs of each pair's median movement. A fixed
 * camera gives nearly zero whatever happens in front of it, and no solver can
 * recover depth from that. (COLMAP's own planar/panoramic label cannot be used:
 * a perfectly good flight over flat land gets the same one.)
 */
export function matchedMotion(db, samples = 200) {
  const pairs = db.prepare('SELECT pair_id FROM two_view_geometries WHERE rows >= 15').all();
  if (pairs.length < 10) return null;
  const geometry = db.prepare('SELECT rows, data FROM two_view_geometries WHERE pair_id = ?');
  const readPoints = db.prepare('SELECT rows, cols, data FROM keypoints WHERE image_id = ?');
  const readWidth = db.prepare('SELECT c.width AS width FROM images i JOIN cameras c ON c.camera_id = i.camera_id WHERE i.image_id = ?');
  const cache = new Map();
  const points = (id) => {
    if (!cache.has(id)) {
      const row = readPoints.get(id);
      // Copied: a SQLite blob is not guaranteed to be aligned for floats.
      cache.set(id, { cols: Number(row.cols), data: new Float32Array(Uint8Array.from(row.data).buffer) });
    }
    return cache.get(id);
  };
  const step = Math.max(1, Math.floor(pairs.length / samples));
  const medians = [];
  for (let i = 0; i < pairs.length; i += step) {
    const id = Number(pairs[i].pair_id);
    const [a, b] = pairIds(id);
    const row = geometry.get(id);
    const matches = new Uint32Array(Uint8Array.from(row.data).buffer);
    const [pa, pb] = [points(a), points(b)];
    const moved = [];
    for (let m = 0; m < Number(row.rows); m += 1) {
      const [u, v] = [matches[m * 2] * pa.cols, matches[m * 2 + 1] * pb.cols];
      moved.push(Math.hypot(pa.data[u] - pb.data[v], pa.data[u + 1] - pb.data[v + 1]));
    }
    moved.sort((x, y) => x - y);
    medians.push(moved[moved.length >> 1] / Number(readWidth.get(a).width));
  }
  medians.sort((x, y) => x - y);
  return medians[Math.floor((medians.length - 1) * 0.9)];
}
