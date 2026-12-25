/**
 * Geometry for laying satellite imagery under a reconstruction.
 *
 * The videos carry no GPS, so a model knows its size and which way is up but
 * not where it is or which way is north. The operator supplies the place, then
 * matches a few landmarks; everything here is the arithmetic for that.
 *
 * Alignment maps viewer ground coordinates (x right, z towards the viewer) to
 * metres east and north of the entered place:
 *
 *   east + i*north = scale * e^(i*rotation) * ((x - cx) - i*(z - cz)) + (e + i*n)
 *
 * where (cx, cz) is the centre of the filmed area.
 */

export const TILE = 256;
const EQUATOR = 2 * Math.PI * 6378137;
const RAD = Math.PI / 180;

export const IDENTITY = Object.freeze({ rotation: 0, scale: 1, east: 0, north: 0 });

const validPlace = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180;

/** Read "30.5161, 76.6598", 30°30'58"N 76°39'35"E, or a Google Maps link. */
export function parseLocation(text) {
  const value = String(text || '').trim();
  const n = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const dms = [...value.matchAll(/(\d{1,3})\s*°\s*(?:(\d{1,2})\s*['′]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*["″]\s*)?([NSEW])/gi)];
  if (dms.length === 2) {
    const [lat, lon] = dms.map(([, d, m, s, side]) => (Number(d) + Number(m || 0) / 60 + Number(s || 0) / 3600) * (/[sw]/i.test(side) ? -1 : 1));
    return validPlace(lat, lon) ? { lat, lon } : null;
  }
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch { /* a stray % */ }
  for (const pattern of [
    // The dropped pin, then the query, then where the map is centred.
    new RegExp(`!3d${n}!4d${n}`),
    new RegExp(`[?&](?:q|query|ll|destination)=(?:loc:)?${n},\\s*\\+?${n}`),
    new RegExp(`@${n},${n}`),
    new RegExp(`^${n}\\s*[,\\s]\\s*${n}$`),
  ]) {
    const match = decoded.match(pattern);
    if (match && validPlace(Number(match[1]), Number(match[2]))) return { lat: Number(match[1]), lon: Number(match[2]) };
  }
  return null;
}

/** Web Mercator position in tiles at a zoom level. */
export function tileAt(lat, lon, zoom) {
  const n = 2 ** zoom;
  return { x: ((lon + 180) / 360) * n, y: ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * n };
}

export const metresPerPixel = (lat, zoom) => (EQUATOR * Math.cos(lat * RAD)) / (TILE * 2 ** zoom);

/** The block of tiles covering `span` metres around a place. */
export function mosaicPlan({ lat, lon }, span, maxZoom, maxPixels = 2560) {
  let zoom = maxZoom;
  while (zoom > 1 && span / metresPerPixel(lat, zoom) > maxPixels) zoom -= 1;
  const centre = tileAt(lat, lon, zoom);
  const half = span / metresPerPixel(lat, zoom) / TILE / 2;
  const x0 = Math.floor(centre.x - half);
  const y0 = Math.max(0, Math.floor(centre.y - half));
  const columns = Math.floor(centre.x + half) - x0 + 1;
  const rows = Math.min(2 ** zoom - 1, Math.floor(centre.y + half)) - y0 + 1;
  return {
    zoom, x0, y0, columns, rows,
    // Pixel of the entered place inside the mosaic, and the ground size of one pixel.
    anchor: [(centre.x - x0) * TILE, (centre.y - y0) * TILE],
    resolution: metresPerPixel(lat, zoom),
  };
}

export function toGround(align, centre, x, z) {
  const cos = Math.cos(align.rotation) * align.scale;
  const sin = Math.sin(align.rotation) * align.scale;
  const mx = x - centre[0];
  const my = -(z - centre[1]);
  return [cos * mx - sin * my + align.east, sin * mx + cos * my + align.north];
}

export const toPixel = (plan, [east, north]) => [plan.anchor[0] + east / plan.resolution, plan.anchor[1] - north / plan.resolution];
export const fromPixel = (plan, [px, py]) => [(px - plan.anchor[0]) * plan.resolution, (plan.anchor[1] - py) * plan.resolution];

/** Row-major 3x3 from viewer (x, z, 1) to mosaic texture coordinates (v up). */
export function textureMatrix(align, centre, plan) {
  const width = plan.columns * TILE;
  const height = plan.rows * TILE;
  const uv = (x, z) => {
    const [px, py] = toPixel(plan, toGround(align, centre, x, z));
    return [px / width, 1 - py / height];
  };
  const o = uv(0, 0);
  const x = uv(1, 0);
  const z = uv(0, 1);
  return [x[0] - o[0], z[0] - o[0], o[0], x[1] - o[1], z[1] - o[1], o[1], 0, 0, 1];
}

/**
 * Best similarity through matched landmarks (least squares).
 * One pair only moves the picture; two fix rotation and size; more average out
 * clicking error, which `error` reports in metres.
 *
 * @param pairs [{ model: [x, z], ground: [east, north] }]
 */
export function solveAlignment(pairs, centre, current = IDENTITY) {
  if (!pairs.length) return null;
  const m = pairs.map(({ model }) => [model[0] - centre[0], -(model[1] - centre[1])]);
  const g = pairs.map(({ ground }) => ground);
  const mean = (list) => [0, 1].map((k) => list.reduce((sum, p) => sum + p[k], 0) / list.length);
  const mm = mean(m);
  const gm = mean(g);
  let { rotation, scale } = current;
  if (pairs.length > 1) {
    let re = 0;
    let im = 0;
    let norm = 0;
    m.forEach((p, i) => {
      const [a, b] = [p[0] - mm[0], p[1] - mm[1]];
      const [c, d] = [g[i][0] - gm[0], g[i][1] - gm[1]];
      re += a * c + b * d;
      im += a * d - b * c;
      norm += a * a + b * b;
    });
    if (norm < 1e-6 || Math.hypot(re, im) < 1e-9) return null;
    rotation = Math.atan2(im, re);
    scale = Math.hypot(re, im) / norm;
  }
  const cos = Math.cos(rotation) * scale;
  const sin = Math.sin(rotation) * scale;
  const align = { rotation, scale, east: gm[0] - (cos * mm[0] - sin * mm[1]), north: gm[1] - (sin * mm[0] + cos * mm[1]) };
  const error = Math.sqrt(pairs.reduce((sum, p) => {
    const [e, n] = toGround(align, centre, p.model[0], p.model[1]);
    return sum + (e - p.ground[0]) ** 2 + (n - p.ground[1]) ** 2;
  }, 0) / pairs.length);
  return { ...align, error };
}

/** What is saved with a project. Throws on anything that is not a placement. */
export function normalizePlacement(raw) {
  const [lat, lon] = [Number(raw?.lat), Number(raw?.lon)];
  if (raw?.lat == null || raw?.lon == null || !validPlace(lat, lon)) throw new Error('A valid latitude and longitude are required.');
  const finite = (value, fallback, low, high) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback);
  const a = raw.align || {};
  return {
    lat, lon,
    align: {
      rotation: finite(a.rotation, 0, -10, 10),
      scale: finite(a.scale, 1, 0.01, 100),
      east: finite(a.east, 0, -1e5, 1e5),
      north: finite(a.north, 0, -1e5, 1e5),
    },
    landmarks: Math.round(finite(raw.landmarks, 0, 0, 100)),
    error: Number.isFinite(raw.error) ? raw.error : null,
  };
}
