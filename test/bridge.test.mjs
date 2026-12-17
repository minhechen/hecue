import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { Room } from '../bridge/worker.mjs';

const room = 'd2'.repeat(32);
const url = 'https://bridge.example/v1/' + room + '/';
const headers = { Upgrade:'websocket', 'CF-Connecting-IP':'192.0.2.1' };

test('the bridge validates requests and rate limits before allocating a room', async () => {
  const keys = [], rooms = [];
  const env = {
    CONNECT:{ limit({key}) { keys.push(key); return { success:keys.length === 1 }; } },
    ROOMS:{ getByName(name) { rooms.push(name); return {fetch:req => req}; } },
  };
  const fetch = (path, opts = { headers }) => worker.fetch(new Request(path, opts), env);
  assert.deepEqual(await (await fetch('https://bridge.example/health',{})).json(), {ok:true});
  for (const path of ['host?debug=1','join?','Host','join/','other','host#foo']) {
    assert.equal((await fetch(url + path)).status,404);
  }
  for (const name of [room.toUpperCase(),room.slice(1),room + '0','g'.repeat(64)]) {
    assert.equal((await fetch(url.replace(room,name) + 'host')).status,404);
  }
  assert.equal((await fetch(url + 'join',{ method:'POST',headers })).status,405);
  assert.equal((await fetch(url + 'join',{})).status,426);
  assert.equal((await fetch(url + 'join',{headers:{...headers,Origin:'https://other.example'}})).status,403);
  assert.equal((await fetch(url.replace('https:','http:') + 'host')).status,403);
  assert.deepEqual(keys,[]);
  assert.equal((await fetch(url + 'host')).url,url + 'host');
  assert.equal((await fetch(url + 'join')).status,429);
  assert.deepEqual(rooms,[room]);
  assert.deepEqual(keys,['192.0.2.1','192.0.2.1']);
});

// Reinstantiate the object between events to simulate hibernation. The fake
// keeps closing sockets around like the Workers runtime can during cleanup.
function fixture(t) {
  class Socket {
    readyState = 1;
    messages = [];
    serializeAttachment(value) { this.value = structuredClone(value); }
    deserializeAttachment() { return structuredClone(this.value); }
    send(data) { assert.equal(this.readyState,1); this.messages.push(data); }
    close(code) { this.readyState = 2; this.code = code; this.value = null; }
  }
  const originals = new Map();
  function replace(name, value) {
    originals.set(name,globalThis[name]);
    globalThis[name] = value;
  }
  t.after(() => {
    for (const [name,value] of originals) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  replace('WebSocketPair',class {
    constructor() { this[0] = {}; this[1] = new Socket(); }
  });
  replace('WebSocketRequestResponsePair',class {
    constructor(request,response) { this.request = request; this.response = response; }
  });
  replace('Response',class { constructor(_,options) { Object.assign(this, options); } });
  const sockets = [];
  const state = {
    getWebSockets:() => sockets,
    acceptWebSocket:socket => sockets.push(socket),
    setWebSocketAutoResponse({request,response}) { assert.deepEqual([request,response],['ping','pong']); },
  };
  const wake = () => new Room(state);
  function connect(role, status = 101) {
    const count = sockets.length;
    assert.equal(wake().fetch({ url:url + role }).status,status);
    assert.equal(sockets.length, count + Number(status === 101));
    return sockets.at(-1);
  }
  return {connect,wake};
}

test('either role can arrive first, with only one socket per role and no cross-session forwarding', t => {
  const {connect,wake} = fixture(t);
  const join = connect('join');
  connect('join',409);
  assert.deepEqual(join.messages,[]);
  const host = connect('host');
  assert.deepEqual(join.messages,['ready']);
  assert.deepEqual(host.messages,['ready']);
  connect('host',409);
  connect('join',409);
  const data = new Uint8Array([42,7,6]).buffer;
  const big = new ArrayBuffer(65536);
  wake().webSocketMessage(host, data);
  wake().webSocketMessage(join, big);
  assert.deepEqual(join.messages,['ready',data]);
  assert.deepEqual(host.messages,['ready',big]);
  host.close();
  const newHost = connect('host');
  assert.equal(join.readyState,2);
  const newJoin = connect('join');
  wake().webSocketClose(host);
  wake().webSocketMessage(host,data);
  wake().webSocketError(join);
  assert.deepEqual(newJoin.messages,['ready']);
  assert.deepEqual(newHost.messages,['ready']);
  wake().webSocketClose(newJoin);
  assert.equal(newHost.readyState,2);
  assert.equal(newJoin.readyState,2);
});

test('the bridge closes both peers on invalid data, delivery failures or an exhausted budget', t => {
  const {connect,wake} = fixture(t);
  const early = connect('host');
  wake().webSocketMessage(early,new ArrayBuffer(8));
  assert.equal(early.code,4002);
  for (const data of ['ready', new ArrayBuffer(0), new ArrayBuffer(65537)]) {
    const host = connect('host'), join = connect('join');
    wake().webSocketMessage(host,data);
    assert.equal(host.code,4002);
    assert.equal(join.readyState,2);
    assert.deepEqual(join.messages,['ready']);
  }
  const sender = connect('join'), receiver = connect('host');
  receiver.send = () => { throw new Error('Closed'); };
  wake().webSocketMessage(sender,new ArrayBuffer(1));
  assert.equal(sender.readyState,2);
  assert.equal(receiver.readyState,2);
  const clock = t.mock.method(Date, 'now',() => 1000);
  const host = connect('host'), join = connect('join');
  const chunk = new ArrayBuffer(65536);
  for (let i = 0; i < 512; i++) wake().webSocketMessage(host,chunk);
  assert.equal(join.messages.length,513);
  clock.mock.mockImplementation(() => 2000);
  for (let i = 0; i < 128; i++) wake().webSocketMessage(host,chunk);
  assert.equal(join.messages.length,641);
  wake().webSocketMessage(host,chunk);
  assert.equal(host.code,4003);
  assert.equal(join.readyState,2);
});
