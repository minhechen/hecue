// Only loaded by --hecue-smoke in a hidden window using a newly created home.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { openStore } from '../src/store.mjs';
import { createPairing } from '../src/pairing.mjs';
import { enableRestore } from './restore.mjs';

// Exercise the bundled bridge UI without ever dialing its displayed hostname.
const testBridge = process.env.HECUE_TEST_BRIDGE;
const freeBridge = 'wss://smoke.test.workers.dev';
let attempts = 0;
class LocalWebSocket {
  constructor(url) {
    attempts++;
    const { origin, pathname } = new URL(url);
    if (origin !== freeBridge) throw new Error('Unexpected bridge');
    // Fail the first join after returning to the renderer, as a real DNS
    // failure would. Retrying must reuse the scanned invitation.
    if (attempts === 2) return new WebSocket(testBridge + '/missing');
    return new WebSocket(testBridge + pathname);
  }
}
if (testBridge && !/^ws:\/\/127\.0\.0\.1:\d{1,5}$/.test(testBridge)) throw new Error('Local test bridge required');
export const pairing = {
  address:'127.0.0.1',
  ...(testBridge ? { freeBridge, WebSocketClient:LocalWebSocket } : { bridge:null }),
};

// Never read or change the user's OS login settings during smoke tests.
let enabled = false;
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

function selectFreeBridge(host) {
  const $ = selector => document.querySelector(selector);
  if ($('#bridge-choice').hidden || !$('#bridge-own').checked || $('#worker-field').hidden ||
      $('#worker').value || $('#shared-option').hidden || $('#free-address').textContent !== host) {
    throw new Error('Expected self-hosted bridge by default');
  }
  $('#use-internet').click();
  if ($('#pair-error').hidden || document.activeElement !== $('#worker')) throw new Error('Missing address accepted');
  $('#worker').value = 'https://invalid.example/path';
  $('#use-internet').click();
}

export async function check(win, store, home, startup, reopen) {
  const mark = stage => writeFileSync(join(home, 'progress'), stage);
  const run = script => win.webContents.executeJavaScript(script);
  mark('renderer');
  await until(() => run("!location.hash && typeof require === 'undefined' && document.querySelector('#file').value !== ''"));
  mark('startup preload');
  await until(() => run("document.querySelectorAll('.start-at-login:enabled:not(:checked)').length === 2"));
  await until(() => run("document.querySelectorAll('.open-drive').length === 2 && !document.querySelector('#drive-dialog').open"));
  mark('first run pairing');
  await until(() => run("!document.querySelector('#quick-join').disabled && document.querySelector('#quick-join').checkVisibility()"));
  await run("document.querySelector('#quick-join').click()");
  await until(() => run("document.querySelector('#pair-dialog').open && document.querySelector('#pair-steps').checkVisibility() && document.querySelector('#choose-image').checkVisibility()"));
  await run("document.querySelector('#close-pair').click()");
  await until(() => run("!document.querySelector('#pair-dialog').open"));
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
    await peer.action('host', testBridge ? { mode:'internet', provider:'free' } : { mode:'direct' });
    await until(() => peer.status().state === 'hosting');
    await run('(' + scanFixture.toString() + ')(' + JSON.stringify(peer.status().qr) + ')');
    if (testBridge) {
      mark('Internet bridge selection');
      await until(() => run("!document.querySelector('#pair-internet').hidden"));
      await run('(' + selectFreeBridge.toString() + ')(' + JSON.stringify(new URL(freeBridge).host) + ')');
      await until(() => run(`!document.querySelector('#pair-internet').hidden &&
        !document.querySelector('#pair-error').hidden && document.activeElement === document.querySelector('#worker')`));
      await run("document.querySelector('#bridge-free').click()");
      await until(() => run(`document.querySelector('#bridge-free').checked &&
        document.querySelector('#worker-field').hidden && document.querySelector('#pair-error').hidden`));
      mark('Internet consent');
      if (attempts !== 1 || peer.status().state !== 'hosting') throw new Error('Unexpected connection before consent');
      await run("document.querySelector('#use-internet').click()");
      mark('Internet retry');
      await until(() => attempts === 2 && run(`!document.querySelector('#pair-internet').hidden &&
        !document.querySelector('#pair-error').hidden && document.querySelector('#bridge-free').checked &&
        !document.querySelector('#use-internet').disabled`));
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
    if (testBridge) {
      mark('Linked bridge');
      await until(() => run("!document.querySelector('#pair-linked').hidden && !document.querySelector('#link-bridge').hidden"));
      const host = await run("document.querySelector('#link-bridge bdi').textContent");
      if (host !== new URL(freeBridge).host) throw new Error('Incorrect linked bridge');
    }
    mark('background sync');
    if (!startup(true).enabled) throw new Error('Failed to enable mock login');
    win.destroy();
    other.add([{ session: 'test', text: 'Background message · 灯塔', role: 'user', nativeId: 'mock' }],
      { source: 'codex', project: 'Smoke' });
    await until(() => store.sessions({ q: 'background' }).total === 1);
    mark('reopen');
    win = await reopen();
    await until(() => run("document.querySelectorAll('.start-at-login:enabled:checked').length === 2"));
    mark('new arrival');
    await until(() => run("document.querySelector('#sync-live').checkVisibility() && document.querySelector('#latest-received').checkVisibility()"));
    await run("document.querySelector('#latest-received').click()");
    await until(() => run("document.querySelector('.thread article.arrival')?.textContent.includes('Background message')"));
    mark('restore preview');
    await run("document.querySelector('#open-restore').click()");
    await until(() => run("document.querySelector('#restore-panel').open"));
    if (!await run("document.querySelector('#restore-project').value === 'Smoke'")) throw new Error('Wrong restore project');
    await run(`document.querySelector('#restore-tool').value = 'claude';
      document.querySelector('#preview-restore').click()`);
    await until(() => run(`document.querySelector('#restore-remote').checked &&
      document.querySelector('#restore-text').textContent.includes('Background message') &&
      document.querySelector('#restore-config').textContent.includes('hecue restore claude')`));
    await run("document.querySelector('#restore-remote').click()");
    if (!await run("document.querySelector('#restore-result').hidden && !document.querySelector('#restore-text').textContent")) {
      throw new Error('Stale restore preview');
    }
    // The follow-up invocation must use this exact archive and a real rule.
    for (const source of ['codex','claude','cursor']) {
      mkdirSync(join(home,'.'+source), {recursive:true});
      enableRestore(store,{source,project:'Smoke',remoteOnly:true,folder:home,
        exe:process.execPath,file:join(home,'.'+source,source === 'claude' ? 'settings.json' : 'hooks.json')});
    }
    if (startup(false).enabled !== false) throw new Error('Failed to disable mock login');
    mark('passed');
  } finally {
    peer.close();
    other.close();
  }
}
