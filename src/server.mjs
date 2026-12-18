import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import manifest from '../package.json' with { type: 'json' };
import { createManagement } from './management.mjs';
import { buildViewer } from '../scripts/viewer.mjs';

const files = new Map(Object.entries({
  '/': 'text/html', '/app.js': 'text/javascript', '/style.css': 'text/css', '/icon.svg': 'image/svg+xml',
  '/connect.js': 'text/javascript', '/resume.js': 'text/javascript', '/jsQR.js': 'text/javascript',
}).map(([path, type]) => [path, [type, readFileSync(new URL('../web' + (path === '/' ? '/index.html' : path), import.meta.url))]]));

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Only "setup" supplies a fresh capability. "serve" and "demo" are read-only.
export function createDashboard(store, { token, home, customHome = false, pairing } = {}) {
  if (token !== undefined && (typeof token !== 'string' || !/^[\w-]{43}$/.test(token))) {
    throw new Error('Invalid setup token');
  }
  const manage = token && createManagement(store, { home, pairing });
  // A one-off npx run leaves no global hecue executable in the next shell.
  const runner = process.env.npm_command === 'exec' ? 'npx --yes github:minhechen/hecue#v' + manifest.version
    : process.env.npm_package_name === 'hecue' && process.env.npm_lifecycle_event === 'setup' ? 'node src/cli.mjs'
    : 'hecue';
  const html = files.get('/')[1].toString()
    .replace('hecue keygen', runner + ' keygen')
    .replace('hecue sync', runner + ' sync')
    .replace('--watch</code>', (customHome ? '--home "/path/to/local-archive" ' : '') + '--watch</code>');
  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Permissions-Policy', (manage ? 'camera=(self)' : 'camera=()') + ', microphone=(), geolocation=()');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    function send(status, value, type = 'application/json') {
      res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
      res.end(type === 'application/json' ? JSON.stringify(value) : value);
    }
    const host = req.headers.host;
    const port = req.socket.localPort;
    const origin = 'http://' + host;
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host) ||
        (req.headers.origin && req.headers.origin !== origin) ||
        req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'forbidden' });
    const post = req.method === 'POST';
    if (req.method !== 'GET' && !(manage && post)) return send(405, { error: 'Read only' });
    try {
      const { pathname, searchParams } = new URL(req.url, origin);
      const file = files.get(pathname);
      if (!post && file) return send(200, pathname === '/' ? html : file[1], file[0]);
      if (!post && manage && pathname === '/demo') {
        const { html, policy } = buildViewer();
        res.setHeader('Content-Security-Policy', policy + "; frame-ancestors 'none'");
        return send(200, html, 'text/html');
      }
      if (manage && req.headers['x-hecue-token'] !== token) {
        if (!post && pathname === '/api/status') return send(200, {
          management: false, needsToken: true, devices: [], sources: [], projects: [], sessions: 0, messages: 0,
        });
        if (!post && pathname === '/api/sessions') return send(200, { sessions: [], total: 0 });
        return send(403, { error: 'forbidden' });
      }
      if (post) {
        if (req.headers.origin !== origin) return send(403, { error: 'forbidden' });
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(415, { error: 'invalid' });
        if (Number(req.headers['content-length']) > 4096) return send(413, { error: 'invalid' });
        return send(200, await manage.post(pathname, await readBody(req)));
      }
      if (pathname === '/api/status') {
        const status = store.status();
        return send(200, manage ? { ...status, ...manage.status(), demo: false, management: true } : { ...status, management: false });
      }
      if (manage && pathname === '/api/setup') return send(200, manage.discover());
      if (manage && pathname === '/api/pair') return send(200, manage.pair());
      if (pathname === '/api/sessions') return send(200, store.sessions(Object.fromEntries(searchParams)));
      const match = /^\/api\/sessions\/([0-9a-f]{64})$/.exec(pathname);
      if (match) {
        const data = store.conversation(match[1]);
        if (data) return send(200, data);
      }
      send(404, { error: 'Not found' });
    } catch (error) {
      // Never send raw parser errors, filesystem paths or transcript fragments.
      if (error.code === 'STALE') return send(409, { error: 'stale' });
      send(400, { error: post ? 'invalid' : 'Could not load results. Check your search.' });
    }
  });
  if (manage) {
    server.once('close',manage.close);
    server.once('error',manage.close);
  }
  return server;
}
