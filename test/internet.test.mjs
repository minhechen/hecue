import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { internetCode, makeCode, readCode, readInternetCode } from '../src/pair-code.mjs';
import { bridgeOrigin, workerOrigin } from '../src/internet.mjs';
import { createPairing } from '../src/pairing.mjs';
import { openStore } from '../src/store.mjs';

test('Internet invitations cannot supply a URL or a LAN address', () => {
  for (let i=0; i<100; i++) {
    const code = internetCode();
    assert.match(code, /^W[A-Z0-9]{3}(-[A-Z0-9]{4}){2}$/);
    assert.equal(readInternetCode(code.toLowerCase().replaceAll('-','')), code);
    assert.equal(readCode(code), null);
  }
  for (const value of [null, '', 17, 'wss://example.org', 'W123-4567-U123', makeCode('10.22.0.1', 59555)]) {
    assert.equal(readInternetCode(value), null);
  }
  assert.equal(bridgeOrigin('wss://host.example/'), 'wss://host.example');
  assert.equal(bridgeOrigin('ws://127.0.0.1:8080'), 'ws://127.0.0.1:8080');
  for (const value of ['ws://host.example','https://demo','wss://host.example/a','wss://user@host.example',
    'wss://host.example?x=1','wss://host.example/#x','ws://192.168.1.1','ws://127.0.0.1.example']) {
    assert.equal(bridgeOrigin(value), null);
  }
});

// The stub only understands rendezvous and opaque binary frames. Both
// clients run the real inner TLS stack, comparison, pinning and sync code.
function network() {
  const connections = [], packets = [];
  class Client {
    constructor(url) {
      this.origin = new URL(url).origin;
      this.room = url.split('/').at(-2);
      this.role = url.split('/').at(-1);
      this.readyState = 0;
      this.bufferedAmount = 0;
      connections.push(this);
      setImmediate(() => {
        if (this.readyState) return;
        this.readyState = 1;
        this.onopen();
        const peer = connections.find(c => c.readyState === 1 && c.origin === this.origin &&
          c.room === this.room && c.role !== this.role && !c.peer);
        if (!peer) return;
        this.peer = peer;
        peer.peer = this;
        for (const c of [peer,this]) c.onmessage({data:'ready'});
      });
    }
    send(bytes) {
      if (this.silent) return;
      assert.ok(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 65536);
      const data = Uint8Array.from(bytes).buffer;
      packets.push(Buffer.from(data));
      setImmediate(() => {
        if (this.peer?.readyState === 1) this.peer.onmessage({ data });
      });
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      setImmediate(() => {
        this.onclose();
        this.peer?.close();
      });
    }
  }
  return { connections, packets, Client };
}

async function until(ok, clients) {
  for (let i=0; i<400; i++) {
    if (ok()) return;
    await sleep(15);
  }
  assert.fail('Timed out: ' + JSON.stringify(clients.map(c => c.status(false))));
}

function setup(t, overrides = {}) {
  if (Object.hasOwn(overrides,'bridge') && overrides.bridge === undefined && process.env.HECUE_BRIDGE !== undefined) {
    const previous = process.env.HECUE_BRIDGE;
    delete process.env.HECUE_BRIDGE;
    t.after(() => { process.env.HECUE_BRIDGE = previous; });
  }
  const relay = network();
  const db = [openStore(':memory:'),openStore(':memory:')];
  const clients = [];
  function start(i, changes = {}) {
    clients[i]?.close();
    return clients[i] = createPairing(db[i], {
      WebSocketClient:relay.Client, bridge:'wss://relay.example', retryMs:40, ...overrides, ...changes,
    });
  }
  t.after(() => { clients.forEach(c => c.close()); db.forEach(d => d.close()); });
  return { ...relay, db, clients, start, a:start(0), b:start(1) };
}

