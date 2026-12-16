// Only loaded by --hecue-smoke in a hidden window using a newly created home.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openStore } from '../src/store.mjs';
import { createPairing } from '../src/pairing.mjs';

export function prepare(home) {
  const dir = join(home, '.codex', 'sessions', '2026', '12', '16');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'rollout-desktop.jsonl'), JSON.stringify({
    type: 'event_msg', payload: { type: 'user_message', message: 'Hecue desktop smoke' },
  }));
}

async function until(ready) {
  for (let i = 0; i < 200; i++) {
    if (await ready()) return;
    await sleep(50);
  }
  throw new Error('Desktop check timed out');
}

// Run inside the hidden, sandboxed renderer with a generated invitation.
async function scanFixture(qr) {
  document.querySelector('#quick-actions .connect-action').click();
  document.querySelector('#join-pair').click();
  const image = new Image();
  image.src = qr;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 320;
  canvas.getContext('2d').drawImage(image, 0, 0, 320, 320);
  const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const transfer = new DataTransfer();
  transfer.items.add(new File([png], 'fixture.png', { type: 'image/png' }));
  const input = document.querySelector('#qr-file');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
}

export async function check(win, store, home) {
  const mark = stage => writeFileSync(join(home, 'progress'), stage);
  const run = script => win.webContents.executeJavaScript(script);
  mark('renderer');
  await until(() => run("!location.hash && typeof require === 'undefined' && document.querySelector('#file').value !== ''"));
  mark('preview');
  await run("document.querySelector('#preview-file').click()");
  await until(() => run("!document.querySelector('#import-file').hidden"));
  mark('import');
  await run("document.querySelector('#import-file').click()");
  await until(() => store.sessions({ q: 'desktop' }).total === 1);
  mark('QR pairing');
  await until(() => run("!document.querySelector('#quick-actions').hidden"));
  const other = openStore();
  const peer = createPairing(other, { address: '127.0.0.1' });
  try {
    const { qr } = await peer.action('host', {});
    await run('(' + scanFixture.toString() + ')(' + JSON.stringify(qr) + ')');
    await until(() => peer.status().state === 'verify' && run("!document.querySelector('#confirm-pair').hidden"));
    const { verification } = peer.status();
    const code = await run("document.querySelector('#verify-code').textContent");
    if (!verification || verification !== code) throw new Error('Verification failed');
    mark('sync');
    await peer.action('confirm', { verification });
    await run("document.querySelector('#confirm-pair').click()");
    await until(() => peer.status().state === 'connected' && peer.status().lastSync && store.status().lastSync);
    if (other.sessions({ q: 'desktop' }).total !== 1) throw new Error('Missing synced fixture');
    mark('passed');
  } finally {
    peer.close();
    other.close();
  }
}
