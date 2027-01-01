import { randomInt, randomUUID } from "node:crypto";
import {
  closeSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync,
  renameSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { parseProject, type ProjectSpec, type WebCheck } from "@hecue/contracts";
import { manifest } from "./host/workspace.ts";
import { createProject } from "./project/plan.ts";
import { dispatch } from "./runtime/dispatch.ts";
import { describe, sha } from "./runtime/evidence.ts";
import { append, load, type History } from "./runtime/journal.ts";
import { report } from "./runtime/report.ts";
import {
  apply, assignment, design, digest, exact, object, observation, requireStudy, summary, widths,
  type Event, type Ledger, type Packet, type Protocol, type Study,
} from "./study/first-use.ts";

function template() {
  return {
    version: 1, mode: "rehearsal", prompt: "Save a copy of the full ledger for your accountant.",
    entry: "index.html", limitMs: 60000, writer: "author", moderator: "facilitator",
    verifier: "observer", designer: "reviewer", calibration: null, positive: null, counterexample: null,
    files: ["index.html"],
    checks: [{ kind: "web", id: "ledger", entry: "index.html", expectation: "Save one complete ledger.",
      actions: [{ action: "click", selector: "#save" }],
      assertion: { selector: "#status", property: "text", equals: "Saved" },
      download: { name: "ledger.csv", content: "Item,Amount\nTea,2\n" } }],
  };
}

function prepare(data: unknown) {
  object(data);
  const { version, mode, prompt, limitMs, writer, moderator, verifier, designer, calibration, positive,
    counterexample, entry, files, checks } = data;
  exact(data, { version, mode, prompt, limitMs, writer, moderator, verifier, designer, calibration,
    positive, counterexample, entry, files, checks });
  requireStudy(version === 1 && (mode === "rehearsal" || mode === "participant") && typeof prompt === "string" &&
    typeof limitMs === "number" && Number.isSafeInteger(limitMs) && limitMs > 0 && limitMs <= 600000 &&
    typeof entry === "string", "Check the study mode, prompt, entry and calibrated time limit");
  const roles = [writer, moderator, verifier, designer];
  requireStudy(roles.every(id => typeof id === "string" && /^[a-z][a-z0-9-]{0,47}$/.test(id)) &&
    new Set(roles).size === 4, "Use distinct independent role aliases");
  const refs = [calibration, positive, counterexample];
  requireStudy(mode === "participant" ? refs.every(digest) && new Set(refs).size === 3 : refs.every(r => r === null),
    "Provide three distinct digests for calibration and reference materials only for a participant study");
  requireStudy(Array.isArray(checks) && checks.length > 0 && checks.length <= 12, "Choose 1 to 12 independent Web checks");
  const spec = parseProject({ projectId: "experience", request: prompt, files, writable: [entry], share: [],
    checks: checks.flatMap((c: unknown) => {
      object(c);
      requireStudy(c.kind === "web" && c.entry === entry && typeof c.id === "string" &&
        !("width" in c) && !("height" in c), "Use Web checks on the study entry without viewport fields");
      return widths.map(view => ({ ...c, ...view, id: c.id + "-" + view.width }));
    }) });
  const target = spec.checks[0] as WebCheck;
  requireStudy(target.actions.some(a => "selector" in a && a.action !== "waitForText" && a.action !== "probeClick") &&
    !(target.download && "failFirst" in target.download && target.download.failFirst) &&
    (target.download || !spec.checks.some(c => c.kind === "web" && c.download)),
    "Make the first check the ordinary first-use journey, including any required download");
  const { files: _files, checks: _checks, ...protocol } = data;
  return { protocol: protocol as Protocol, spec };
}

function bytes(file: string, max = 1024 * 1024) {
  const info = lstatSync(file);
  requireStudy(info.isFile() && info.nlink === 1 && info.size <= max, "Use bounded regular files without links");
  return readFileSync(file);
}

function read(file: string): unknown {
  return JSON.parse(bytes(file).toString("utf8"));
}

function savedFile(file: string) {
  const info = lstatSync(file);
  requireStudy(info.isFile() && info.nlink === 1, "Select a regular file without links");
  // Expected downloads are capped at 4 MiB. An oversized selection is already
  // known to be wrong. Count it without loading its contents or dropping a row.
  const limit = 4 * 1024 * 1024;
  return info.size > limit ? "oversized" : sha(bytes(file, limit));
}

function store(file: string, value: unknown) {
  writeFileSync(file, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx", flush: true });
}

function syncDirectory(dir: string) {
  const fd = openSync(dir, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

// Persist the exclusive event before advancing a separate replay checkpoint.
// A crash between writes leaves a mismatch. Never rebuild it from the log.
function checkpoint(root: string, count: number, head: string) {
  syncDirectory(join(root, "records"));
  const next = join(root, "checkpoint.next");
  store(next, { count, head });
  renameSync(next, join(root, "checkpoint.json"));
  syncDirectory(root);
}

function shuffled(order: number[]) {
  for (let i = order.length - 1; i > 0; --i) {
    const j = randomInt(i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

function packet(root: string, h: History, spec: ProjectSpec): Packet {
  const data = report(root, h);
  const first = data.builds[0];
  const check = spec.checks[0] as WebCheck;
  requireStudy(first && data.mode === "project" && data.builds.length === 1 && !first.patch &&
    first.buildId === data.plan.inputDigest && !first.missing.length && !data.meter &&
    data.plan.request === spec.request && data.plan.project, "Missing or changed automated preflight");
  exact(data.plan.project.files, spec.files);
  exact(data.plan.project.checks.filter(c => c.id !== "verify-reopen"), spec.checks);
  const file = first.artifacts.find(a => a.file === first.attemptId + "/evidence/" + check.id + ".download");
  requireStudy(!check.download || file || data.status !== "passed", "Missing expected file");
  return { id: data.taskId, buildId: first.buildId, head: h.digest, attempt: first.attemptId,
    status: data.status, expectedFile: file?.sha256 ?? null };
}

async function start(dir: string, config: unknown, original: string, revised: string) {
  const { protocol, spec } = prepare(config);
  const root = join(realpathSync(dirname(dir)), basename(dir));
  const sources = [original, revised].map(d => realpathSync(d));
  requireStudy(sources[0] !== sources[1] && sources.every(d => !root.startsWith(d + sep)),
    "Use two distinct projects and a fresh private study directory outside both");
  mkdirSync(root, { mode: 0o700 });
  const tasks = join(root, "packets");
  const order = shuffled([0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  const designOrder = shuffled([0, 1]);
  const planned = [];
  for (const source of sources) {
    const id = "p-" + randomUUID();
    const history = await createProject(tasks, id, source, spec);
    planned.push({ id, history, folder: join(tasks, id) });
  }
  const originalInput = join(planned[0]!.folder, "input"), revisedInput = join(planned[1]!.folder, "input");
  requireStudy(spec.files.some(file =>
    !readFileSync(join(originalInput, file)).equals(readFileSync(join(revisedInput, file)))),
    "Selected builds have identical content");
  for (const check of spec.checks) {
    if (check.kind === "web" && check.download && "source" in check.download) {
      const asset = check.download.source;
      const [left, right] = planned.map(p => describe(join(p.folder, "input"), asset));
      exact(left, right);
    }
  }
  // Freeze both inputs and the allocation before the first observer runs.
  const schedule = { config, order, designOrder, planned: planned.map(({ id, history }) =>
    ({ id, build: history.state.plan.inputDigest })) };
  store(join(root, "protocol.json"), schedule);
  const packets: Packet[] = [];
  for (const { folder, history } of planned) {
    const grant = await append(folder, history, { type: "approved", grant: randomUUID(),
      expires: Date.now() + history.state.plan.budget.totalMs });
    await dispatch(folder, grant, ["--action", "verify", "--run"]);
    packets.push(packet(folder, await load(folder), spec));
  }
  if (packets.every(p => p.status === "passed")) exact(packets[0]!.expectedFile, packets[1]!.expectedFile);
  const anchor = { protocol: describe(root, "protocol.json").sha256, packets };
  store(join(root, "anchor.json"), anchor);
  const head = describe(root, "anchor.json").sha256;
  mkdirSync(join(root, "records"), { mode: 0o700 });
  store(join(root, "records", "0.json"), { head });
  checkpoint(root, 0, head);
  return summary({ protocol, packets, order, designOrder }, { head, sessions: [], designs: [] });
}

async function reopen(root: string) {
  for (const part of [root, join(root, "packets"), join(root, "records")]) {
    requireStudy(lstatSync(part).isDirectory(), "Expected a private study directory without links");
  }
  const head = describe(root, "anchor.json").sha256;
  const ledger: Ledger = { head, sessions: [], designs: [] };
  const records = join(root, "records");
  exact(read(join(records, "0.json")), { head });
  const schedule = read(join(root, "protocol.json"));
  object(schedule);
  const { config, order, designOrder, planned } = schedule;
  const { protocol, spec } = prepare(config);
  requireStudy(Array.isArray(planned) && planned.length === 2 && Array.isArray(order) && Array.isArray(designOrder),
    "Incomplete allocation");
  exact([...order].sort(), [0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  exact([...designOrder].sort(), [0, 1]);
  const packets: Packet[] = [];
  for (const row of planned) {
    object(row);
    requireStudy(typeof row.id === "string" && /^p-[a-f0-9-]{36}$/.test(row.id), "Invalid packet");
    const folder = join(root, "packets", row.id);
    requireStudy(lstatSync(folder).isDirectory() && lstatSync(join(folder, "state.sqlite")).isFile(),
      "Invalid packet storage");
    const p = packet(folder, await load(folder), spec);
    exact(row, { id: p.id, build: p.buildId });
    const input = join(folder, "input");
    requireStudy(manifest(input) === p.buildId && !readdirSync(input).includes(".git"), "Study source changed");
    packets.push(p);
  }
  exact(read(join(root, "anchor.json")), { protocol: describe(root, "protocol.json").sha256, packets });
  const study: Study = { protocol, packets, order, designOrder };
  const count = readdirSync(records).length;
  requireStudy(count > 0 && count <= 27, "Unexpected study records");
  for (let i = 1; i < count; i++) {
    const row = read(join(records, i + ".json"));
    object(row);
    object(row.event);
    apply(study, ledger, row.event as Event);
    exact(row, { event: row.event, head: ledger.head });
  }
  requireStudy(!lstatSync(join(root, "checkpoint.next"), { throwIfNoEntry: false }), "Interrupted study checkpoint");
  const saved = read(join(root, "checkpoint.json"));
  object(saved);
  requireStudy(Object.keys(saved).length === 2 && saved.count === count - 1 && saved.head === ledger.head,
    "Study checkpoint disagrees with the record log");
  return { study, ledger, file: join(records, count + ".json"), count };
}

export async function experience(args: string[]) {
  const [command, dir = "", a = "", b = "", c, permission] = args;
  if (command === "template" && args.length === 1) return template();
  requireStudy(args.length >= 2 && args.every(arg => !!arg.trim()), "Check experience arguments");
  if (command === "start") {
    requireStudy(args.length === 6 && c && permission === "--approve",
      "Use start NEW_DIRECTORY PROTOCOL.json ORIGINAL REVISED --approve to execute two trusted projects locally");
    return start(resolve(dir), read(a), b, c);
  }
  const root = resolve(dir);
  const { study, ledger, file, count } = await reopen(root);
  if (args.length === 2) {
    if (command === "report") return summary(study, ledger);
    if (command === "form") return observation(study, ledger);
    if (command === "design") {
      requireStudy(summary(study, ledger).valid === 10, "Complete ten sessions first");
      return design(study, ledger);
    }
  }
  const assign = command === "assign" && args.length === 4;
  requireStudy(assign || (command === "record" && [3, 4].includes(args.length)), "Check experience arguments");
  const form = assign ? assignment(study, ledger, a, b) : read(a);
  object(form);
  requireStudy(assign || form.kind === "session" || form.kind === "design", "Use the generated observation form");
  const saved = !assign && b ? savedFile(b) : null;
  const event = { previous: ledger.head, form, saved };
  apply(study, ledger, event);
  // Exclusive creation prevents competing submissions for the same slot.
  store(file, { event, head: ledger.head });
  checkpoint(root, count, ledger.head);
  return assign ? observation(study, ledger) : summary(study, ledger);
}