const mode = 'internet';
const row = { session:'remote', role:'user', text:'private-rainforest-sample', nativeId:'one' };
const opts = { source:'codex', project:'Book' };
async function invite(a,b, options = {}) {
  await a.action('host',{ mode, ...options });
  await until(() => a.status().code, [a]);
  const { code } = a.status();
  await b.action('join',{ code, mode, ...options });
  await until(() => [a,b].every(c => c.status().state === 'verify'), [a,b]);
  const { verification } = a.status();
  assert.match(verification,/^\d{6}$/);
  assert.equal(b.status().verification, verification);
  return { verification };
}

test('two outbound clients verify before transfer, resume with a new room and sync offline changes', async t => {
  const { clients, db:[left,right], start, a,b, connections, packets } = setup(t);
  left.set('device','Private-device-1');
  left.add([row], opts);
  assert.equal(connections.length,0);
  const now = performance.now();
  const answer = await invite(a,b);
  const room = connections[0].room;
  assert.match(room,/^[a-f0-9]{64}$/);
  await a.action('confirm',answer);
  await sleep(50);
  assert.equal(right.status().messages,0);
  assert.equal(left.setting('directPairV1'),undefined);
  await b.action('confirm',answer);
  await until(() => a.status().lastSync && b.status().lastSync && right.sessions({q:'rainforest'}).total, clients);
  t.diagnostic('Two outbound clients through first search: ' + Math.round(performance.now()-now) + ' ms');
  assert.equal(right.status().sync.mode,mode);
  assert.equal(b.status().peer,'Private-device-1');
  assert.doesNotMatch(JSON.stringify(a.status()),/room|PRIVATE KEY|fingerprint/);
  const resumeRoom = JSON.parse(right.setting('directPairV1')).room;
  assert.equal(resumeRoom,JSON.parse(left.setting('directPairV1')).room);
  assert.notEqual(room,resumeRoom);
  b.close();
  await until(() => a.status().state === 'offline',[a]);
  const select = { id:left.sessions({q:'rainforest'}).sessions[0].id };
  left.deleteSelection(select,left.previewDeletion(select).fingerprint);
  right.add([{ ...row, text:'ocean'.repeat(22000), nativeId:'two' }],opts);
  const peer = start(1);
  await until(() => a.status().state === 'connected' && left.sessions({q:'ocean'}).total && !right.sessions({q:'rainforest'}).total,clients);
  assert.equal(connections.at(-1).room,resumeRoom);
  assert.doesNotMatch(Buffer.concat(packets).toString('latin1'), /rainforest|Private-device-1|oceanocean/);
  await peer.action('forget',{});
  await until(() => a.status().state === 'offline',clients);
  await a.action('forget',{});
  assert.equal(right.setting('directPairV1'),'null');
  assert.equal(left.setting('directPairV1'),'null');
  assert.ok(connections.every(c => c.readyState === 3));
});

test('bridge failure, old codes, unsolicited frames and cancellation never grant access', async t => {
  const { a,b, db, connections } = setup(t);
  assert.equal((await a.action('join',{code:internetCode()})).error, 'invalid');
  assert.equal((await a.action('join',{mode,code:makeCode('10.0.0.1',60000)})).error, 'invalid');
  assert.equal(connections.length,0);
  await a.action('host',{mode});
  await until(()=>a.status().code,[a]);
  connections[0].onmessage({data:'junk'});
  assert.equal(a.status().state,'error');
  const answer = await invite(a,b);
  await a.action('cancel',{});
  await assert.rejects(a.action('confirm',answer));
  await until(() => b.status().state === 'error',[b]);
  assert.ok(db.every(store => !store.setting('directPairV1')));
  assert.ok(connections.every(c => c.readyState === 3));
});

test('an unconfigured bridge never falls back to an arbitrary network', async t => {
  const { a,connections } = setup(t,{bridge:null});
  assert.equal(a.status().bridge,null);
  assert.equal((await a.action('host',{mode})).error,'bridge');
  assert.equal(connections.length,0);
});

