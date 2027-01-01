import { expect, test } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseProject, type ServiceCheck } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";
import { launchObserver } from "../tools/web/context.ts";
import { observeService, serviceOutcome } from "../tools/project/service.ts";
import { observeProject } from "../tools/project/observe.ts";
import { projectPlan } from "../tools/project/plan.ts";

test.skip(process.platform !== "darwin", "Private HTTP service isolation requires macOS");

const service = `
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(process.env.HECUE_DB);
  db.exec("CREATE TABLE IF NOT EXISTS prefs (owner TEXT PRIMARY KEY, frequency TEXT);" +
    "INSERT OR IGNORE INTO prefs VALUES ('alice', 'weekly'), ('bob', 'weekly')");
  require("node:http").createServer(async (req, res) => {
    if (req.url !== "/prefs/alice") return res.writeHead(404).end();
    if (req.method === "GET") {
      const row = db.prepare("SELECT frequency FROM prefs WHERE owner = 'alice'").get();
      return res.end(JSON.stringify(row));
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const { frequency } = JSON.parse(body);
    if (frequency === "never") return res.writeHead(422).end("{}");
    db.prepare("UPDATE prefs SET frequency = ? WHERE owner = 'alice'").run(frequency);
    res.end("{}");
  }).listen(process.env.HECUE_SOCKET);
`;

const page = `
  <label>Frequency<select id="field"><option>weekly</option><option>daily</option><option>never</option></select></label>
  <button>Save</button><p id="status"></p>
  <script>
    const request = '/prefs/alice';
    const field = document.querySelector('select');
    const notice = document.querySelector('p');
    fetch(request).then(r => r.json()).then(r => field.value = r.frequency);
    document.querySelector('button').onclick = async () => {
      const body = JSON.stringify({frequency:field.value});
      const result = await fetch(request, { method:'PUT', body });
      notice.textContent = result.ok ? 'Saved' : 'Save refused';
    };
  </script>`;

const files = ["main.cjs", "settings.html"];

function check(status: 200 | 409 | 422 = 200): ServiceCheck {
  const value = status === 422 ? "never" : "daily";
  const expected = status === 200 ? value : "weekly";
  const path = "/prefs/alice";
  const get = (frequency: string, restart = false) => ({
    path, method: "GET" as const, body: "", status: 200, response: JSON.stringify({ frequency }), restart,
  });
  return {
    entry: files[0]!, id: "form-" + status, kind: "service", expectation: "Verify response, feedback and stored state.",
    requests: [get("weekly"), { method: "PUT", path, body: JSON.stringify({ frequency: value }),
      status, response: "{}", restart: true }, get(expected), get(expected, true)],
    database: { table: "prefs", columns: ["owner", "frequency"], rows: [["alice", expected], ["bob", "weekly"]] },
    ui: { entry: files[1]!, width: 390, height: 844, field: "#field", submit: "button", notice: "#status",
      initial: "weekly", value, success: "Saved", refusal: "Save refused", injectRefusal: status === 409 },
  };
}

let dir: string;
test.beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "hecue-forms-")); });
test.afterEach(() => rmSync(dir, { recursive: true, force: true }));

function install(program = service, html = page) {
  writeFileSync(join(dir, files[0]!), program);
  writeFileSync(join(dir, files[1]!), html);
  return manifest(dir);
}

