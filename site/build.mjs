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
copyFileSync(root('dist/index.html'), site('demo/index.html'));
for (const zh of [false,true]) {
  const name = zh ? 'hecue-zh.png' : 'hecue.png';
  copyFileSync(root('docs/' + name), site(name));
  writeFileSync(site(zh ? 'zh/index.html' : 'index.html'), home(zh, version, replay));
}
console.log('Built English and Chinese pages with verified demo-sync output.');
