/**
 * Who may talk to the local service.
 *
 * It listens on this PC only, but every web page open in a browser on this PC
 * can reach it too. Without these checks any site could read the operator's
 * models, delete uploads or start jobs, so only Skyforge's own pages may.
 */

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** The reason a request is refused, or null. `lan`: HOST was set on purpose. */
export function refusal(headers, { lan = false } = {}) {
  const host = String(headers.host || '');
  // A hostile domain can be pointed at 127.0.0.1 (DNS rebinding); its name
  // still arrives in Host.
  if (!lan && !LOOPBACK.test(host)) return 'Unknown host.';
  const { origin } = headers;
  if (origin !== undefined) {
    let from = null;
    try { from = new URL(origin).host; } catch { /* "null" and junk */ }
    if (from !== host) return 'Requests from other sites are not allowed.';
  }
  // Images, videos and links carry no Origin, but browsers label them.
  const site = headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return 'Requests from other sites are not allowed.';
  return null;
}

/** Sent with every response. The viewer's decoders need WebAssembly and blobs. */
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' blob: 'wasm-unsafe-eval'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    // Satellite tiles, including a tile address the operator types in.
    "img-src 'self' data: blob: https:",
    "connect-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
};