test("a real form round trip checks the store, both accounts, feedback and a clean browser session", async () => {
  const browser = await launchObserver();
  try {
    const observe = async (rule: ServiceCheck, program = service, html = page) =>
      observeService(rule, dir, AbortSignal.timeout(15_000), install(program, html), { browser, files });
    const rule = check();
    const good = await observe(rule);
    expect(serviceOutcome(rule, good)).toBe("met");
    expect(good.ui).toMatchObject({ initial: "weekly", edited: "daily", feedback: "Saved", reloaded: "daily",
      fresh: "daily", before: [["alice", "weekly"], ["bob", "weekly"]], committed: rule.database!.rows });
    expect(serviceOutcome(rule, { ...good, ui: { ...good.ui, fresh: null } })).toBe("unavailable");
    expect(serviceOutcome(rule, { ...good, rows: null })).toBe("unavailable");
    expect(serviceOutcome(rule, { ...good, ui: { ...good.ui, fresh: null, reloaded: "weekly" } })).toBe("violated");
    const stale = page.replace("field.value = r.frequency",
      "field.value = sessionStorage.frequency || 'weekly'").replace("const body =", "sessionStorage.frequency = field.value; const body =");
    const lost = await observe(rule, service, stale);
    expect(lost.ui).toMatchObject({ feedback: "Saved", reloaded: "daily", fresh: "weekly" });
    expect(serviceOutcome(rule, lost)).toBe("violated");
    const absent = page.replace("field.value = r.frequency", `{
      if (r.frequency === 'daily' && !sessionStorage.opened) field.remove();
      else field.value = r.frequency;
      sessionStorage.opened = 'true';
    }`);
    const held = await observe(rule, service, absent);
    expect(held.ui).toMatchObject({ issue: "observation", reloaded: "daily", fresh: null });
    expect(serviceOutcome(rule, held)).toBe("unavailable");
    const old = page.replace('id="status">', 'id="status">Saved');
    expect(serviceOutcome(rule, await observe(rule, service, old))).toBe("violated");
    const changed = await observe(rule, service.replace("frequency = ? WHERE owner = 'alice'", "frequency = ?"));
    expect(changed.ui?.fresh).toBe("daily");
    expect(serviceOutcome(rule, changed)).toBe("violated");
    const invalid = await observe(rule, service, page.replace("method:'PUT'", "method:'PATCH'"));
    expect(invalid.ui?.blockedRequests).toBeGreaterThan(0);
    expect(serviceOutcome(rule, invalid)).toBe("violated");
    expect(browser.contexts()).toHaveLength(0);
  } finally { await browser.close(); }
});

test("both real and injected refusals leave both accounts intact and cannot claim success", async () => {
  const browser = await launchObserver();
  try {
    for (const rule of [check(409), check(422)]) {
      const observe = (html: string) =>
        observeService(rule, dir, AbortSignal.timeout(15_000), install(service, html), { browser, files });
      const refused = await observe(page);
      expect(serviceOutcome(rule, refused)).toBe("met");
      expect(refused.ui).toMatchObject({ feedback: "Save refused", reloaded: "weekly", fresh: "weekly" });
      expect(refused.rows).toEqual(refused.ui!.before);
      const falseSuccess = await observe(page.replace("const result =", "notice.textContent = 'Saved'; const result ="));
      expect(falseSuccess.ui?.feedback).toBe("Save refused");
      expect(serviceOutcome(rule, falseSuccess)).toBe("violated");
    }
  } finally { await browser.close(); }
});

test("strict review separately checks both requests and detects omission of the submit action", async () => {
  const digest = install();
  const spec = parseProject({
    projectId: "form", request: "Save the preference across sessions and show an error on refusal.",
    requires: ["account-save", "refused-save"], files, share: [], writable: [files[1]], checks: [check(), check(409)],
  });
  const plan = projectPlan("form", digest, spec, undefined, undefined, undefined, "strict-v1");
  const output = mkdtempSync(join(tmpdir(), "hecue-form-result-"));
  try {
    expect(plan.environmentId).toContain("chromium-");
    const records = await observeProject(plan, dir, output, digest, AbortSignal.timeout(50_000));
    expect(records.map(r => [r.criterionId, r.outcome])).toEqual([
      ["form-200", "met"], ["form-409", "met"], ["acceptance-review", "met"], ["direct-evidence", "met"],
    ]);
    for (const id of ["form-200", "form-409"]) {
      const { quality } = JSON.parse(readFileSync(join(output, id + ".json"), "utf8"));
      expect(quality.trials.length).toBe(1);
      expect(quality.trials[0].kind).toBe("omit-submit");
      expect(quality.trials[0].reading.responses).toHaveLength(3);
    }
  } finally { rmSync(output, { recursive: true, force: true }); }
});
