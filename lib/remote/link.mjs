/**
 * The encrypted line between two copies of Skyforge.
 *
 * Both ends know one random 256-bit key and TLS proves it to each other
 * (TLS-PSK), so there is no certificate to buy, install or click past, and a
 * machine without the key cannot even open the connection.
 */

import { randomBytes } from 'node:crypto';
import { request as httpsRequest } from 'node:https';

export const DEFAULT_PORT = 8788;
const IDENTITY = 'skyforge';
// Only suites that need the key. No certificate can ever stand in for it.
const TLS = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' };

export const newKey = () => randomBytes(32).toString('base64url');
export const isKey = (key) => /^[A-Za-z0-9_-]{43}$/.test(key || '');

export const serverTls = (key) => ({
  ...TLS,
  handshakeTimeout: 15_000,
  pskCallback: (_socket, identity) => (identity === IDENTITY ? Buffer.from(key, 'base64url') : null),
});

/** "host", "host:port" or a pasted web address, as {host, port}. */
export function parseAddress(text) {
  const bare = String(text || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  const [, host, port] = /^([A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::(\d{1,5}))?$/.exec(bare) || [];
  if (!host || Number(port) > 65535) throw Object.assign(new Error('Enter the address like 203.0.113.7:8788.'), { status: 400 });
  return { host: host.replace(/^\[|\]$/g, ''), port: Number(port) || DEFAULT_PORT };
}

/** Says what a failed connection means to the person who typed the address. */
export function explain(error) {
  const code = error.code || '';
  if (code === 'ECONNREFUSED') return 'That machine answered, but Skyforge is not sharing its GPU there. Open Skyforge on it and switch sharing on.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'That address was not found. Check it for typing mistakes.';
  if (['ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) return 'No answer from that address. Open the port in the rental company\'s settings and in Windows Firewall on the rented PC.';
  if (/SSL|TLS|EPROTO/i.test(`${code} ${error.message}`) || code === 'ECONNRESET') return 'The connection was refused. Copy the key from the rented PC again.';
  return error.message;
}

/**
 * One request to the sharing PC. Resolves with the response stream; a status of
 * 400 or more is thrown with the message the other side gave.
 */
export function ask({ address, key }, path, { method = 'GET', headers = {}, body = null, stream = null, timeout = 30_000, onRequest = null } = {}) {
  const { host, port } = parseAddress(address);
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const request = httpsRequest({
      host, port, path, method, agent: false, ...TLS,
      pskCallback: () => ({ psk: Buffer.from(key, 'base64url'), identity: IDENTITY }),
      checkServerIdentity: () => undefined,
      headers: { ...headers, ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}) },
    }, async (response) => {
      if (response.statusCode < 400) { resolve(response); return; }
      const answer = await readJsonFrom(response).catch(() => ({}));
      reject(Object.assign(new Error(answer.error || `The other PC answered ${response.statusCode}.`), { status: response.statusCode }));
    });
    // Counts silence, not total time, so long transfers are fine.
    request.setTimeout(timeout, () => request.destroy(Object.assign(new Error('The other PC stopped answering.'), { code: 'ETIMEDOUT' })));
    request.on('error', reject);
    onRequest?.(request);
    if (stream) {
      stream.on('error', (error) => request.destroy(error));
      stream.pipe(request);
    } else request.end(payload);
  });
}

export async function readJsonFrom(response) {
  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
export const askJson = async (link, path, options) => readJsonFrom(await ask(link, path, options));
