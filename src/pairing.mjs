import { connect, createServer } from 'node:tls';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import manifest from '../package.json' with { type:'json' };
import { createIdentity } from './pair-identity.mjs';
import { internetCode, localAddress, makeCode, privateAddress, qrImage, readCode, readInternetCode } from './pair-code.mjs';
import { bridgeOrigin, joinBridge, workerOrigin } from './internet.mjs';
import { startDirect } from './direct.mjs';

const protocol = 'hecue-direct/1';
const options = {
  minVersion:'TLSv1.3', maxVersion:'TLSv1.3', ALPNProtocols:[protocol],
  // Both peers present per-pair, self-signed certificates. Authentication is
  // by explicit comparison on first use and exact certificate pin thereafter.
  rejectUnauthorized:false,
};
const hash = data => createHash('sha256').update(data).digest('hex');
const validHash = s => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const maxFrame = 8 * 1024 * 1024;
const inviteLifetime = 300_000;
const key = 'directPairV1';
const driveKey = 'desktopDriveV1';
function check(value) {
  if (!value) throw new Error('Invalid pairing state');
}

// Length-prefixed JSON. Before authentication only small handshake messages
// are accepted. Allocate memory as bytes arrive, never for a claimed length.
function frames(socket, allowed, handle, fail) {
  let length = 0, parts = [], target = 4, header = true;
  socket.on('data', chunk => {
    try {
      while (chunk.length && !socket.destroyed) {
        const n = Math.min(target - length, chunk.length);
        parts.push(chunk.subarray(0,n));
        length += n;
        chunk = chunk.subarray(n);
        if (length !== target) continue;
        const data = Buffer.concat(parts,length);
        parts = [];
        length = 0;
        if (header) {
          target = data.readUInt32BE();
          check(target > 0 && target <= (allowed() ? maxFrame : 2048));
        } else {
          target = 4;
          handle(JSON.parse(data.toString('utf8')));
        }
        header = !header;
      }
    } catch (error) { fail(error); }
  });
  return message => {
    check(!socket.destroyed && socket.writableLength < 2 * maxFrame);
    const data = Buffer.from(JSON.stringify(message));
    check(data.length <= maxFrame);
    const prefix = Buffer.allocUnsafe(4);
    prefix.writeUInt32BE(data.length);
    socket.write(Buffer.concat([prefix, data]));
  };
}