test('outgoing heartbeats cannot hide a silently broken route after a network switch', async t => {
  const { a,b,clients,connections,db:[left,right] } = setup(t,{heartbeatMs:100});
  const answer = await invite(a,b);
  await a.action('confirm',answer);
  await b.action('confirm',answer);
  await until(() => a.status().lastSync && b.status().lastSync,clients);
  for (const c of connections) c.silent = true;
  left.add([row],opts);
  await until(() => connections.length >= 4 && right.status().messages === 1, clients);
  assert.equal(right.sessions({ q:'rainforest' }).total,1);
});

test('repeated drops reconnect, while a different relay or a different certificate cannot resume', async t => {
  const { a,b,db:[left,right],clients,connections,Client } = setup(t);
  const answer = await invite(a,b);
  await a.action('confirm',answer);
  await b.action('confirm',answer);
  await until(() => a.status().lastSync && b.status().lastSync,clients);
  for (let i=0; i<3; i++) {
    const count = connections.length;
    connections.at(-1).close();
    await until(() => connections.length >= count+2 && clients.every(c => c.status().state === 'connected'),clients);
  }
  b.close();
  a.close();
  const moved = createPairing(left,{ bridge:'wss://unexpected.example',WebSocketClient:Client });
  assert.equal(moved.status().error,'bridgeChanged');
  assert.equal(moved.status().bridge,'relay.example');
  assert.equal(connections.at(-1).readyState,3);
  moved.close();

  const link = JSON.parse(right.setting('directPairV1'));
  const wrong = JSON.parse(left.setting('directPairV1')).identity;
  right.set('directPairV1',JSON.stringify({ ...link,identity:wrong }));
  left.add([row],opts);
  const count = connections.length;
  const peers = [left,right].map(store => createPairing(store,{
    bridge:'wss://relay.example',WebSocketClient:Client,retryMs:60,
  }));
  t.after(() => peers.forEach(peer => peer.close()));
  await until(() => connections.length >= count+4,peers);
  assert.equal(right.status().messages,0);
  assert.equal(peers[0].status().state,'offline');
  peers.forEach(peer => peer.close());
});

test('desktop folder enrollment and computer pairing exclude each other even across setup windows', async t => {
  const { a,b,db:[left],connections } = setup(t);
  const drive = 'desktopDriveV1';
  const pair = 'directPairV1';
  left.set(drive,'enabled');
  assert.equal(a.status().drive,true);
  assert.equal((await a.action('host',{mode})).error,'drive');
  assert.equal(connections.length,0);
  assert.equal(left.replaceSetting(pair,undefined,'link',drive),false);
  assert.equal(left.replaceSetting(drive,'enabled','null'),true);
  const answer = await invite(a,b);
  left.set(drive,'enabled');
  assert.equal((await a.action('confirm',answer)).error,'drive');
  assert.equal(left.setting(pair),undefined);
  left.set(pair,'null');
  assert.equal(left.replaceSetting(pair,'null','link',drive),false);
  assert.equal(left.replaceSetting(drive,'enabled','null'),true);
  assert.equal(left.replaceSetting(pair,'null','link',drive),true);
  assert.equal(left.replaceSetting(drive,'null','enabled',pair),false);
});

const freeBridge = 'wss://shared.example.workers.dev';
const choice = {bridge:undefined,freeBridge};

test('a bundled service waits for explicit selection and cannot override an operator', async t => {
  const {a,b,connections,start} = setup(t,choice);
  assert.equal(a.status().custom,true);
  assert.equal(a.status().freeBridge,'shared.example.workers.dev');
  assert.equal(a.status().bridge,null);
  for (const options of [{}, {worker:freeBridge}, {provider:'own',worker:'HTTPS://SHARED.example.workers.dev/'},
    {provider:'fixed'}, {provider:'other'}, {provider:'free',worker:'my.test.workers.dev'}]) {
    assert.ok((await a.action('host',{mode,...options})).error);
    assert.ok((await b.action('join',{mode,code:internetCode(),...options})).error);
  }
  for (const changes of [{freeBridge:null}, {freeBridge:'wss://example.org'}, {bridge:null}, {bridge:'wss://fixed.example'}]) {
    const client = start(0,changes);
    assert.equal(client.status().freeBridge,null);
    assert.equal((await client.action('host',{mode,provider:'free'})).error,'bridge');
  }
  assert.equal(connections.length,0);
});

