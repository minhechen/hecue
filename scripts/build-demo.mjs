// Run with Node 22.13+ to build a single file that also works over file://.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { demoStore } from '../src/demo.mjs';

function sampleData() {
  const store = demoStore();
  try {
    const status = store.status();
    const chats = [];
    while (chats.length < status.sessions) {
      const { sessions } = store.sessions({ offset: chats.length });
      for (const { id } of sessions) chats.push(store.conversation(id));
    }
    return JSON.stringify({ status, chats }).replaceAll('<', '\\u003c');
  } finally {
    store.close();
  }
}

const asset = name => readFileSync(new URL('../web/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const hash = text => "'sha256-" + createHash('sha256').update(text).digest('base64') + "'";
const css = asset('style.css');
const script = asset('app.js');
const logo = 'data:image/svg+xml;base64,' + Buffer.from(asset('icon.svg')).toString('base64');
const policy = [
  "default-src 'none'", "base-uri 'none'", "form-action 'none'",
  'img-src data:', 'script-src ' + hash(script), 'style-src ' + hash(css)
].join('; ');

const html = asset('index.html')
  .replace('<title>Hecue</title>', `<title>Hecue · Interactive demo</title>
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta http-equiv="x-dns-prefetch-control" content="off">
  <meta name="description" content="Search sample Codex, Claude Code and Cursor conversations offline. Filter by project and device, then copy the context.">`)
  .replaceAll('/icon.svg', logo)
  .replace('<link rel="stylesheet" href="/style.css">', () => '<style>' + css + '</style>')
  .replace('<script src="/app.js" defer></script>', '')
  .replace('<button class="icon-button" id="refresh"', `<button hidden class="icon-button" id="share-search" data-label="shareSearch" data-icon="link"><span data-text="shareSearch"></span></button>
      <a class="source-link" href="https://github.com/minhechen/hecue" target="_blank" rel="noreferrer">GitHub ↗</a>
      <button hidden class="icon-button" id="refresh"`)
  .replace('</body>', () => `<script id="hecue-samples" type="application/json">${sampleData()}</script>
  <script>${script}</script>
</body>`);

if (/(?:src|href)="\//.test(html)) throw new Error('A local asset is missing from the standalone demo.');
const dist = new URL('../dist/', import.meta.url);
mkdirSync(dist, { recursive: true });
writeFileSync(new URL('index.html', dist), html);
console.log('Built dist/index.html with synthetic conversations only.');
