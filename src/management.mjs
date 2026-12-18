import { randomUUID } from 'node:crypto';
import { createSetup } from './setup.mjs';
import { createPairing } from './pairing.mjs';
import { createAutoCapture } from './auto-capture.mjs';
import { restoreContext } from './restore.mjs';
import { restoreCommand } from './restore-command.mjs';

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

// Keep discovery tokens, transcript previews and one-time deletion plans in
// memory, local to this setup process. No route accepts a filesystem path.
export function createManagement(store, options) {
  const setup = createSetup(store, options);
  const capture = createAutoCapture(store,options);
  const pairing = createPairing(store,options?.pairing);
  const plans = new Map();

  function preview(selector) {
    const { fingerprint, sessions, messages } = store.previewDeletion(selector);
    if (selector.id && !messages) fail('STALE');
    const previewId = randomUUID();
    if (plans.size >= 12) plans.delete(plans.keys().next().value);
    plans.set(previewId, { selector, fingerprint, expires: Date.now() + 300000 });
    return { previewId, sessions, messages };
  }

  function commit({ previewId, days }, retention) {
    const plan = plans.get(previewId);
    plans.delete(previewId);
    if (!plan || plan.expires <= Date.now()) fail('STALE');
    if (retention && (!Number.isInteger(days) || days !== plan.selector.days)) fail('INVALID');
    return store.deleteSelection(plan.selector, plan.fingerprint, retention);
  }

  function post(path, body) {
    if (!body || Array.isArray(body) || typeof body !== 'object') fail('INVALID');
    if (path.startsWith('/api/pair/')) return pairing.action(path.slice('/api/pair/'.length), body);
    switch (path) {
      case '/api/restore/preview': {
        const {source,project,remoteOnly} = body;
        const hook = restoreCommand(source,project,remoteOnly);
        return { hook, context:restoreContext(store,{project,remoteOnly}) };
      }
      case '/api/capture/enable': return capture.enable(body);
      case '/api/capture/disable': return capture.disable(body);
      case '/api/setup/preview': return setup.preview(body);
      case '/api/setup/import': return setup.importFile(body);
      case '/api/privacy/preview': return preview(body);
      case '/api/privacy/delete': return commit(body, false);
      case '/api/privacy/retention':
        if (body.days === null) {
          store.disableRetention();
          return { days: null, sessions: 0, messages: 0 };
        }
        return { days: body.days, ...commit(body, true) };
      default: fail('INVALID');
    }
  }
  return {
    discover: setup.discover, post,
    status: () => ({ pair:pairing.status(false), capture:capture.status(), latestReceived:store.latestReceived() }),
    pair: () => pairing.status(),
    close() { pairing.close(); capture.close(); plans.clear(); },
  };
}
