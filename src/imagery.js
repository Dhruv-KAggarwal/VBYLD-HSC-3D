/**
 * Where satellite pictures come from.
 *
 * Nothing here runs until the operator asks for imagery, and all a provider ever
 * receives is the map tile numbers for the place entered: no video, no model.
 * Tiles are shown, never written to disk.
 */

import { TILE, mosaicPlan, tileAt } from '../lib/satellite.mjs';

const WAYBACK = 'https://wayback.maptiles.arcgis.com/arcgis/rest/services/world_imagery';
const WAYBACK_INDEX = 'https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json';
const DATE_ZOOM = 17;
const WALKERS = 10;

const fill = (template, z, x, y) => template
  .replace(/\{(level|z)\}/g, z).replace(/\{(row|y)\}/g, y).replace(/\{(col|x)\}/g, x);

async function getJson(url, signal) {
  const limit = AbortSignal.timeout(45000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, limit]) : limit });
  if (!response.ok) throw new Error(`The imagery service answered ${response.status}.`);
  return response.json();
}

export const SENTINEL = {
  id: 'sentinel-2016',
  label: '2016 (10 m, coarse)',
  template: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
  maxZoom: 14,
  attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)',
};

export function customSource(template) {
  const url = String(template || '').trim();
  if (!/^https:\/\//i.test(url) || !/\{(z|level)\}/.test(url) || !/\{(x|col)\}/.test(url) || !/\{(y|row)\}/.test(url)) {
    throw new Error('Enter an https:// tile address containing {z}, {x} and {y}.');
  }
  return { id: 'custom', label: 'Your imagery service', template: url, maxZoom: 21, attribution: `Imagery: ${new URL(url.replace(/[{}]/g, '')).hostname}` };
}

/** Run a few requests at a time: a browser queues the rest, and queueing counts towards the timeout. */
const waiting = [];
let active = 0;
async function inTurn(task) {
  if (active >= 6) await new Promise((resolve) => { waiting.push(resolve); });
  active += 1;
  try { return await task(); } finally {
    active -= 1;
    waiting.shift()?.();
  }
}

/** When the photo at a place was really taken; the release date can be years later. */
async function captureDate(item, place, signal) {
  // The numbered layers are scale ranges; which one holds a place varies.
  let found = null;
  for (const layer of [5, 6, 4]) {
    const answer = await inTurn(() => getJson(
      `${item.metadataLayerUrl}/${layer}/query?f=json&where=1%3D1&outFields=SRC_DATE2&geometry=${place.lon},${place.lat}`
      + '&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&returnGeometry=false', signal,
    )).catch(() => null);
    found = answer?.features?.[0]?.attributes;
    if (found?.SRC_DATE2) break;
    found = null;
    if (signal?.aborted) break;
  }
  return found ? new Date(found.SRC_DATE2) : null;
}

const published = (item) => item.itemTitle.match(/\d{4}-\d{2}-\d{2}/)?.[0] || '';

/**
 * Every release in which the picture of a place changed, newest first.
 *
 * Esri publishes hundreds of releases and most repeat the same picture, so the
 * service is asked which release a tile last changed in. `day` is when the photo
 * was taken; it comes from a second service that can take a minute, so entries
 * are reported at once and dated as answers arrive (`day` null until then).
 *
 * @returns {Promise<{dated: Promise<void>}>} resolves when the list is complete;
 *          `dated` when every date that can be found has been.
 */