export function createPairing(store, {
  address, lifetime = inviteLifetime, retryMs = 3500, heartbeatMs, bridge = process.env.HECUE_BRIDGE,
  freeBridge = manifest.hecueBridge, WebSocketClient,
} = {}) {
  // A process override pins the operator's origin, including a deliberate
  // null to disable Internet pairing. A bundled service is only an option.
  const custom = bridge === undefined;
  const configured = bridgeOrigin(bridge);
  const shared = custom && workerOrigin(freeBridge);
  let origin = configured;
  const drive = () => ![undefined,'null'].includes(store.setting(driveKey));
  // Only an explicit local test fixture may request a loopback invitation.
  const loopback = address === '127.0.0.1';
  // Desktop and setup can share one archive. An old process must never
  // recreate a link that another process forgot or replaced.
  let persisted = store.setting(key);
  let saved = JSON.parse(persisted || 'null');
  let state = saved ? 'offline' : 'idle', error = null;
  let session, server, current, expiring, retry, closed = false, generation = 0, failures = 0;
  const candidates = new Set();
  const transports = new Set();
  const receipt = JSON.parse(store.setting('directReceipt') || 'null');
  let stats = { sent:0, received:0, lastSync:saved && receipt?.fingerprint === saved.fingerprint ? receipt.lastSync : null };

  function reconcile() {
    if (closed) return false;
    const latest = store.setting(key);
    if (latest === persisted) return true;
    reset();
    persisted = latest;
    saved = JSON.parse(latest || 'null');
    stats = { sent:0, received:0, lastSync:null };
    if (saved) resume();
    return false;
  }
  function persist(value) {
    const next = JSON.stringify(value);
    check(store.replaceSetting(key,persisted,next,value ? driveKey : null));
    persisted = next;
    saved = value;
  }

  function status(image = true) {
    reconcile();
    const hosting = state === 'hosting';
    const selected = saved?.room ? bridgeOrigin(saved.origin) : origin;
    return {
      state, error, role:session?.role || null, peer:saved?.peer || null, ...stats,
      bridge:selected ? new URL(selected).host : null, custom, mode:session?.room ? 'internet' : 'direct', drive:drive(),
      freeBridge:shared ? new URL(shared).host : null,
      ...(hosting ? { code:session.code, ...(image ? { qr:session.qr } : {}) } : {}),
      ...(session?.expiresAt && !saved ? { expiresAt:new Date(session.expiresAt).toISOString() } : {}),
      ...(['verify','waiting'].includes(state) ? { verification:current.verification } : {}),
    };
  }
  function reset() {
    generation++;
    clearTimeout(expiring);
    clearTimeout(retry);
    retry = null;
    current?.direct?.close();
    clearInterval(current?.heartbeat);
    current = null;
    for (const socket of [...candidates,...transports]) socket.destroy();
    candidates.clear();
    transports.clear();
    if (server) server.close();
    server = session = null;
    origin = configured;
    state = 'idle';
    error = null;
  }
  function abort(reason) {
    reset();
    state = 'error';
    error = reason;
    return status();
  }
  function scheduleReconnect(reason) {
    if (closed || !saved) return;
    error = reason;
    state = 'offline';
    if (session?.role === 'host' && server?.listening) return;
    clearTimeout(retry);
    // Keep brief network changes quick. During a prolonged shared outage,
    // stagger retries so a fleet of clients doesn't exhaust the next quota.
    let delay = retryMs;
    if (session?.room) {
      const free = session.provider === 'free';
      delay = Math.min(free ? 300000 : 60000, retryMs * 2 ** Math.min(failures++, 8));
      if (free && failures > 2) delay *= 0.75 + Math.random() * 0.25;
    }
    retry = setTimeout(resume, delay).unref();
  }
  function checkExpiry() {
    if (!saved && session && session.expiresAt <= Date.now()) return true;
    return false;
  }
  function begin(details) {
    reset();
    stats = { sent:0, received:0, lastSync:null };
    session = { ...details, identity:createIdentity(), expiresAt:Date.now() + lifetime };
    expiring = setTimeout(() => abort('expired'), lifetime).unref();
    state = 'connecting';
  }

  function attach(socket) {
    if (!reconcile() || !session) return socket.destroy();
    const epoch = generation;
    const isHost = session.role === 'host';
    const pinned = !!saved;
    const fingerprint = socket.getPeerCertificate()?.fingerprint256;
    if (!fingerprint || socket.alpnProtocol !== protocol || current ||
        (pinned && fingerprint !== saved.fingerprint) || checkExpiry()) {
      socket.destroy();
      if (!isHost && !current && !session.room) {
        if (pinned) scheduleReconnect('unavailable');
        else abort('unavailable');
      }
      return;
    }
    const link = { socket, fingerprint };
    let phase = 'hello', ownNonce, commitment;
    function fail(cause) {
      if (epoch !== generation || closed) return;
      const active = current === link;
      socket.destroy();
      if (!active && isHost) return;
      if (active) {
        clearInterval(link.heartbeat);
        link.direct?.close();
        current = null;
      }
      const reason = cause?.code === 'LIMIT' ? 'limit' : cause ? 'failed' : 'disconnected';
      if (saved) scheduleReconnect(reason);
      else abort(reason);
    }
    candidates.add(socket);
    if (!session.room) socket.setNoDelay(true);
    socket.setTimeout(10000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      candidates.delete(socket);
      clearInterval(link.heartbeat);
      if (epoch === generation && !closed && current === link) fail();
      else if (epoch === generation && !closed && !isHost && !current && !session.room && phase === 'hello') {
        if (pinned) scheduleReconnect('unavailable');
        else abort('unavailable');
      }
    });
    function ready() {
      check(current === link && !checkExpiry());
      phase = 'identity';
      send({ type:'identity', device:store.setting('device') });
    }
    function authorize() {
      check(phase === 'verify' && current === link && !checkExpiry() && !link.local);
      link.local = true;
      state = 'waiting';
      send({ type:'accept' });
      if (link.remote) ready();
    }
    link.authorize = authorize;
    function receive(msg) {
      check(msg && epoch === generation && reconcile() && !checkExpiry());
      if (phase === 'hello') {
        check(!current && msg.type === 'hello' && msg.resume === pinned && msg.role !== session.role);
        if (!pinned && isHost) check(msg.code === session.code);
        current = link;
        if (!pinned) state = 'connecting';
        if (isHost) send({ type:'hello', resume:pinned, role:'host' });
        if (pinned) return ready();
        phase = 'commit';
        ownNonce = randomBytes(32).toString('hex');
        send({ type:'commit', digest:hash(ownNonce) });
        return;
      }
      check(current === link);
      if (phase === 'commit') {
        check(msg.type === 'commit' && validHash(msg.digest));
        commitment = msg.digest;
        phase = 'reveal';
        send({ type:'reveal', nonce:ownNonce });
        return;
      }
      if (phase === 'reveal') {
        check(msg.type === 'reveal' && validHash(msg.nonce) && hash(msg.nonce) === commitment);
        const binding = socket.exportKeyingMaterial(32, 'EXPORTER-Hecue-pair-v1', Buffer.alloc(0));
        const nonces = isHost ? [ownNonce,msg.nonce] : [msg.nonce,ownNonce];
        const digits = parseInt(hash(binding.toString('hex') + nonces.join('')).slice(0,12),16) % 1_000_000;
        link.verification = String(digits).padStart(6,'0');
        phase = state = 'verify';
        socket.setTimeout(0); // The invitation timer covers human comparison.
        return;
      }
      if (phase === 'verify') {
        check(msg.type === 'accept' && !link.remote);
        link.remote = true;
        if (link.local) ready();
        return;
      }
      if (phase === 'identity') {
        check(msg.type === 'identity' && typeof msg.device === 'string' && msg.device.trim().length &&
          msg.device.length <= 128 && !/[\x00-\x1f\x7f]/.test(msg.device));
        const { address, port, identity, role } = session;
        if (!pinned) {
          // Reconnection uses a fresh, private rendezvous derived inside the
          // verified TLS session. The original QR cannot locate this pair again.
          const endpoint = session.room
            ? { origin, provider:session.provider, room:socket.exportKeyingMaterial(32, 'EXPORTER-Hecue-resume-v1', Buffer.alloc(0)).toString('hex') }
            : { address, port };
          persist({ ...endpoint, identity, role, fingerprint, peer:msg.device });
        }
        clearTimeout(expiring);
        session = saved;
        phase = 'exchange';
        state = 'connected';
        failures = 0;
        error = null;
        // TLS idle timeouts are also reset by our own writes. Check inbound
        // activity separately so a silently broken route cannot look healthy.
        let lastRead = Date.now();
        socket.on('data', () => { lastRead = Date.now(); });
        const interval = heartbeatMs ?? (session.provider === 'free' ? 30000 : 15000);
        const grace = interval * (session.provider === 'free' ? 2 : 3);
        socket.setTimeout(grace);
        link.heartbeat = setInterval(() => {
          if (Date.now() - lastRead >= grace) return fail();
          try { send({ type:'ping' }); } catch (err) { fail(err); }
        }, interval).unref();
        link.direct = startDirect(store,send, result => {
          stats = result;
          store.set('directReceipt', JSON.stringify({fingerprint,lastSync:result.lastSync}));
        }, fail, session.room ? 'internet' : 'direct');
        return;
      }
      if (msg.type !== 'ping') link.direct.handle(msg);
    }
    const write = frames(socket, () => phase === 'exchange', receive, fail);
    const send = message => {
      check(epoch === generation && reconcile());
      write(message);
    };
    if (!isHost) send({ type:'hello', resume:pinned, role:'join', code:session.code });
  }

  function rendezvous() {
    if (!origin || !validHash(session.room) || (saved && saved.origin !== origin)) {
      if (!saved) abort('bridge');
      else error = 'bridgeChanged';
      return;
    }
    const epoch = generation;
    const active = () => generation === epoch && !closed;
    let wait, transport;
    function ended() {
      clearTimeout(wait);
      transports.delete(transport);
      if (!active() || retry) return;
      if (current) {
        clearInterval(current.heartbeat);
        current.direct?.close();
        current = null;
      }
      if (saved) scheduleReconnect('bridge');
      else abort('bridge');
    }
    try {
      transport = joinBridge({ origin, room:session.room, role:session.role,
        identity:session.identity, options, WebSocketClient }, {
        waiting() {
          if (!active()) return;
          if (saved) error = null;
          else if (session.role === 'host') {
            session.qr = qrImage(session.code);
            state = 'hosting';
          } else {
            wait = setTimeout(() => { if (active()) abort('notFound'); }, 20000).unref();
          }
        },
        secure(socket) {
          clearTimeout(wait);
          if (!active()) return socket.destroy();
          attach(socket);
        },
        ended,
      });
      transports.add(transport);
    } catch { ended(); }
  }

  function startInternet(role, code, { provider = custom ? 'own' : 'fixed', worker }) {
    let endpoint;
    if (custom && provider === 'own') {
      endpoint = workerOrigin(worker);
      if (!endpoint || endpoint === shared) return abort('worker');
    } else if (custom && provider === 'free' && !worker) {
      endpoint = shared;
    } else if (!custom && provider === 'fixed' && !worker) {
      endpoint = configured;
    }
    if (!endpoint) return abort('bridge');
    begin({ role, code, provider, room:hash('hecue/invite/v1/' + code) });
    origin = endpoint;
    rendezvous();
  }

  function dial() {
    const epoch = generation;
    const socket = connect({ ...options, ...session.identity, host:session.address, port:session.port });
    candidates.add(socket);
    let attached = false;
    socket.setTimeout(8000, () => socket.destroy());
    socket.once('secureConnect', () => {
      if (epoch !== generation || closed) return socket.destroy();
      attached = true;
      attach(socket);
    });
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      candidates.delete(socket);
      if (attached || epoch !== generation || closed) return;
      if (saved) scheduleReconnect('unavailable');
      else abort('unavailable');
    });
  }

  async function listen() {
    const epoch = generation;
    for (let i = 0; i < 6; i++) {
      if (!saved) session.port = randomInt(49152,65536);
      const instance = createServer({
        ...options, ...session.identity, requestCert:true, handshakeTimeout:8000,
      }, socket => {
        if (closed || epoch !== generation || (!loopback && !privateAddress(socket.remoteAddress))) return socket.destroy();
        attach(socket);
      });
      server = instance;
      instance.maxConnections = 6;
      instance.on('connection', socket => {
        transports.add(socket);
        socket.once('close', () => transports.delete(socket));
      });
      const issue = await new Promise(resolve => {
        instance.once('error',resolve);
        instance.once('close', () => resolve(new Error('Stopped')));
        instance.listen(session.port,session.address, () => resolve(null));
      });
      if (epoch !== generation || closed) { instance.close(); return; }
      if (!issue) {
        instance.on('error', () => {
          if (epoch !== generation) return;
          if (!saved) abort('network');
          else { reset(); scheduleReconnect('network'); }
        });
        if (!saved) {
          session.code = makeCode(session.address,session.port,loopback);
          session.qr = qrImage(session.code);
          state = 'hosting';
        }
        return;
      }
      if (saved || issue.code !== 'EADDRINUSE') break;
    }
    if (saved) scheduleReconnect('network');
    else abort('network');
  }
  function resume() {
    if (!saved || closed || !reconcile()) return;
    reset();
    session = saved;
    state = 'offline';
    if (saved.room) {
      if (custom) origin = saved.provider === 'free' ? shared : workerOrigin(saved.origin);
      return rendezvous();
    }
    if (!(loopback ? saved.address === address : privateAddress(saved.address)) ||
        !Number.isInteger(saved.port) || saved.port < 49152 || saved.port > 65535) {
      error = 'network';
      return;
    }
    if (saved.role === 'host') listen().catch(() => scheduleReconnect('network'));
    else dial();
  }

  async function action(path, body) {
    check(!closed && reconcile());
    if (path === 'forget') {
      check(saved);
      persist(null);
      store.set('directReceipt','null');
      reset();
      stats = { sent:0, received:0, lastSync:null };
    } else {
      check(!saved);
      if (path === 'cancel') reset();
      else if (drive()) return abort('drive');
      else if (path === 'confirm') {
        check(state === 'verify' && current?.verification === body.verification);
        current.authorize();
      } else {
        check(state === 'idle' || state === 'error');
        if (path === 'host' && body.mode === 'internet') {
          startInternet('host',internetCode(),body);
        } else if (path === 'join' && body.mode === 'internet') {
          const code = readInternetCode(body.code);
          if (!code) return abort('invalid');
          startInternet('join',code,body);
        } else if (body.mode && body.mode !== 'direct') {
          return abort('invalid');
        } else if (path === 'host') {
          const host = address ?? localAddress();
          if (!host || (!privateAddress(host) && !loopback)) return abort('network');
          begin({ role:'host', address:host });
          await listen();
        } else if (path === 'join') {
          const endpoint = readCode(body.code, loopback);
          if (!endpoint || (loopback && endpoint.address !== address)) return abort('invalid');
          begin({ role:'join', ...endpoint });
          dial();
        } else throw new Error('Unknown pairing action');
      }
    }
    return status();
  }
  if (saved) resume();
  const watcher = setInterval(() => {
    try { reconcile(); } catch { reset(); }
  },2000).unref();
  return { status, action, close() { closed = true; clearInterval(watcher); reset(); } };
}
