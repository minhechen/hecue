import { Duplex } from 'node:stream';
import { connect, createSecureContext, TLSSocket } from 'node:tls';
import manifest from '../package.json' with { type:'json' };

// Deployment is a choice of the operator, never of the person supplying a QR.
// No request is made until the user chooses Internet pairing.
export function bridgeOrigin(value = process.env.HECUE_BRIDGE ?? manifest.hecueBridge) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && url.hostname === '127.0.0.1')) return null;
    if (url.username || url.password || url.href !== url.origin + '/') return null;
    return url.origin;
  } catch { return null; }
}

// A private bridge pasted into setup is limited to the Worker deployment
// shape. Never use a QR-supplied server, arbitrary host, port or URL path.
export function workerOrigin(value) {
  if (typeof value !== 'string' || value.length > 180) return null;
  const match = /^(?:(?:wss|https):\/\/)?([a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}\.workers\.dev)\/?$/i.exec(value.trim());
  return match ? 'wss://' + match[1].toLowerCase() : null;
}

const block = 64 * 1024;
const backlog = 16 * 1024 * 1024;

// The WebSocket carries only TLS records. Its "ready" message unlocks the
// inner handshake, which authenticates both endpoints independently of WSS.
export function joinBridge({ origin, room, role, identity, options, WebSocketClient = WebSocket },
  { waiting, secure, ended }) {
  const ws = new WebSocketClient(origin + '/v1/' + room + '/' + role);
  ws.binaryType = 'arraybuffer';
  let tls, timer, heartbeat, ready = false, stopped = false;
  const pipe = new Duplex({
    read() {},
    write(chunk, encoding, done) {
      try {
        if (!ready || stopped || ws.readyState !== 1 || ws.bufferedAmount + chunk.length > backlog) {
          throw new Error('Unavailable bridge');
        }
        for (let i = 0; i < chunk.length; i += block) ws.send(chunk.subarray(i, i + block));
        done();
      } catch (error) { done(error); }
    },
  });
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearInterval(heartbeat);
    tls?.destroy();
    pipe.destroy();
    ws.close();
    ended();
  }
  function deadline(ms) {
    clearTimeout(timer);
    timer = setTimeout(stop, ms).unref();
  }
  function handshake() {
    ready = true;
    clearInterval(heartbeat);
    deadline(12000);
    const host = role === 'host';
    tls = host ? new TLSSocket(pipe, {
      ...options, isServer:true, requestCert:true, secureContext:createSecureContext({ ...options, ...identity }),
    }) : connect({ ...options, ...identity, socket:pipe });
    tls.on('error', stop);
    tls.once('close', stop);
    tls.once(host ? 'secure' : 'secureConnect', () => {
      if (stopped) return;
      clearTimeout(timer);
      try { secure(tls); } catch { stop(); }
    });
  }
  deadline(12000);
  pipe.on('error', stop);
  pipe.on('close', stop);
  ws.onclose = ws.onerror = stop;
  ws.onopen = () => {
    if (stopped) return;
    clearTimeout(timer);
    // A peer may be away for days. An auto-replied ping detects a dead
    // network without waking the relay while we wait for that peer.
    heartbeat = setInterval(() => {
      try { ws.send('ping'); deadline(15000); } catch { stop(); }
    }, 60000).unref();
    waiting();
  };
  ws.onmessage = ({ data }) => {
    if (stopped) return;
    try {
      if (data === 'pong') {
        if (!ready) clearTimeout(timer);
        return;
      }
      if (!ready && data === 'ready') return handshake();
      if (!ready || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > block ||
          pipe.readableLength + data.byteLength > backlog) return stop();
      pipe.push(Buffer.from(data));
    } catch { stop(); }
  };
  return { destroy:stop };
}
