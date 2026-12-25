/**
 * Lends this PC's GPU to another copy of Skyforge.
 *
 * A second listener, off by default, answers only what a remote build needs and
 * only for builds that were sent to it. Everything else on this PC, including
 * its own models and this switch, stays reachable from this PC alone.
 */

import { createServer } from 'node:https';
import { readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, relative } from 'node:path';
import { readJson, writeJson } from '../multivideo/manifest.mjs';
import { DEFAULT_PORT, isKey, newKey, serverTls } from './link.mjs';

const ID = '[0-9a-f-]{36}';
const ALLOWED = [
  ['POST', /^\/api\/uploads$/],
  ['PATCH', new RegExp(`^/api/uploads/(${ID})$`)],
  ['DELETE', new RegExp(`^/api/uploads/(${ID})$`)],
  ['POST', new RegExp(`^/api/uploads/(${ID})/videos$`)],
  ['POST', /^\/api\/reconstruct$/],
  ['GET', new RegExp(`^/api/reconstruct/(${ID})$`)],
  ['GET', new RegExp(`^/api/reconstruct/(${ID})/log$`)],
  ['POST', new RegExp(`^/api/reconstruct/(${ID})/cancel$`)],
];

/** What a finished model needs on the PC that asked for it; not the workspace. */
async function bundleFiles(work) {
  const found = [];
  const walk = async (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) found.push({ path: relative(work, path).replace(/\\/g, '/'), bytes: (await stat(path)).size });
    }
  };
  for (const folder of ['products', 'manifests', 'sparse', join('dense', 'sparse')]) await walk(join(work, folder));
  if (existsSync(join(work, 'sparse_points.ply'))) found.push({ path: 'sparse_points.ply', bytes: (await stat(join(work, 'sparse_points.ply'))).size });
  return found;
}

export const lanAddresses = () => Object.values(networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);

/**
 * @param {object} o
 * @param {Function} o.dispatch   the app's own request handler, past its local-only check
 * @param {Function} o.hello      async, what to tell the other side about this PC
 * @param {Function} o.prepare    async (work), run before a finished job is listed
 */
export function createShare({ root, jobs, dispatch, hello, prepare, send, streamFile }) {
  const path = join(root, 'share.json');
  let server = null;
  let settings = { on: false, key: null, port: DEFAULT_PORT };
  let problem = null;
  const uploadsHere = new Set();

  async function lentJob(id) {
    const live = jobs.get(id);
    if (live) return live.shared ? { status: live.status } : null;
    const record = await readJson(join(root, id, 'job.json'));
    // Still "processing" on disk but not in memory: this PC restarted meanwhile.
    return record?.shared ? { status: record.status === 'processing' ? 'error' : record.status } : null;
  }

  async function answer(request, response) {
    const url = new URL(request.url, 'https://skyforge.invalid');
    const say = (status, body) => send(response, status, body);
    if (request.method === 'GET' && url.pathname === '/hello') return say(200, await hello());

    const own = new RegExp(`^/jobs/(${ID})(/files|/file)?$`).exec(url.pathname);
    if (own) {
      const [, id, part] = own;
      const job = await lentJob(id);
      if (!job) return say(404, { error: 'That build is not on this PC.' });
      if (job.status === 'processing') return say(409, { error: 'That build is still running.' });
      const work = join(root, id);
      if (request.method === 'DELETE' && !part) {
        jobs.delete(id);
        await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
        return say(200, { id, removed: true });
      }
      if (request.method !== 'GET' || !part) return say(404, { error: 'Not found.' });
      if (part === '/files') { await prepare(work).catch(() => {}); return say(200, { files: await bundleFiles(work) }); }
      // Only names from the list this PC made, so no path can lead elsewhere.
      const wanted = (await bundleFiles(work)).find((f) => f.path === url.searchParams.get('path'));
      return wanted ? streamFile(response, join(work, wanted.path), 'application/octet-stream', request) : say(404, { error: 'Not found.' });
    }

    const rule = ALLOWED.find(([method, pattern]) => method === request.method && pattern.test(url.pathname));
    if (!rule) return say(404, { error: 'Not found.' });
    const id = rule[1].exec(url.pathname)[1];
    if (id && url.pathname.startsWith('/api/uploads/') && !uploadsHere.has(id)) return say(404, { error: 'Not found.' });
    if (id && url.pathname.startsWith('/api/reconstruct/') && !(await lentJob(id))) return say(404, { error: 'That build is not on this PC.' });
    return dispatch(request, response, { shared: true, onUpload: (upload) => uploadsHere.add(upload), mayUse: (upload) => uploadsHere.has(upload) });
  }

  async function listen() {
    problem = null;
    const next = createServer(serverTls(settings.key), (request, response) => answer(request, response).catch((error) => {
      if (response.headersSent) response.destroy();
      else send(response, error.status || 500, { error: error.message });
    }));
    next.requestTimeout = 0; // a long video over a slow line
    next.on('tlsClientError', () => {}); // a wrong key or a port scan
    await new Promise((resolve, reject) => { next.once('error', reject); next.listen(settings.port, '0.0.0.0', resolve); });
    next.on('error', () => {});
    server = next;
  }
  async function close() {
    const old = server;
    server = null;
    if (!old) return;
    await new Promise((resolve) => { old.close(resolve); old.closeAllConnections(); });
  }

  const view = () => ({ on: Boolean(server), port: settings.port, key: settings.on ? settings.key : null, addresses: lanAddresses(), problem });
  return {
    view,
    /** Sharing survives a restart, as a rented PC may reboot on its own. */
    async restore() {
      settings = { ...settings, ...(await readJson(path)) };
      if (settings.on && isKey(settings.key)) await listen().catch((error) => { problem = error.message; });
    },
    async change({ on, port, renew }) {
      const chosen = Number(port);
      if (port != null && !(Number.isInteger(chosen) && chosen >= 1024 && chosen <= 65535)) throw Object.assign(new Error('Use a port from 1024 to 65535.'), { status: 400 });
      settings = { on: Boolean(on), port: chosen || settings.port, key: renew || !isKey(settings.key) ? newKey() : settings.key };
      await close();
      if (settings.on) {
        try { await listen(); } catch (error) {
          settings.on = false;
          problem = error.code === 'EADDRINUSE' ? `Port ${settings.port} is used by another program. Choose another one.` : error.message;
        }
      }
      await writeJson(path, settings);
      return view();
    },
    close,
  };
}
