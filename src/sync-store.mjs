import { sync } from './sync.mjs';

// Persist only a small category, never an error message, URL, path or credential.
function failure(error) {
  if (/HTTP (401|403)/.test(error.message)) return 'auth';
  if (/HECUE_(PURGE_)?TOKEN/.test(error.message)) return 'token';
  if (/HECUE_KEY|authenticate/.test(error.message)) return 'key';
  if (/exceeds|too large/.test(error.message)) return 'limit';
  if (/fetch|timeout|HTTP|Relay/i.test(error.message)) return 'network';
  if (error.code) return 'storage';
  return 'unknown';
}

export async function syncStore(store, { target, key, token, purgeToken }) {
  const lastAttempt = new Date().toISOString();
  const mode = /^https?:\/\//i.test(target) ? 'relay' : 'folder';
  const previous = JSON.parse(store.setting('syncStatus') || '{}');
  const save = (state, result, error = null) => store.set('syncStatus', JSON.stringify({
    state, mode, lastAttempt, error, sent: result.sent ?? 0, received: result.received ?? 0,
    purgePending: result.purgePending ?? 0,
  }));
  save('syncing', previous);
  try {
    store.applyRetention();
    const exchange = () => sync({
      target, key, token, purgeToken, events: store.outboundIds(), known: store.known(),
      readEvent: store.readEvent, receive: event => store.insert(event),
      erasedIds: store.erasedIds, onConfirmed: store.confirmSynced,
    });
    const result = await exchange();
    // An offline device can just have brought back an expired conversation.
    // Publish those erasures in this invocation, even without --watch.
    if (store.applyRetention().messages) {
      const cleanup = await exchange();
      result.sent += cleanup.sent;
      result.received += cleanup.received;
      result.purgePending = cleanup.purgePending ?? 0;
    }
    store.set('lastSync', new Date().toISOString());
    save('ok', result);
    return result;
  } catch (error) {
    save('error', previous, failure(error));
    throw error;
  }
}
