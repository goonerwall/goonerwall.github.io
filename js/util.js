export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const child of children.flat(3)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export const rand = (a, b) => a + Math.random() * (b - a);
export const jitter = (ms, pct = 0.25) => ms * (1 + (Math.random() * 2 - 1) * pct);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/**
 * Whether this page is being served by server.mjs, and therefore whether the
 * /proxy and /media routes exist. Probed once at boot with /health so the same
 * build works on localhost, on a LAN address, and on a static host.
 */
let serverReady = null;

export function hasServer() {
  return serverReady === true;
}

export async function detectServer() {
  if (serverReady !== null) return serverReady;
  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout
      ? AbortSignal.timeout(2500)
      : undefined;
    const r = await fetch('/health', { cache: 'no-store', signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const json = await r.json();
    serverReady = json?.server === 'wall';
  } catch {
    serverReady = false;
  }
  return serverReady;
}

export function decodeEntities(s = '') {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'");
}

export function proxied(url, route = 'proxy') {
  return `/${route}?url=${encodeURIComponent(url)}`;
}

/**
 * JSON getter. Tries direct; on CORS/network failure falls back to the local
 * server's proxy (only present when served by server.mjs).
 */
/* Hosts whose CORS policy makes direct browser access pointless. RedGifs also
 * binds its temporary token to the requesting client, so the auth call and the
 * search have to leave through the same door. */
const PROXY_ONLY = ['redgifs.com', 'twimg.com'];

function proxyOnly(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return PROXY_ONLY.some((s) => host === s || host.endsWith(`.${s}`));
  } catch {
    return false;
  }
}

export async function getJSON(url, { headers } = {}) {
  if (hasServer() && proxyOnly(url)) {
    const r = await fetch(proxied(url), { headers: headers || {} });
    if (r.ok) return await r.json();
    throw new Error(`proxy ${r.status}`);
  }

  const opts = { credentials: 'omit', headers: headers || {} };
  let directErr;
  try {
    const r = await fetch(url, opts);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    directErr = e;
  }
  if (hasServer()) {
    const r = await fetch(proxied(url), { headers: headers || {} });
    if (r.ok) return await r.json();
    throw new Error(`${directErr.message} (proxy ${r.status})`);
  }
  throw directErr;
}

/** Resolve a media item to a usable src, routing hotlink-protected hosts
 *  through the local /media proxy when available. */
export function srcOf(item) {
  if (!item) return '';
  if (item.object) return item.url;
  if (item.proxy && hasServer()) return proxied(item.url, 'media');
  return item.url;
}

export const errText = (e) => (e && (e.message || String(e))) || 'unknown error';

export const IMAGE_RE = /\.(jpe?g|png|gif|webp|avif|bmp)(\?|#|$)/i;
export const VIDEO_RE = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;

export function kindFromUrl(url) {
  if (VIDEO_RE.test(url)) return 'video';
  if (IMAGE_RE.test(url)) return 'image';
  return null;
}
