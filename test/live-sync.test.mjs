import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveExchange } from '../web/connect.js';

const previous = { mode:'folder', state:'ok', lastSuccess:'2026-01-01T00:00:00Z', sent:17, received:23,
  pending:0, deletedPending:0 };
const connected = { state:'connected', mode:'internet', peer:'Studio', lastSync:null, sent:0, received:0 };
const view = (pair, sync = previous) => liveExchange({management:true,pair,sync});

test('the live status distinguishes connecting, transferring, connected and reconnecting', () => {
  assert.equal(liveExchange({management:false,pair:connected,sync:previous}),null);
  for (const state of ['idle','hosting','connecting','verify','waiting','error']) {
    assert.equal(view({state}),null);
  }
  const first = view(connected);
  assert.equal(first.message,'syncing');
  assert.equal(first.lastSync,null);
  assert.equal(first.received,0);
  const receipt = { ...connected,lastSync:'2026-01-02T00:00:00Z',sent:1,received:2 };
  const changes = { ...previous,pending:1,deletedPending:2 };
  assert.equal(view(receipt,changes).message,'syncing');
  assert.equal(view(receipt,changes).waiting,3);
  assert.equal(view(receipt).message,'connected');
  const offline = view({ ...receipt,state:'offline' },changes);
  assert.equal(offline.state,'offline');
  assert.equal(offline.message,'reconnect');
  assert.equal(view({ ...receipt,state:'offline',error:'bridgeChanged' }).message,'bridgeChangedTitle');
  assert.equal(offline.peer,'Studio');
  assert.equal(offline.mode,'internet');
  assert.equal(offline.lastSync,receipt.lastSync);
  assert.equal(offline.received,2);
});

test('a synced folder reports its own storage receipt and never claims another computer is online', () => {
  const folder = { state:'idle',drive:true };
  assert.equal(view(folder).peer,undefined);
  assert.equal(view(folder).message,'ok');
  assert.equal(view(folder).lastSync,previous.lastSuccess);
  assert.equal(view(folder,{...previous,state:'error',pending:2}).message,'error');
  assert.equal(view(folder,{...previous,deletedPending:1}).message,'changesPending');
  const beforeFirst = view(folder,{...previous,mode:'internet'});
  assert.equal(beforeFirst.state,'never');
  assert.equal(beforeFirst.lastSync,null);
  assert.equal(beforeFirst.sent,0);
});
