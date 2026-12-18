// Run explicitly from the complete Hecue project, outside the standalone
// Cloudflare template. No local Hecue archive, user messages or OS settings.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import manifest from '../package.json' with { type:'json' };
import { openStore } from '../src/store.mjs';
import { restoreHook } from '../src/restore-hook.mjs';
import { createPairing } from '../src/pairing.mjs';
import { bridgeOrigin } from '../src/internet.mjs';

const bridge = bridgeOrigin(process.argv[2]);
assert.ok(bridge, 'Pass a wss:// bridge origin or ws://127.0.0.1:PORT.');
const bundled = bridge === manifest.hecueBridge;
const provider = bundled ? 'free' : 'fixed';
const [one, two] = [openStore(':memory:'), openStore(':memory:')];
const open = store => createPairing(store,{ bridge:bundled ? undefined : bridge, retryMs:450 });
const a = open(one);
let b = open(two);
let stage = 'host connection';
async function until(ready) {
  const end = Date.now() + 30000;
  while (!ready()) {
    for (const device of [a,b]) {
      if (device.status().state === 'error') throw new Error('Pairing failed: ' + device.status().error);
    }
    if (Date.now() > end) throw new Error('Timed out waiting for sync.');
    await sleep(20);
  }
}
try {
  const mode = 'internet';
  const started = performance.now();
  one.add([{ role:'user', text:'How can I find the fjord route?', session:'demo' }], { source:'codex', project:'Example' });
  if (bundled) {
    for (const device of [a,b]) {
      assert.equal(device.status().bridge,null);
      assert.equal(device.status().freeBridge,new URL(bridge).host);
    }
  }
  await a.action('host',{mode,provider});
  await until(() => a.status().state === 'hosting');
  stage = 'join and verification';
  await b.action('join',{mode,provider,code:a.status().code});
  await until(() => [a,b].every(d => d.status().state === 'verify'));
  const { verification } = a.status();
  assert.equal(verification,b.status().verification);
  stage = 'first sync';
  await a.action('confirm',{verification});
  assert.equal(two.status().messages,0);
  await b.action('confirm',{verification});
  await until(() => a.status().lastSync && b.status().lastSync && two.sessions({q:'fjord'}).total);
  const duration = Math.round(performance.now()-started);
  console.log('First verified sync and search in ' + duration + ' ms');
  stage = 'new session on second computer';
  const resume = project => restoreHook(two,'claude',{
    hook_event_name:'SessionStart',source:'startup',session_id:'new-chat',
  },{project,remoteOnly:true});
  assert.match(resume('Example').hookSpecificOutput.additionalContext,/fjord/);
  assert.equal(resume('Other'),null);
  stage = 'disconnect';
  b.close();
  await until(() => a.status().state === 'offline');
  const selector = { id:two.sessions({q:'fjord'}).sessions[0].id };
  two.deleteSelection(selector,two.previewDeletion(selector).fingerprint);
  assert.equal(resume('Example'),null);
  two.add([{role:'user',text:'Lighthouse ' + 'abc'.repeat(45000),session:'next'}],{source:'cursor',project:'Example'});
  stage = 'reconnect and offline sync';
  b = open(two);
  await until(() => one.sessions({q:'Lighthouse'}).total && !one.sessions({q:'fjord'}).total && !two.status().sync.pending);
  await a.action('forget',{});
  await b.action('forget',{});
  console.log('Verified offline changes, large message, deletion and disconnect.');
  if (process.env.GITHUB_ACTIONS) {
    console.log('::notice::Verified ' + provider + ' bridge. First sync and search in ' + duration +
      ' ms. New chat context, project isolation, reconnect, large message, deletion and disconnect passed.');
  }
} catch (error) {
  if (process.env.GITHUB_ACTIONS) console.error('::error::Worker verification failed during ' + stage);
  throw error;
} finally {
  a.close(); b.close();
  one.close(); two.close();
}
