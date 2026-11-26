import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { networkInterfaces } from 'node:os';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT || 5173);
// 127.0.0.1 by default. Set HOST=0.0.0.0 (or use share.bat) to serve the LAN.
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

/* Hosts this proxy will talk to. Suffix match, so i.redd.it matches redd.it. */
const ALLOW = [
  'reddit.com',
  'redd.it',
  'redditmedia.com',
  'redgifs.com',
  'twimg.com',
  'twitter.com',
  'x.com',
  'imgur.com',
  'giphy.com',
  'gfycat.com',
  'photon-reddit.com',
];

function hostAllowed(hostname) {
  const h = String(hostname || '').toLowerCase();
  return ALLOW.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*' });
  res.end(body);
}

function safePath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean.includes('\0')) return null;
  const rel = normalize(clean).replace(/^(\.\.[/\\])+/, '');
  const full = resolve(join(ROOT, rel === '/' || rel === '\\' ? 'index.html' : rel));
  if (full !== ROOT && !full.startsWith(ROOT + '\\') && !full.startsWith(ROOT + '/')) return null;
  return full;
}

async function serveStatic(req, res, pathname) {
  let full = safePath(pathname);
  if (!full) return send(res, 403, 'forbidden');

  let info = await stat(full).catch(() => null);
  if (info?.isDirectory()) {
    full = join(full, 'index.html');
    info = await stat(full).catch(() => null);
  }
  if (!info?.isFile()) return send(res, 404, 'not found');

  const body = await readFile(full);
  res.writeHead(200, {
    'content-type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-cache',
  });
  res.end(body);
}

async function proxyRequest(req, res, url, mode) {
  const target = url.searchParams.get('url');
  if (!target) return send(res, 400, 'missing url');

  let targetUrl;
  try {
    targetUrl = new URL(target);
  } catch {
    return send(res, 400, 'bad url');
  }
  if (!/^https?:$/.test(targetUrl.protocol)) return send(res, 400, 'bad protocol');
  if (!hostAllowed(targetUrl.hostname)) return send(res, 403, 'host not allowed');

  const headers = {
    'user-agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
    accept: mode === 'media' ? '*/*' : 'application/json, text/plain, */*',
    'accept-language': 'en-US,en;q=0.9',
  };

  if (/reddit\.com$|redd\.it$/.test(targetUrl.hostname)) {
    headers.cookie = 'over18=1';
  }
  if (/redgifs\.com$/.test(targetUrl.hostname)) {
    headers.referer = 'https://www.redgifs.com/';
    headers.origin = 'https://www.redgifs.com';
  }
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  if (mode === 'media' && req.headers.range) headers.range = req.headers.range;

  let upstream;
  try {
    upstream = await fetch(targetUrl, { headers, redirect: 'follow' });
  } catch (e) {
    return send(res, 502, `upstream failed: ${e.message}`);
  }

  if (mode === 'media') {
    const out = {
      'content-type': upstream.headers.get('content-type') || 'application/octet-stream',
      'accept-ranges': upstream.headers.get('accept-ranges') || 'bytes',
      'cache-control': 'public, max-age=3600',
      'access-control-allow-origin': '*',
    };
    const len = upstream.headers.get('content-length');
    const range = upstream.headers.get('content-range');
    if (len) out['content-length'] = len;
    if (range) out['content-range'] = range;

    res.writeHead(upstream.status, out);
    if (!upstream.body) return res.end();
    Readable.fromWeb(upstream.body).pipe(res);
    return;
  }

  if (!upstream.ok) return send(res, upstream.status, `upstream ${upstream.status}`);
  const text = await upstream.text();
  res.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  res.end(text);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || HOST}`);
    if (url.pathname === '/health') {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ server: 'wall', version: 1 }));
      return;
    }
    if (url.pathname === '/proxy') return await proxyRequest(req, res, url, 'json');
    if (url.pathname === '/media') return await proxyRequest(req, res, url, 'media');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
    return await serveStatic(req, res, url.pathname);
  } catch (e) {
    send(res, 500, `server error: ${e.message}`);
  }
});

function interfaceScore(name) {
  const n = String(name).toLowerCase();
  if (/wi-?fi|wlan|wireless|ethernet|^eth|^en\d/.test(n)) return 0;
  if (/vethernet|virtual|vmware|hyper-v|loopback|bluetooth/.test(n)) return 2;
  return 1; // VPN and everything else in the middle
}

function lanAddresses() {
  if (HOST !== '0.0.0.0') return [{ name: 'local', url: `http://${HOST}:${PORT}` }];

  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        out.push({ name, url: `http://${iface.address}:${PORT}` });
      }
    }
  }
  out.sort((a, b) => interfaceScore(a.name) - interfaceScore(b.name) || a.name.localeCompare(b.name));
  return out.length ? out : [{ name: 'local', url: `http://127.0.0.1:${PORT}` }];
}

server.listen(PORT, HOST, () => {
  const addresses = lanAddresses();
  console.log('\n  wall');
  for (const [i, a] of addresses.entries()) {
    const tag = i === 0 && HOST === '0.0.0.0' ? '   <- phone' : '';
    console.log(`    ${a.url.padEnd(28)} ${a.name}${tag}`);
  }
  console.log('');
  if (HOST === '0.0.0.0') {
    console.log('  open to this network | proxy is host-allowlisted | ctrl+c to stop\n');
  } else {
    console.log('  this machine only | run share.bat to serve the network | ctrl+c to stop\n');
  }
});
