import { isUtf8 } from "node:buffer";
import { lstatSync, realpathSync, unlinkSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { isolated } from "./isolation.ts";
import { runProcess } from "./process.ts";

export const maxResponseBytes = 64 * 1024;

type RequestInput = { method: string; path: string; body: string };

function read(socketPath: string, input: RequestInput, signal: AbortSignal) {
  const { method, path, body } = input;
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const headers = body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {};
    const req = request({
      socketPath, method, path, headers, agent: false, maxHeaderSize: 16 * 1024,
      signal: AbortSignal.any([signal, AbortSignal.timeout(3_000)]),
    }, response => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("error", reject);
      response.on("data", (chunk: Buffer) => {
        if ((size += chunk.length) > maxResponseBytes) response.destroy(new Error("HTTP response exceeds limit"));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        const bytes = Buffer.concat(chunks);
        if (!response.complete || !response.statusCode || !isUtf8(bytes)) {
          reject(new Error("Incomplete or invalid service response"));
        } else resolve({ status: response.statusCode, body: bytes.toString() });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

// A Unix socket can appear between bind and listen. Retry only a refused
// connection, before the server could have received any part of the request.
export async function initialRequest<T>(send: () => Promise<T>, startup: AbortSignal): Promise<T> {
  for (;;) {
    startup.throwIfAborted();
    try {
      return await send();
    } catch (error) {
      const failure = error as NodeJS.ErrnoException;
      if (failure?.code !== "ECONNREFUSED" || failure.syscall !== "connect") throw error;
      await delay(15, undefined, { signal: startup });
    }
  }
}

// Each restart uses a distinct process. The only listener is a private Unix
// socket. No TCP bind, DNS, outbound connection, or inherited credentials.
export async function withService(
  source: string, state: string, entry: string, signal: AbortSignal,
  interact: (send: (input: RequestInput) => ReturnType<typeof read>) => Promise<void>,
) {
  signal.throwIfAborted();
  const host = isolated(source, process.execPath);
  const data = realpathSync(state);
  const socket = join(data, "http.sock");
  const db = join(data, "store.db");
  const literal = (value: string) => "(literal " + JSON.stringify(value) + ")";
  const allowed = [socket, db, db + "-wal", db + "-journal", db + "-shm"].map(literal).join(" ");
  const policy = host.args[1] + `
    (deny file-write* (subpath ${JSON.stringify(host.cwd)}))
    (allow file-read* ${literal(data)})
    (allow file-read* file-write* ${allowed})
    (allow network-bind network-inbound ${literal(socket)})`;
  const stop = new AbortController();
  const exited = new AbortController();
  const quit = AbortSignal.any([signal, stop.signal]);
  const active = AbortSignal.any([signal, exited.signal, AbortSignal.timeout(3_000)]);
  const worker = runProcess({
    ...host, args: ["-p", policy, host.args[2]!, "--permission", "--allow-fs-read=" + host.cwd,
      "--allow-fs-read=" + data, "--allow-fs-write=" + data, "--no-addons", "--no-global-search-paths",
      "--max-old-space-size=128", "--", entry],
    env: { ...host.env, HOME: data, TMPDIR: data, HECUE_SOCKET: socket, HECUE_DB: db,
      PORT: socket, DB_PATH: db, DATABASE_PATH: db },
    signal: quit, timeoutMs: 15_000, maxBytes: 128 * 1024, input: "",
  }).then(() => new Error("Service exited before verification completed"), (error: Error) => error)
    .then(error => { exited.abort(error); return error; });
  try {
    // Never make a speculative readiness request that could change application state.
    for (;;) {
      active.throwIfAborted();
      const info = lstatSync(socket, { throwIfNoEntry: false });
      if (info) {
        if (!info.isSocket()) throw new Error("Expected a dedicated service socket");
        break;
      }
      await delay(15, undefined, { signal: active });
    }
    const connected = AbortSignal.any([signal, exited.signal]);
    let first = true;
    await interact(input => {
      if (!first) return read(socket, input, connected);
      first = false;
      return initialRequest(() => read(socket, input, connected), active);
    });
    connected.throwIfAborted();
  } finally {
    // An acknowledged mutation must be durable before an abrupt process restart.
    stop.abort();
    const failure = await worker;
    if (failure.message !== "Host canceled") throw failure;
    if (lstatSync(socket, { throwIfNoEntry: false })) unlinkSync(socket);
    signal.throwIfAborted();
  }
}