test('shared pairing pins its origin and never follows a changed or removed service', async t => {
  const {a,b,clients,db,connections,start} = setup(t,choice);
  const answer = await invite(a,b,{provider:'free'});
  db[0].add([row],opts);
  await a.action('confirm',answer);
  assert.equal(db[1].status().messages,0);
  await b.action('confirm',answer);
  await until(() => clients.every(c => c.status().lastSync) && db[1].status().messages === 1, clients);
  for (const store of db) assert.equal(JSON.parse(store.setting('directPairV1')).provider,'free');
  a.close(); b.close();
  start(0); start(1);
  await until(() => clients.every(c => c.status().state === 'connected'),clients);
  assert.ok(connections.every(c => c.origin === freeBridge));
  clients.forEach(c => c.close());
  const count = connections.length;
  for (const changes of [{freeBridge:null}, {freeBridge:'wss://new.test.workers.dev'}, {bridge:'wss://other.example'}]) {
    const state = start(0,changes).status();
    assert.equal(state.error,'bridgeChanged');
    assert.equal(state.bridge,'shared.example.workers.dev');
  }
  assert.equal(connections.length,count);
});

test('a private invitation cannot silently connect through the shared service', async t => {
  const {a,b,connections,clients} = setup(t,choice);
  await a.action('host',{mode,worker:'my.test.workers.dev'});
  await until(() => a.status().code,clients);
  await b.action('join',{mode,code:a.status().code,provider:'free'});
  await until(() => connections[1]?.readyState === 1,clients);
  assert.equal(a.status().state,'hosting');
  assert.equal(b.status().state,'connecting');
  connections[0].close();
  await until(() => a.status().error === 'bridge',clients);
  assert.equal(connections.length,2);
  assert.ok(connections.every(c => !c.peer));
});

test('private bridge addresses can only name a Workers deployment and persist after mutual consent', async t => {
  const worker = 'hecue-bridge.my-account.workers.dev';
  for (const input of [worker,'https://' + worker + '/', 'wss://' + worker]) {
    assert.equal(workerOrigin(input), 'wss://' + worker);
  }
  for (const bad of ['ws://' + worker, worker + ':9000', 'user@' + worker, '127.0.0.1',worker + '/x',
    'https://example.org',worker + '.example.org',worker+'?x=1','a.b.workers.dev#bad','bad-.b.workers.dev',
    'a.-bad.workers.dev','a.b-.workers.dev','a'.repeat(64)+'.b.workers.dev',null]) {
    assert.equal(workerOrigin(bad),null);
  }
  const {a,b,connections,clients,db,start} = setup(t,choice);
  assert.equal((await a.action('host',{mode,worker:'https://127.0.0.1'})).error,'worker');
  assert.equal(connections.length,0);
  await a.action('host',{mode,worker});
  await until(() => a.status().code,clients);
  await b.action('join',{mode,worker,code:a.status().code});
  await until(() => clients.every(c => c.status().state === 'verify'),clients);
  const {verification} = a.status();
  assert.ok(db.every(store => !store.setting('directPairV1')));
  await a.action('confirm',{ verification });
  await b.action('confirm',{ verification });
  await until(() => a.status().lastSync && b.status().lastSync,clients);
  a.close();
  b.close();
  start(0,{freeBridge:null}); start(1,{freeBridge:'wss://new.test.workers.dev'});
  await until(() => clients.every(c => c.status().state === 'connected'),clients);
  assert.equal(clients[0].status().bridge,worker);
  connections.at(-1).close();
  await until(() => connections.length >= 6 && clients.every(c => c.status().state === 'connected'),clients);
  assert.ok(connections.every(c => c.origin === 'wss://' + worker));
});
