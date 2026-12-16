// Build only the public sample viewer, static assets and the example transcript.
// Never include arbitrary files from dist (which can contain local drafts).
import '../scripts/build-demo.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { home } from './home.mjs';

const root = path => new URL('../' + path, import.meta.url);
const site = path => root('dist/site/' + path);
const { version } = JSON.parse(readFileSync(root('package.json')));
const output = execFileSync(process.execPath, [fileURLToPath(root('src/cli.mjs')), 'demo-sync'], { encoding: 'utf8' });
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const replay = output.trim().split(/\r?\n\r?\n/).slice(1,3).map(block => {
  const [, call, ...results] = block.split(/\r?\n/);
  if (!call?.includes('MCP search_history')) throw new Error('Missing MCP example');
  const rows = results.map(row => {
    const [device, client, text] = row.split(' · ');
    if (!['Codex','Cursor'].includes(client) || !['Laptop','Desktop'].includes(device)) throw new Error('Unexpected sample');
    return { device, client, text: escape(text) };
  });
  return {call: escape(call), rows};
});
if (replay[0]?.rows.length !== 1 || replay[1]?.rows.length !== 2) throw new Error('Unexpected sync results');
for (const folder of ['demo', 'zh']) mkdirSync(site(folder), {recursive: true});
for (const file of ['devices.svg','home.css','tour.js']) copyFileSync(root('site/' + file), site(file));
copyFileSync(root('web/icon.svg'), site('icon.svg'));
// Shared search links all get the same public preview, independent of the query.
const viewer = readFileSync(root('dist/index.html'), 'utf8').replace('</head>', `
  <meta name="referrer" content="no-referrer">
  <link rel="canonical" href="https://minhechen.github.io/hecue/demo/">
  <meta property="og:title" content="Try Hecue — Search across Codex, Claude Code and Cursor">
  <meta property="og:type" content="website">
  <meta property="og:description" content="Look up a decision in nine sample chats and copy the original conversation. No install or sign-in.">
  <meta property="og:image" content="https://minhechen.github.io/hecue/hecue.png">
  <meta name="twitter:card" content="summary_large_image">
</head>`);
writeFileSync(site('demo/index.html'), viewer);
for (const zh of [false,true]) {
  const name = zh ? 'hecue-zh.png' : 'hecue.png';
  copyFileSync(root('docs/' + name), site(name));
  writeFileSync(site(zh ? 'zh/index.html' : 'index.html'), home(zh, version, replay));
}
console.log('Built English and Chinese pages with verified demo-sync output.');
