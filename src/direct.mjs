import { eraseId } from './erase-id.mjs';

// The authenticated TLS stream carries inventories and bounded batches in both
// directions. Each direction has its own flow control and commit receipt.
const limit = 100_000;
const hex = /^[0-9a-f]{64}$/;
function check(ok) {
  if (!ok) throw new Error('Invalid peer stream');
}

function capacity(size) {
  if (size > limit) throw Object.assign(new Error('Inventory limit'), { code:'LIMIT' });
}

function inventory(ids) {
  check(Array.isArray(ids));
  capacity(ids.length);
  check(ids.every(id => typeof id === 'string' && hex.test(id)) && new Set(ids).size === ids.length);
  return ids;
}

// A valid pair of inventories can still be too large after merging. Erased
// originals are never requested. At capacity, request replacements first so
// even an interrupted transfer fits in the archive.
function plan(store, offered) {
  const have = store.known();
  const erased = new Set(store.erasedIds());
  const missing = new Set();
  for (const id of offered) if (!have.has(id) && !erased.has(id)) missing.add(id);
  const replacements = new Map();
  if (have.size + missing.size > limit) {
    const markers = new Set([...erased].map(eraseId));
    for (const id of have) {
      if (markers.has(id)) continue;
      const marker = eraseId(id);
      if (missing.delete(marker)) replacements.set(marker, id);
      if (have.size + missing.size <= limit) break;
    }
    capacity(have.size + missing.size);
  }
  return { wanted:new Set([...replacements.keys(), ...missing]), replacements, revision:store.revision() };
}

export function startDirect(store, send, changed, fail, mode = 'direct') {
  let outgoing, incoming, peerIds, lastOffer, revision, nextRetention = 0;
  let sent = 0, received = 0, ownReady = false, peerReady = false;
  let stopped = false;
  function progress() {
    if (!ownReady || !peerReady) return;
    const lastSync = new Date().toISOString();
    // A direct exchange cannot remove a retained copy from a remote relay.
    const { purgePending = 0 } = JSON.parse(store.setting('syncStatus') || '{}');
    const status = { mode, state:'ok', sent, received, error:null, lastAttempt:lastSync, purgePending };
    store.set('lastSync', lastSync);
    store.set('syncStatus', JSON.stringify(status));
    changed({ sent, received, lastSync });
  }

  function offer() {
    if (stopped || outgoing) return;
    if (Date.now() >= nextRetention) {
      store.applyRetention();
      nextRetention = Date.now() + 60000;
    }
    if (revision === store.revision()) return;
    revision = store.revision();
    const ids = [...store.known()];
    capacity(ids.length);
    const current = ids.join('');
    if (lastOffer === current) return;
    lastOffer = current;
    outgoing = { ids:new Set(ids), state:'want', offset:0, count:0 };
    send({ type:'offer', ids });
  }

  function batch() {
    const events = [];
    let bytes = 0;
    const { wanted } = outgoing;
    while (outgoing.offset < wanted.length && events.length < 128 && bytes < 1024 * 1024) {
      const id = wanted[outgoing.offset++];
      if (peerIds?.has(eraseId(id))) continue;
      const event = store.directEvent(id);
      if (!event) continue; // Deleted after we sent our inventory.
      events.push(event);
      bytes += Buffer.byteLength(JSON.stringify(event));
    }
    outgoing.count += events.length;
    outgoing.state = outgoing.offset === wanted.length ? 'ack' : 'next';
    send({ type:'events', events, end:outgoing.state === 'ack' });
  }

  function handle(message) {
    check(!stopped);
    switch (message.type) {
      case 'offer': {
        check(!incoming);
        peerIds = new Set(inventory(message.ids));
        incoming = plan(store, peerIds);
        send({ type:'want', ids:[...incoming.wanted] });
        break;
      }
      case 'want':
        check(outgoing?.state === 'want');
        outgoing.wanted = inventory(message.ids);
        check(outgoing.wanted.every(id => outgoing.ids.has(id)));
        batch();
        break;
      case 'events': {
        const { events, end } = message;
        check(incoming && Array.isArray(events) && events.length <= 128 && typeof end === 'boolean' && (end || events.length));
        // A local import can consume the space we had when sending "want".
        // Recheck the remaining merge only when the archive changed between batches.
        if (incoming.revision !== store.revision()) {
          incoming.replacements = plan(store, incoming.wanted).replacements;
        }
        for (const event of events) {
          check(incoming.wanted.delete(event?.id));
          const original = incoming.replacements.get(event.id);
          if (original) check(event.type === 'erase' && event.messageId === original);
          if (store.insert(event)) received++;
        }
        if (end) {
          incoming = null;
          if (store.retentionDays()) store.applyRetention();
          peerReady = true;
          send({ type:'ack' });
          progress();
        } else {
          incoming.revision = store.revision();
          send({ type:'next' });
        }
        break;
      }
      case 'next':
        check(outgoing?.state === 'next');
        batch();
        break;
      case 'ack':
        check(outgoing?.state === 'ack');
        store.confirmSynced(outgoing.ids);
        sent += outgoing.count;
        outgoing = null;
        ownReady = true;
        progress();
        break;
      default: throw new Error('Unexpected peer frame');
    }
  }

  offer();
  const timer = setInterval(() => {
    try { offer(); } catch (error) { fail(error); }
  }, 1000).unref();
  return { handle, close() { stopped = true; clearInterval(timer); } };
}
