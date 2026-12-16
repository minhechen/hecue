// Build a single file that works over file://.
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildViewer } from './viewer.mjs';

const { html } = buildViewer();
const dist = new URL('../dist/', import.meta.url);
mkdirSync(dist, { recursive: true });
writeFileSync(new URL('index.html', dist), html);
console.log('Built dist/index.html with synthetic conversations only.');
