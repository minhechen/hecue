import assert from 'node:assert/strict';
import test from 'node:test';
import { startDirect } from '../src/direct.mjs';
import { eraseId } from '../src/erase-id.mjs';
import { openStore } from '../src/store.mjs';

const prefs = { source:'codex', project:'Test' };
const prompt = { session:'sample', role:'user', text:'A synthetic question', nativeId:'first' };

function archive(t) {
  const store = openStore();
  t.after(() => store.close());
  return store;
}

function direct(t, store, send) {
  const link = startDirect(store, send, () => {}, assert.fail);
  t.after(() => link.close());
  return link;
}

// Queue complete protocol messages in memory to exercise both directions
// without opening a listener or using a real pairing identity.
function exchange(t, left, right) {
  const frames = [];
  const deliver = to => msg => frames.push({ to, msg:JSON.parse(JSON.stringify(msg)) });
  const a = direct(t, left, deliver('right'));
  const b = direct(t, right, deliver('left'));
  for (let i = 0; i < frames.length; i++) {
    assert.ok(i < 100, 'exchange should settle');
    const { to, msg } = frames[i];
    (to === 'right' ? b : a).handle(msg);
  }
  return frames;
}

test('simultaneous multi-batch transfers converge and an idle second pass sends no history', t => {
  const left = archive(t), right = archive(t);
  for (const [store, name] of [[left, 'Laptop'], [right, 'Desktop']]) {
    store.add(Array.from({ length:260 }, (_, i) => ({
      ...prompt, session:name, nativeId:String(i), text:name + ' ' + i,
    })), prefs);
  }
  exchange(t, left, right);
  assert.equal(left.status().messages, 520);
  assert.deepEqual(left.known(), right.known());
  assert.equal(left.status().sync.pending, 0);
  assert.equal(right.status().sync.pending, 0);
  const again = exchange(t, left, right);
  assert.equal(again.some(({msg}) => msg.events?.length), false);
});

test('a direct peer requests the erasure only and preserves outstanding relay cleanup', t => {
  const left = archive(t), right = archive(t);
  left.add([prompt], prefs);
  const [event] = left.outbound();
  right.insert(event);
  const selection = { id:event.sessionId };
  right.deleteSelection(selection, right.previewDeletion(selection).fingerprint);
  right.set('syncStatus', JSON.stringify({ mode:'relay', state:'ok', purgePending:2 }));
  const frames = exchange(t, left, right);
  const requests = frames.filter(({msg}) => msg.type === 'want').flatMap(({msg}) => msg.ids);
  assert.deepEqual(requests, [eraseId(event.id)]);
  const events = frames.filter(({msg}) => msg.type === 'events').flatMap(({msg}) => msg.events);
  assert.deepEqual(events, [{ type:'erase', messageId:event.id, id:eraseId(event.id) }]);
  assert.equal(left.status().messages, 0);
  assert.equal(right.status().messages, 0);
  assert.equal(right.status().sync.deletedPending, 0);
  assert.equal(right.status().sync.mode, 'direct');
  assert.equal(right.status().sync.purgePending, 2);
  assert.equal(left.status().sync.purgePending, 0);
});

test('a sender suppresses stale content even if the peer requested it before applying a marker', t => {
  const store = archive(t);
  store.add([prompt], prefs);
  const [{id}] = store.outbound();
  const sent = [];
  const link = direct(t, store, msg => sent.push(msg));
  link.handle({ type:'offer', ids:[eraseId(id)] });
  link.handle({ type:'want', ids:[id] });
  assert.deepEqual(sent.at(-1), { type:'events', events:[], end:true });
});

const id = n => n.toString(16).padStart(64, '0');
function nearLimit(t, size, erased = []) {
  const store = archive(t);
  // Model a large inventory using only identifiers, without writing 100,000
  // synthetic conversations to SQLite for every test.
  const ids = new Set(Array.from({ length:size - erased.length }, (_, i) => id(i)));
  for (const original of erased) ids.add(eraseId(original));
  const sent = [];
  const link = direct(t, {
    ...store, known:() => ids, erasedIds:() => erased,
    insert(event) {
      if (event.type === 'erase') ids.delete(event.messageId);
      ids.add(event.id);
      assert.ok(ids.size <= 100_000);
      return true;
    },
  }, frame => sent.push(frame));
  return { ids, sent, link, store };
}

test('two individually valid inventories cannot silently exceed the merged object limit', t => {
  const { link, sent, ids } = nearLimit(t, 100_000);
  assert.throws(() => link.handle({ type:'offer', ids:[id(100_000)] }), { code:'LIMIT' });
  assert.equal(ids.size, 100_000);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'offer');
});

test('a concurrent import can exhaust capacity before the requested records arrive', t => {
  const { link, ids, store } = nearLimit(t, 99_999);
  link.handle({ type:'offer', ids:[id(100_000)] });
  ids.add(id(99_999));
  store.set('externalImport', '1');
  assert.throws(() => link.handle({ type:'events', events:[{ id:id(100_000) }], end:true }), { code:'LIMIT' });
  assert.equal(ids.size, 100_000);
});

test('an erasure replaces its original at capacity', t => {
  const original = id(1), marker = eraseId(original);
  const { link, sent, ids } = nearLimit(t, 100_000);
  link.handle({ type:'offer', ids:[marker] });
  assert.deepEqual(sent.at(-1), { type:'want', ids:[marker] });
  link.handle({ type:'events', events:[{ type:'erase', id:marker, messageId:original }], end:true });
  assert.equal(ids.size, 100_000);
  assert.ok(ids.has(marker));
  assert.ok(!ids.has(original));
});

test('an existing marker suppresses a stale offer even when no space remains', t => {
  const stale = id(100_001);
  const { link, sent } = nearLimit(t, 100_000, [stale]);
  link.handle({ type:'offer', ids:[stale] });
  assert.deepEqual(sent.at(-1), { type:'want', ids:[] });
});

test('an erasure cannot be counted as free space for additional records', t => {
  const { link } = nearLimit(t, 99_999);
  assert.throws(() => link.handle({ type:'offer', ids:[eraseId(id(2)), id(100_000), id(100_001)] }), { code:'LIMIT' });
});
