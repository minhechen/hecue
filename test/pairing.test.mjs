import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import qrcode from '../src/vendor/qrcode.mjs';
import { makeCode, readCode, privateAddress, qrImage } from '../src/pair-code.mjs';
import { createPairing } from '../src/pairing.mjs';
import { openStore } from '../src/store.mjs';

test('only private IPv4 endpoints fit in LAN codes, including leading zeros', () => {
  for (const address of ['10.0.0.1','10.255.255.2','172.16.0.1','172.31.254.2','192.168.255.254']) {
    for (const port of [49152,65535]) {
      const code = makeCode(address,port);
      assert.equal(code.length,14);
      assert.deepEqual(readCode(code.toLowerCase().replaceAll('-',' ')), { address, port, code });
    }
  }
  for (const address of ['127.0.0.1','192.167.0.1','172.15.1.1','172.32.0.1','::1','example.test','8.8.8.8']) {
    assert.equal(privateAddress(address), false);
    assert.throws(() => makeCode(address, 51234));
  }
  for (const bad of [null,0,'https://example.com','ZZZZ-ZZZZ-ZZZZ',makeCode('127.0.0.1',60000,true)]) {
    assert.equal(readCode(bad),null);
  }
});

test('the offline QR decoder reads a locally generated invitation', () => {
  const library = { window:{} };
  vm.runInNewContext(readFileSync(new URL('../web/jsQR.js',import.meta.url),'utf8'),library);
  const code = makeCode('192.168.0.1',50000);
  const qr = qrcode(0,'M');
  qr.addData(code,'Alphanumeric');
  qr.make();
  const modules = qr.getModuleCount();
  const size = (modules + 8) * 8;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y=0; y<modules*8; y++) for (let x=0; x<modules*8; x++) {
    if (!qr.isDark(y>>3,x>>3)) continue;
    const i = ((y+32)*size+x+32)*4;
    pixels.fill(0,i,i+3);
  }
  assert.equal((library.jsQR || library.window.jsQR)(pixels,size,size).data,code);
  assert.match(qrImage(code),/^data:image\/svg\+xml;base64,/);
});

async function until(condition, timeout = 7000) {
  const start = Date.now();
  while (!condition()) {
    assert.ok(Date.now()-start < timeout, 'Timed out waiting for device');
    await sleep(20);
  }
}
const prefs = { source:'codex', project:'Book' };
const first = { session:'one', role:'user', text:'Where are the charts?', nativeId:'first' };
function pair(t, opts={}) {
  const stores = [openStore(),openStore()];
  stores[0].set('device','Laptop');
  stores[1].set('device','Studio');
  const devices = [];
  function open(n) {
    devices[n]?.close();
    return devices[n] = createPairing(stores[n], { address:'127.0.0.1', retryMs:120, ...opts });
  }
  t.after(() => {
    for (const d of devices) d.close();
    for (const db of stores) db.close();
  });
  return { stores, devices, open, a:open(0), b:open(1) };
}
async function initiate(a,b) {
  const invite = await a.action('host',{});
  assert.equal(invite.state,'hosting');
  assert.ok(invite.qr);
  await b.action('join',{ code:invite.code });
  await until(() => [a,b].every(p => p.status().state === 'verify'));
  const { verification } = a.status();
  assert.match(verification,/^\d{6}$/);
  assert.equal(verification,b.status().verification);
  return { verification };
}
test('both people must verify before any data travels, then messages, deletions and restarts converge',async t => {
  const { stores:[left,right],a,b,open } = pair(t);
  left.add([first],prefs);
  const start = performance.now();
  const answer = await initiate(a,b);
  await assert.rejects(a.action('confirm',{ verification:'9999999' }));
  await a.action('confirm',answer);
  await sleep(60);
  assert.equal(a.status().state,'waiting');
  assert.equal(right.status().messages,0);
  assert.equal(b.status().peer,null);
  assert.equal(left.setting('directPairV1'),undefined);
  await b.action('confirm',answer);
  await until(() => right.sessions({q:'charts'}).total && a.status().lastSync && b.status().lastSync);
  t.diagnostic('Local verified pairing through first search took ' + Math.round(performance.now()-start) + ' ms');
  assert.equal(a.status().peer,'Studio');
  assert.equal(b.status().peer,'Laptop');
  assert.equal(left.status().sync.pending,0);
  assert.equal(left.status().sync.mode,'direct');
  assert.ok(!JSON.stringify(a.status()).includes('PRIVATE KEY'));
  right.add([{...first,session:'two',text:'cherry blossom'}],{ ...prefs,source:'claude' });
  await until(() => left.sessions({q:'cherry'}).total);
  b.close();
  await until(() => a.status().state === 'offline');
  const selector={id:left.sessions({q:'charts'}).sessions[0].id};
  left.deleteSelection(selector,left.previewDeletion(selector).fingerprint);
  assert.equal(right.sessions({q:'charts'}).total,1);
  const host = open(0), client = open(1);
  await until(() => host.status().state === 'connected' && right.sessions({q:'charts'}).total===0 && !left.status().sync.deletedPending);
  assert.equal(right.add([first],prefs),0);
  await client.action('forget',{});
  await until(() => host.status().state === 'offline');
  assert.equal(client.status().state,'idle');
  assert.equal(right.sessions({q:'cherry'}).total,1);
  assert.equal(right.setting('directPairV1'),'null');
  await host.action('forget',{});
  assert.equal(host.status().state,'idle');
});

test('cancelling a verified invitation revokes it on both devices',async t => {
  const { a,b,stores }=pair(t);
  const answer=await initiate(a,b);
  await a.action('cancel',{});
  await assert.rejects(a.action('confirm',answer));
  await until(()=>b.status().state==='error');
  assert.equal(stores[1].setting('directPairV1'),undefined);
  await assert.rejects(b.action('confirm',answer));
  assert.equal(stores[0].setting('directPairV1'),undefined);
  assert.equal((await a.action('join',{code:'invalid'})).error,'invalid');
});

test('an expired invitation cannot authorize a connection',async t => {
  // Expiration should never race the TLS handshake in the cancellation test.
  const { a,stores }=pair(t,{lifetime:1500});
  const invite = await a.action('host',{});
  assert.equal(invite.state,'hosting');
  await until(()=>a.status().error==='expired');
  assert.equal(a.status().code,undefined);
  await assert.rejects(a.action('confirm',{verification:'000000'}));
  assert.equal(stores[0].setting('directPairV1'),undefined);
});

test('forgetting a peer in a second local window revokes the first window too', async t => {
  const {stores:[left,right],a,b}=pair(t);
  const answer=await initiate(a,b);
  await Promise.all([a.action('confirm',answer),b.action('confirm',answer)]);
  await until(()=>a.status().lastSync && b.status().lastSync);
  const otherWindow=createPairing(left,{address:'127.0.0.1',retryMs:150});
  t.after(()=>otherWindow.close());
  await otherWindow.action('forget',{});
  left.add([first],prefs);
  await until(()=>b.status().state==='offline');
  assert.equal(right.status().messages,0);
  assert.equal(a.status().state,'idle');
  assert.equal(left.setting('directPairV1'),'null');
});
