import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const files = new Map(Object.entries({
  '/': 'text/html', '/app.js': 'text/javascript', '/style.css': 'text/css', '/icon.svg': 'image/svg+xml'
}).map(([path, type]) => [path, [type, readFileSync(new URL('../web' + (path === '/' ? '/index.html' : path), import.meta.url))]]));

export function createDashboard(store) {
  return createServer((req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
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
    if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host) ||
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Local requests only' });
    if (req.method !== 'GET') return send(405, { error: 'Read only' });
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://' + host);
      const file = files.get(pathname);
      if (file) return send(200, file[1], file[0]);
      if (pathname === '/api/status') return send(200, store.status());
      if (pathname === '/api/sessions') return send(200, store.sessions(Object.fromEntries(searchParams)));
      const match = /^\/api\/sessions\/([0-9a-f]{64})$/.exec(pathname);
      if (match) {
        const data = store.conversation(match[1]);
        if (data) return send(200, data);
      }
      send(404, { error: 'Not found' });
    } catch {
      send(400, { error: 'Could not load results. Check your search.' });
    }
  });
}
