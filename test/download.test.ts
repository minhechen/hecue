import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProject, type WebCheck } from "@hecue/contracts";
import { judgeWeb, unavailableDownload, type WebReading } from "../tools/project/browser.ts";
import { counterexamples } from "../tools/project/counterexamples.ts";
import { isConclusive } from "../tools/project/quality.ts";
import { sha } from "../tools/runtime/evidence.ts";

const entry = "page.html";
const name = "data.csv";
const content = "id,quantity\nA,1\n";
const click = { action: "click", selector: "#save" } as const;
const check: WebCheck = {
  entry, kind: "web", id: "saved", width: 390, height: 844, expectation: "Download the selected report.",
  actions: [click], assertion: { selector: "output", property: "text", equals: "Downloaded" },
  download: { name, content },
};
const spec = { projectId: "report", request: check.expectation, files: [entry, name], writable: [entry], share: [] };
const file = { name, bytes: Buffer.byteLength(content), sha256: sha(content) };
const download = { file, count: 1, source: null, requests: 0, beforeRetry: 0, early: false };
const reading: WebReading = { actual: "Downloaded", completed: 1, failure: null, blockedRequests: 0, errors: 0, download };

test("accept only bounded independent download assertions with an explicit final activation", () => {
  const validate = (download: unknown, actions: unknown[] = [click]) =>
    parseProject({ ...spec, checks: [{ ...check, download, actions }] });
  const source = { name, source: name, failFirst: false };
  for (const valid of [check.download, file, source]) assert.doesNotThrow(() => validate(valid));
  for (const invalid of [
    { name }, { name, bytes: file.bytes }, { ...file, bytes: 4 * 1024 * 1024 + 1 },
    { name: "../other.csv", content }, { name, content: "" }, { ...file, content },
    { ...source, source: entry }, { ...source, source: "other.csv" }, { ...source, failFirst: true },
  ]) assert.throws(() => validate(invalid));
  assert.throws(() => validate(file, []));
  assert.throws(() => validate(file, [click, { action: "reload" }]));
  assert.throws(() => parseProject({ ...spec, writable: [entry, name], checks: [{ ...check, download: source }] }));
  assert.throws(() => validate({ ...source, failFirst: true },
    [click, { action: "waitForText", selector: "output", value: "Downloaded" }, click]));
  assert.doesNotThrow(() => validate({ ...source, failFirst: true },
    [click, { action: "waitForText", selector: "output", value: "Retry" }, click]));
});

test("judge the observed bytes and order, separating a lost observation from an absent download", () => {
  assert.equal(judgeWeb(check, reading), true);
  assert.throws(() => judgeWeb(check, { ...reading, download: undefined }), /download reading/);
  assert.throws(() => judgeWeb(check, { ...reading, download: { ...download, file: { ...file, name: "/private/report" } } }));
  assert.throws(() => judgeWeb(check, { ...reading, download: { ...download, extra: "fabricated" } }));
  for (const edit of [{ count: 2 }, { early: true }, { file: { ...file, bytes: 0, sha256: sha("") } }]) {
    assert.equal(judgeWeb(check, { ...reading, download: { ...download, ...edit } }), false);
  }
  for (const count of [0, 1]) {
    const unavailable = { ...reading, download: { ...download, count, file: null } };
    assert.equal(judgeWeb(check, unavailable), false);
    assert.equal(unavailableDownload(check, unavailable), count === 1);
    assert.equal(isConclusive(check, unavailable), count === 0);
  }
  const retry: WebCheck = { ...check, download: { name, source: name, failFirst: true },
    actions: [click, { action: "waitForText", selector: "output", value: "Retry" }, click] };
  for (const [beforeRetry, requests] of [[0, 2], [1, 1], [1, 2], [1, 3], [2, 2]] as const) {
    const source = { bytes: file.bytes, sha256: file.sha256 };
    assert.equal(judgeWeb(retry, { ...reading, completed: 3, download: { ...download, source, requests, beforeRetry } }),
      beforeRetry === 1 && requests === 2);
  }
});

test("omitting a save preserves reopen and removes its acknowledgement", () => {
  const reopen = { action: "reopen" } as const;
  const { download: _download, ...without } = check;
  const persist = { ...without, actions: [click, { action: "waitForText" as const, selector: "output", value: "Saved" }, reopen] };
  assert.deepEqual(counterexamples(persist), [{ kind: "omit-action", trial: { ...persist, actions: [reopen] } }]);
});
