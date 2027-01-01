import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { runProcess } from "../tools/host/process.ts";

function fixture(t: TestContext, source: string) {
  const cwd = mkdtempSync(join(tmpdir(), "hecue-child-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return { file: process.execPath, cwd, env: {}, args: ["-e", source], input: "", timeoutMs: 5000 };
}

test("a host receives literal arguments and stdin with only the selected environment", async t => {
  const child = fixture(t, `
    const fs = require("node:fs");
    console.log(JSON.stringify([process.argv[1], process.env.VALUE, process.env.HOME, fs.readFileSync(0, "utf8")]));
    console.error("diagnostic");
    process.exitCode = 19;
  `);
  const argument = "spaced * $VALUE";
  const input = "multi-byte café";
  child.args.push(argument);
  const result = await runProcess({ ...child, input, env: { VALUE: "selected" } });
  assert.deepEqual(JSON.parse(result.stdout), [argument, "selected", null, input]);
  assert.equal(result.stderr, "diagnostic\n");
  assert.equal(result.code, 19);
  assert.equal(result.signal, null);
});

test("only valid budgets dispatch and canceled requests never start", async t => {
  const child = fixture(t, 'require("node:fs").writeFileSync("started", "1")');
  await assert.rejects(runProcess({ ...child, signal: AbortSignal.abort("private") }), /^Error: Host canceled$/);
  for (const limits of [{ timeoutMs: 0 }, { timeoutMs: Infinity }, { maxBytes: -1 }, { maxBytes: 1.5 }]) {
    await assert.rejects(runProcess({ ...child, ...limits }), /Invalid host process limits/);
  }
  assert.equal(existsSync(join(child.cwd, "started")), false);
});

test("launch and stdin failures reject with redacted errors", async t => {
  const child = fixture(t, 'process.exit(0)');
  for (const file of [join(child.cwd, "private-missing"), "private\0invalid"]) {
    await assert.rejects(runProcess({ ...child, file }), /^Error: Host launch failed$/);
  }
  await assert.rejects(runProcess({ ...child, input: "x".repeat(6 * 1024 * 1024) }), /^Error: Host input interrupted$/);
});

test("the output budget counts bytes across both streams", async t => {
  const child = fixture(t, 'process.stdout.write("é");process.stderr.write("err")');
  const accepted = await runProcess({ ...child, maxBytes: 5 });
  assert.equal(accepted.stdout, "é");
  assert.equal(accepted.stderr, "err");
  await assert.rejects(runProcess({ ...child, maxBytes: 4 }), /output exceeds limit/);
});

test("an overproducing host is stopped immediately and its abort listener is removed", async t => {
  const child = fixture(t, `
    require("node:fs").writeFileSync("pid", String(process.pid));
    process.stderr.write("private diagnostic");
    setTimeout(() => {}, 10000);
  `);
  const { signal } = new AbortController();
  await assert.rejects(runProcess({ ...child, signal, maxBytes: 4 }), /^Error: Host output exceeds limit$/);
  assert.equal(getEventListeners(signal, "abort").length, 0);
  const pid = Number(readFileSync(join(child.cwd, "pid"), "utf8"));
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

// Both processes inherit the new process group. Each has its own backstop timer.
function tree(t: TestContext, leave = false) {
  const child = fixture(t, `
    const { spawn } = require("node:child_process");
    const fs = require("node:fs");
    const worker = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], {stdio:"inherit"});
    // The parent aborts as soon as "ready" exists. Publish both PIDs atomically.
    fs.writeFileSync("pids.tmp", JSON.stringify([process.pid, worker.pid]));
    fs.renameSync("pids.tmp", "ready");
    if (${leave}) process.exit(0);
    setTimeout(() => {}, 10000);
  `);
  const path = join(child.cwd, "ready");
  return {
    child, path,
    confirmStopped() {
      const [leader, worker] = JSON.parse(readFileSync(path, "utf8"));
      for (const pid of [leader, worker, -leader]) {
        assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      }
    },
  };
}

test("aborting a running host waits for both the leader and its worker to disappear", async t => {
  const { child, path, confirmStopped } = tree(t);
  const controller = new AbortController();
  const stopped = assert.rejects(runProcess({ ...child, signal: controller.signal }), /^Error: Host canceled$/);
  for (let i = 0; i < 250 && !existsSync(path); i++) await sleep(10);
  controller.abort(new Error("private"));
  await stopped;
  confirmStopped();
});

test("timeout reaps the whole group before returning", async t => {
  const { child, confirmStopped } = tree(t);
  await assert.rejects(runProcess({ ...child, timeoutMs: 1200 }), /timed out/);
  confirmStopped();
});

test("leader exit cannot leave a worker holding the output stream", async t => {
  const { child, confirmStopped } = tree(t, true);
  await assert.rejects(runProcess(child), /left a running worker/);
  confirmStopped();
});
