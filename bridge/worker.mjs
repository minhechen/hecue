const path = /^\/v1\/([a-f0-9]{64})\/(host|join)$/;
const reject = status => new Response(null, { status });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return reject(405);
    if (/[?#]/.test(request.url)) return reject(404);
    if (url.pathname === '/health') return Response.json({ ok:true }, { headers:{ 'Cache-Control':'no-store' } });
    const match = path.exec(url.pathname);
    if (!match) return reject(404);
    if (url.protocol !== 'https:' && !['127.0.0.1','localhost','[::1]'].includes(url.hostname)) return reject(403);
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return reject(426);
    // Hecue opens sockets from Node, never from a web page. Avoid letting
    // arbitrary sites silently consume a visitor's connection allowance.
    if (request.headers.has('Origin')) return reject(403);
    const key = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!(await env.CONNECT.limit({ key })).success) return reject(429);
    return env.ROOMS.getByName(match[1]).fetch(request);
  },
};

// Each direction can burst above the sustained rate to carry two whole
// archive inventories. Charge a minimum per frame to bound tiny messages.
const burst = 32 * 1024 * 1024;
const rate = 8 * 1024 * 1024;
function debit(state, bytes) {
  const now = Date.now();
  const elapsed = Math.max(0, now - state.time);
  state.time = now;
  state.credit = Math.min(burst, state.credit + elapsed * rate / 1000) - Math.max(bytes, 8192);
  return state.credit >= 0;
}

function close(ws, code) {
  try { ws.close(code); } catch { /* already disconnected */ }
}

// One Durable Object per opaque room name. All state lives on the two
// sockets so the object can hibernate without any database writes.
export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping','pong'));
  }

  // getWebSockets can include sockets still completing a close handshake.
  // If one half vanished before the close event, discard its orphaned peer
  // instead of ever splicing a replacement connection into a TLS session.
  active(exclude) {
    const sockets = this.ctx.getWebSockets().filter(ws => ws !== exclude && ws.readyState === 1);
    return sockets.filter(ws => {
      const { pair } = ws.deserializeAttachment();
      if (!pair || sockets.some(other => other !== ws && other.deserializeAttachment().pair === pair)) return true;
      close(ws, 4001);
      return false;
    });
  }

  fetch(request) {
    const role = path.exec(new URL(request.url).pathname)?.[2];
    if (!role) return reject(404);
    const [other] = this.active();
    const waiting = other?.deserializeAttachment();
    if (waiting?.pair || waiting?.role === role) return reject(409);

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const pair = other ? crypto.randomUUID() : null;
    server.serializeAttachment({ role, pair, credit:burst, time:Date.now() });
    if (other) {
      other.serializeAttachment({ ...waiting, pair });
      try {
        other.send('ready');
        server.send('ready');
      } catch {
        close(other, 4001);
        close(server, 4001);
      }
    }
    return new Response(null, { status:101, webSocket:client });
  }

  webSocketMessage(ws, data) {
    if (ws.readyState !== 1) return;
    const state = ws.deserializeAttachment();
    const other = state.pair && this.ctx.getWebSockets().find(socket =>
      socket !== ws && socket.readyState === 1 && socket.deserializeAttachment().pair === state.pair);
    if (!other || !(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > 65536) {
      return this.end(ws, 4002);
    }
    if (!debit(state, data.byteLength)) return this.end(ws, 4003);
    ws.serializeAttachment(state);
    try { other.send(data); } catch { this.end(ws, 4001); }
  }

  end(ws, code) {
    close(ws, code);
    this.active(ws);
  }
  webSocketClose(ws) { this.end(ws, 4001); }
  webSocketError(ws) { this.end(ws, 4001); }
}