export async function findDates(place, { signal, onFound }) {
  const { x, y } = tileAt(place.lat, place.lon, DATE_ZOOM);
  const cacheKey = `skyforge.dates.${Math.floor(x)}.${Math.floor(y)}`;
  try {
    const cached = JSON.parse(localStorage.getItem(cacheKey));
    if (Date.now() - cached.at < 30 * 86400000) { onFound(cached.entries); return { dated: Promise.resolve() }; }
  } catch { /* not cached */ }

  const index = await getJson(WAYBACK_INDEX, signal);
  const releases = Object.entries(index)
    .map(([number, item]) => ({ number: Number(number), item, published: published(item) }))
    .sort((a, b) => b.published.localeCompare(a.published));
  const entries = new Map();
  const lookups = [];
  const list = () => [...entries.values()].sort((a, b) => b.published.localeCompare(a.published));
  const add = (release) => {
    if (entries.has(release.number)) return;
    const entry = {
      id: `esri-${release.number}`,
      published: release.published,
      day: null,
      template: release.item.itemURL,
      maxZoom: 19,
      attribution: 'Imagery: Esri World Imagery Wayback, Vantor, Earthstar Geographics, and the GIS User Community',
    };
    entries.set(release.number, entry);
    onFound(list());
    lookups.push(captureDate(release.item, place, signal).then((taken) => {
      if (!taken) return;
      entries.set(release.number, { ...entry, day: taken.toISOString().slice(0, 10) });
      onFound(list());
    }));
  };
  // The service takes seconds per answer, so the history is walked in slices at once.
  const slice = Math.ceil(releases.length / WALKERS);
  const walk = async (start) => {
    const end = Math.min(releases.length, start + slice);
    for (let i = start; i < end;) {
      const tile = await getJson(`${WAYBACK}/mapserver/tilemap/${releases[i].number}/${DATE_ZOOM}/${Math.floor(y)}/${Math.floor(x)}`, signal);
      if (!tile.data?.[0]) return;
      const changed = releases.findIndex((r) => r.number === tile.select?.[0]);
      const at = changed >= i ? changed : i;
      add(releases[at]);
      i = at + 1;
    }
  };
  const walks = await Promise.allSettled(Array.from({ length: WALKERS }, (_, i) => walk(i * slice)));
  signal?.throwIfAborted();
  // A slice that failed only costs some dates; everything failing is an outage.
  const failed = walks.filter((w) => w.status === 'rejected');
  if (!entries.size && failed.length) throw failed[0].reason;
  const dated = Promise.all(lookups).then(() => {
    if (!signal?.aborted && !failed.length && list().some((e) => e.day)) {
      localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), entries: list() }));
    }
  });
  return { dated };
}

/**
 * The entries worth offering: one per photo. Releases that turn out to show the
 * same day are folded together, except any in `keep`, which are in use.
 */
export function distinctDates(entries, keep = []) {
  const days = new Set(entries.filter((e) => e.day && keep.includes(e.id)).map((e) => e.day));
  const shown = [];
  for (const entry of entries) {
    if (entry.day && !keep.includes(entry.id)) {
      if (days.has(entry.day)) continue;
      days.add(entry.day);
    }
    shown.push({ ...entry, label: entry.day || `published ${entry.published}` });
  }
  return shown.sort((a, b) => (b.day || b.published).localeCompare(a.day || a.published));
}

async function loadTile(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(String(response.status));
  return createImageBitmap(await response.blob());
}

/** Fetch and join the tiles around a place. */
export async function loadMosaic(source, place, span, { signal, onProgress } = {}) {
  // Coverage stops at different zoom levels in different places.
  let zoom = source.maxZoom;
  for (; zoom >= 10; zoom -= 1) {
    const { x, y } = tileAt(place.lat, place.lon, zoom);
    try { (await loadTile(fill(source.template, zoom, Math.floor(x), Math.floor(y)), signal)).close(); break; } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  if (zoom < 10) throw new Error('This source has no imagery here, or could not be reached.');
  const plan = mosaicPlan(place, span, zoom);
  const canvas = document.createElement('canvas');
  canvas.width = plan.columns * TILE;
  canvas.height = plan.rows * TILE;
  const context = canvas.getContext('2d');
  context.fillStyle = '#3a444c';
  context.fillRect(0, 0, canvas.width, canvas.height);
  const queue = Array.from({ length: plan.columns * plan.rows }, (_, i) => [i % plan.columns, Math.floor(i / plan.columns)]);
  const total = queue.length;
  let done = 0;
  let missing = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const [cx, cy] = queue.shift();
      try {
        const image = await loadTile(fill(source.template, plan.zoom, plan.x0 + cx, plan.y0 + cy), signal);
        context.drawImage(image, cx * TILE, cy * TILE, TILE, TILE);
        image.close();
      } catch (error) {
        if (signal?.aborted) throw error;
        missing += 1;
      }
      done += 1;
      onProgress?.(done / total);
    }
  }));
  if (missing > total / 2) throw new Error('Most of the picture could not be downloaded. Check the connection and try again.');
  return { canvas, plan, source, missing };
}
