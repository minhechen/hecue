import assert from "node:assert/strict";
import { test } from "node:test";
import type { ServiceCheck } from "@hecue/contracts";
import { initialRequest } from "../tools/host/service.ts";
import { judgeService, type ServiceReading } from "../tools/project/service.ts";

test("a bound socket can start listening after the first connection is refused", async () => {
  let attempts = 0;
  let writes = 0;
  const result = await initialRequest(async () => {
    if (++attempts === 1) throw Object.assign(new Error(), { code: "ECONNREFUSED", syscall: "connect" });
    return ++writes;
  }, AbortSignal.timeout(3_000));
  assert.deepEqual([result, attempts, writes], [1, 2, 1]);
});

test("startup never retries ambiguous writes or continues after cancellation", async () => {
  for (const [code, syscall] of [
    ["ECONNRESET", "read"], ["EPIPE", "write"], ["ECONNREFUSED", "write"], ["ETIMEDOUT", "connect"],
  ]) {
    const error = Object.assign(new Error("request failed"), { code, syscall });
    let tries = 0;
    await assert.rejects(initialRequest(async () => { tries++; throw error; }, AbortSignal.timeout(500)),
      cause => cause === error);
    assert.equal(tries, 1);
  }
  const controller = new AbortController();
  let attempts = 0;
  await assert.rejects(initialRequest(async () => {
    attempts++;
    controller.abort();
    throw Object.assign(new Error(), { code: "ECONNREFUSED", syscall: "connect" });
  }, controller.signal), { name: "AbortError" });
  assert.equal(attempts, 1);
});

const check: ServiceCheck = {
  kind: "service", id: "persist", expectation: "Reopen a saved task.", entry: "server.cjs",
  requests: [
    { method: "POST", path: "/tasks", body: '{"title":"Pack"}', status: 201, response: "created", restart: false },
    { method: "GET", path: "/tasks", body: "", status: 200, response: '{"saved":true,"title":"Pack"}', restart: true },
  ],
  database: { table: "tasks", columns: ["id", "title"], rows: [[1, "Pack"], [2, null]] },
};
const reading: ServiceReading = {
  responses: [
    { status: 201, body: "created", restarted: false },
    { status: 200, body: '{ "title": "Pack", "saved": true }', restarted: true },
  ],
  rows: [[2, null], [1, "Pack"]],
};

test("server acceptance requires the exact observed responses and all stored rows", () => {
  assert.equal(judgeService(check, reading), true);
  for (const rows of [null, [], [[2, null]], [[2, null], [2, null]], [[1, "Pack"], [2, ""]]]) {
    assert.equal(judgeService(check, { ...reading, rows }), false);
  }
  const first = reading.responses[0]!;
  const second = reading.responses[1]!;
  for (const responses of [
    [{ ...first, status: 202 }, second],
    [{ ...first, body: "created\n" }, second],
    [first, { ...second, body: '{"saved":false,"title":"Pack"}' }],
  ]) assert.equal(judgeService(check, { ...reading, responses }), false);
});

test("service replay refuses malformed and incomplete observations", () => {
  for (const invalid of [
    null, false, { responses: reading.responses }, { ...reading, accepted: true }, { ...reading, rows: [[1]] },
    { ...reading, rows: [["x", true]] }, { ...reading, responses: [] },
    ...[{ restarted: false }, { status: 101 }, { body: 3 }, { body: "a".repeat(65537) }, { verdict: true }].map(change =>
      ({ ...reading, responses: [reading.responses[0], { ...reading.responses[1], ...change }] })),
  ]) assert.throws(() => judgeService(check, invalid), /Invalid service observation/);
});

test("a stateless service has no database evidence and still requires every HTTP result", () => {
  const status: ServiceCheck = {
    kind: "service", id: "status", expectation: "Report that the service is ready.", entry: "app.mjs",
    requests: [{ method: "GET", path: "/status", body: "", status: 200, response: "ready", restart: false }],
  };
  const observation = { responses: [{ status: 200, body: "ready", restarted: false }], rows: null };
  assert.equal(judgeService(status, observation), true);
  assert.throws(() => judgeService(status, { ...observation, rows: [] }), /Invalid service observation/);
  assert.equal(judgeService(status, {
    ...observation, responses: [{ status: 500, body: "ready", restarted: false }],
  }), false);
});

test("different JSON integer identifiers beyond safe precision never compare equal", () => {
  const value: ServiceCheck = {
    kind: "service", id: "id", expectation: "Preserve the exact integer identifier.", entry: "app.js",
    requests: [{ method: "GET", path: "/id", body: "", status: 200, response: '{"id":9007199254740992}', restart: false }],
  };
  const reading = { responses: [{ status: 200, body: '{"id":9007199254740993}', restarted: false }], rows: null };
  assert.equal(judgeService(value, reading), false);
});
