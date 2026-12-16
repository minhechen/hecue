// Only loaded by --hecue-smoke in a hidden window using a newly created home.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openStore } from '../src/store.mjs';
import { createPairing } from '../src/pairing.mjs';

// Never read or change the user's OS login settings during smoke tests.
let enabled = false;
export const pairing = { address:'127.0.0.1', bridge:process.env.HECUE_TEST_BRIDGE || null };
if (pairing.bridge && !/^ws:\/\/127\.0\.0\.1:\d{1,5}$/.test(pairing.bridge)) throw new Error('Local test bridge required');
export const login = {
  setLoginItemSettings({ openAtLogin }) { enabled = openAtLogin; },
  getLoginItemSettings() {
    return { openAtLogin: enabled, launchItems: enabled ? [{ name: 'Hecue', scope: 'user', enabled }] : [] };
  },
};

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

export async function check(win, store, home, startup, reopen) {
  const mark = stage => writeFileSync(join(home, 'progress'), stage);
  const run = script => win.webContents.executeJavaScript(script);
  mark('renderer');
  await until(() => run("!location.hash && typeof require === 'undefined' && document.querySelector('#file').value !== ''"));
  mark('startup preload');
  await until(() => run("document.querySelectorAll('.start-at-login:enabled:not(:checked)').length === 2"));
  await until(() => run("document.querySelectorAll('.open-drive').length === 2 && !document.querySelector('#drive-dialog').open"));
  mark('preview');
  await run("document.querySelector('#preview-file').click()");
  await until(() => run("!document.querySelector('#import-file').hidden"));
  mark('import');
  await run("document.querySelector('#import-file').click()");
  await until(() => store.sessions({ q: 'desktop' }).total === 1);
  mark('QR pairing');
  await until(() => run("!document.querySelector('#quick-actions').hidden"));
  const other = openStore(':memory:');
  const peer = createPairing(other, pairing);
  try {
    await peer.action('host', { mode:pairing.bridge ? 'internet' : 'direct' });
    await until(() => peer.status().state === 'hosting');
    await run('(' + scanFixture.toString() + ')(' + JSON.stringify(peer.status().qr) + ')');
    if (pairing.bridge) {
      mark('Internet consent');
      await until(() => run("!document.querySelector('#pair-internet').hidden"));
      if (peer.status().state !== 'hosting') throw new Error('Unexpected connection before consent');
      await run("document.querySelector('#use-internet').click()");
    }
    await until(() => peer.status().state === 'verify' && run("!document.querySelector('#confirm-pair').hidden"));
    const { verification } = peer.status();
    const code = await run("document.querySelector('#verify-code').textContent");
    if (!verification || verification !== code) throw new Error('Verification failed');
    mark('sync');
    await peer.action('confirm', { verification });
    await run("document.querySelector('#confirm-pair').click()");
    await until(() => peer.status().state === 'connected' && peer.status().lastSync && store.status().lastSync);
    if (other.sessions({ q: 'desktop' }).total !== 1) throw new Error('Missing synced fixture');
    mark('background sync');
    if (!startup(true).enabled) throw new Error('Failed to enable mock login');
    win.destroy();
    other.add([{ session: 'test', text: 'Background message', role: 'user', nativeId: 'mock' }],
      { source: 'codex', project: 'Smoke' });
    await until(() => store.sessions({ q: 'background' }).total === 1);
    mark('reopen');
    win = await reopen();
    await until(() => run("document.querySelectorAll('.start-at-login:enabled:checked').length === 2"));
    if (startup(false).enabled !== false) throw new Error('Failed to disable mock login');
    mark('passed');
  } finally {
    peer.close();
    other.close();
  }
}
