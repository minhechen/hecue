// Local, role-separated scoring. The CLI never runs a supplied grader. Give
// the observer only the shuffled packet directories and its frozen rubric.
import { randomInt, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { manifest, snapshot } from "../host/workspace.ts";
import { describe, sha } from "../runtime/evidence.ts";
import { verifyReproduction } from "../runtime/deliver.ts";
import { verifyBundle, type report } from "../runtime/report.ts";

type Protocol = { version: 1; source: string; goal: string; observer: string; input: string;
  request: string; seal: string; total: number };
type Assignment = { protocol: string; delivery: string | null; packetIds: string[]; original: string;
  build: string | null; receipt: string | null; checkpoint?: true };

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function write(root: string, name: string, value: object) {
  writeFileSync(join(root, name), JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx", flush: true });
}
function read(root: string, name: string) {
  const { sha256 } = describe(root, name);
  const bytes = readFileSync(join(root, name));
  check(sha(bytes) === sha256, "File changed while reading");
  return JSON.parse(bytes.toString("utf8"));
}
function protocol(source: string, goal: string, observer: string, total: number): Protocol {
  check(Number.isSafeInteger(total) && total > 0 && total <= 1000000, "Expected a positive check count");
  check(!observer.startsWith(source + sep) && !goal.startsWith(source + sep) && observer !== goal,
    "Keep the private rubric and goal files separate from each other and the source");
  describe(dirname(goal), basename(goal));
  const request = readFileSync(goal, "utf8").replace(/\r?\n$/, "");
  check(request.trim() && readdirSync(source).length && !readdirSync(source).includes(".git"),
    "Supply a goal and a prepared source snapshot without Git metadata");
  return { version: 1, source, goal, observer, total, input: manifest(source),
    request: sha(request), seal: describe(dirname(observer), basename(observer)).sha256 };
}
function load(root: string): Protocol {
  const p: Protocol = read(root, "protocol.json");
  check(isDeepStrictEqual(protocol(p.source, p.goal, p.observer, p.total), p), "Frozen protocol changed");
  return p;
}
async function candidate(p: Protocol, directory: string) {
  const bundle = join(directory, "bundle");
  const receipt = read(directory, "receipt.json");
  await verifyBundle(bundle);
  const data: ReturnType<typeof report> = read(bundle, "report.json");
  const build = data.builds.at(-1);
  check(data.mode === "project" && data.phase === "finished" && data.status === "passed" &&
    !data.counterexample && data.meter?.usageComplete !== false && build?.patch &&
    p.input === data.plan.inputDigest && p.request === sha(data.plan.request) &&
    data.digest === receipt.digest && receipt.taskId === data.taskId && receipt.status === "passed" &&
    receipt.sequence === data.sequence && receipt.protocolVersion === 1 && receipt.mode === "project" &&
    receipt.releaseApproved === false && receipt.modelCalls === 0 &&
    receipt.manifest === describe(bundle, "manifest.json").sha256 && receipt.buildId === build.buildId &&
    build.buildId !== p.input && manifest(join(directory, "restored")) === build.buildId,
  "Expected a changed, replayed delivery matching the sealed source and goal");
  verifyReproduction(data, bundle, join(directory, "reproduced"), receipt.results);
  return { build: build.buildId, receipt: describe(directory, "receipt.json").sha256 };
}
async function pack(root: string, path: string) {
  const p = load(root);
  const delivery = path === "--missing" ? null : realpathSync(path);
  const candidateInfo = delivery ? await candidate(p, delivery) : { build: null, receipt: null };
  const original = randomUUID();
  const packetIds: string[] = delivery ? [original, randomUUID()] : [original];
  if (randomInt(2)) packetIds.reverse();
  const assignment: Assignment = { protocol: describe(root, "protocol.json").sha256, delivery,
    packetIds, original, checkpoint: true, ...candidateInfo };
  const folder = join(root, "packets");
  mkdirSync(folder, { mode: 0o700 });
  for (const id of packetIds) {
    const upstream = id === original;
    const digest = snapshot(upstream ? p.source : join(delivery!, "restored"), join(folder, id));
    check(digest === (upstream ? p.input : assignment.build), "Packet changed");
  }
  mkdirSync(join(root, "scores"), { mode: 0o700 });
  write(root, "private.json", assignment);
  return { packetIds, seal: p.seal, total: p.total, releaseApproved: false };
}

export function validateScore(raw: unknown, build: string, seal: string, total: number) {
  const data = raw as { build: string; seal: string; checks: { id: string; pass: boolean }[] };
  check(data?.build === build && data.seal === seal && Array.isArray(data.checks) &&
    data.checks.length === total, "Wrong subject, rubric or check count");
  const ids = new Set<string>();
  let passed = 0;
  for (const item of data.checks) {
    check(typeof item?.id === "string" && !!item.id.trim() && !ids.has(item.id) &&
      typeof item.pass === "boolean", "Every check needs a unique ID and a Boolean verdict");
    ids.add(item.id);
    if (item.pass) passed++;
  }
  return { ids: [...ids].sort(), reading: { build, passed, total, accepted: passed === total } };
}

async function evaluate(root: string, reveal: boolean) {
  const p = load(root);
  const a: Assignment = read(root, "private.json");
  const identity = a.delivery ? await candidate(p, a.delivery) : { build: null, receipt: null };
  check(a.protocol === describe(root, "protocol.json").sha256 && a.build === identity.build &&
    a.receipt === identity.receipt && a.packetIds.length === (a.delivery ? 2 : 1) &&
    a.packetIds.includes(a.original) && new Set(a.packetIds).size === a.packetIds.length &&
    a.packetIds.every(id => /^[0-9a-f-]{36}$/.test(id)), "Assignment changed");
  const folder = join(root, "scores");
  const scores = manifest(folder);
  const packets = join(root, "packets");
  check(lstatSync(packets).isDirectory(), "Expected an independent packet directory");
  check(isDeepStrictEqual(readdirSync(packets).sort(), [...a.packetIds].sort()) &&
    isDeepStrictEqual(readdirSync(folder).sort(), a.packetIds.map(id => id + ".json").sort()), "Incomplete packet set");
  const results = a.packetIds.map(id => {
    const build = manifest(join(packets, id));
    check(!readdirSync(join(packets, id)).includes(".git"), "Unexpected Git metadata in packet");
    check(build === (id === a.original ? p.input : a.build), "Packet drift");
    return validateScore(read(folder, id + ".json"), build, p.seal, p.total);
  });
  check(results.every(r => isDeepStrictEqual(r.ids, results[0]!.ids)), "Different checks across subjects");
  check(scores === manifest(folder), "Scores changed");
  const lock = { key: describe(root, "private.json").sha256, scores };
  const commitment = sha(JSON.stringify(lock));
  const locked = lstatSync(join(root, "lock.json"), { throwIfNoEntry: false });
  const checkpoint = lstatSync(join(root, "checkpoint.json"), { throwIfNoEntry: false });
  if (!reveal) {
    check(!locked && !checkpoint, "Score lock already started. Preserve the original study for audit.");
    // Claim the single lock attempt before writing its contents. An interrupted
    // write or a lost lock must never reopen the score files for replacement.
    write(root, "checkpoint.json", { commitment });
    write(root, "lock.json", lock);
    return { locked: true, packets: results.length, commitment, releaseApproved: false };
  }
  check(locked, checkpoint ? "Score lock is incomplete. Preserve the study for audit." : "Lock the scores before reporting.");
  // Older assignments and locks used a single file. Their recorded key and
  // external commitment remain authoritative without rewriting those studies.
  if (a.checkpoint || checkpoint) {
    check(checkpoint && isDeepStrictEqual(read(root, "checkpoint.json"), { commitment }), "Score checkpoint disagrees with the study");
  }
  check(isDeepStrictEqual(lock, read(root, "lock.json")), "Locked observations changed");
  const baseline = results.find(r => r.reading.build === p.input)!.reading;
  const revised = results.find(r => r.reading.build === a.build)?.reading ?? null;
  return { status: !revised ? "missing" : !revised.accepted ? "rejected" : baseline.accepted ? "inconclusive" : "passed",
    baseline, revised, seal: p.seal, commitment,
    humanAcceptance: "pending", releaseApproved: false };
}

export async function blind([action, dir, ...args]: string[]) {
  check(dir && dir.trim() && args.every(arg => arg.trim()), "Choose a study directory");
  const root = resolve(dir);
  if (action === "seal" && args.length === 5 && args[4] === "--approve") {
    const source = realpathSync(args[0]!);
    const target = join(realpathSync(dirname(root)), basename(root));
    check(!target.startsWith(source + sep), "Keep the study outside the source");
    const p = protocol(source, realpathSync(args[1]!), realpathSync(args[2]!), Number(args[3]));
    mkdirSync(target, { mode: 0o700 });
    write(target, "protocol.json", p);
    return { input: p.input, seal: p.seal, total: p.total, commitment: describe(target, "protocol.json").sha256 };
  }
  check(lstatSync(root).isDirectory(), "Expected an existing study");
  if (action === "pack" && args.length === 2 && args[1] === "--approve") return pack(root, args[0]!);
  if ((action === "lock" || action === "report") && !args.length) return evaluate(root, action === "report");
  throw new Error("Check blind arguments and approval with hecue --help");
}
