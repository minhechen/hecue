import { isDeepStrictEqual } from "node:util";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan } from "@hecue/contracts";
import { checkReceipt, sha } from "../runtime/evidence.ts";
import { verifySources } from "../runtime/sources.ts";
import { load } from "../runtime/journal.ts";
import { openMemory, type Entry, type Lesson, type Scope, type Source } from "./store.ts";

type Store = ReturnType<typeof openMemory>;
type Binding = NonNullable<Plan["memory"]>;

function taskRoot(home: string, id: string) {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id) || !lstatSync(home).isDirectory() ||
      !lstatSync(join(home, id)).isDirectory()) throw new Error("Invalid memory task");
  return join(home, id);
}

// A task ID changes on every request. Two copies with identical sources still
// have separate roots, and replacing a directory invalidates its previous grants.
function identity(directory: string) {
  const info = lstatSync(directory, { bigint: true });
  if (!info.isDirectory()) throw new Error("Expected a local project directory");
  return sha(JSON.stringify([realpathSync(directory), String(info.dev), String(info.ino)]));
}

async function observation(home: string, taskId: string, criterionId: string) {
  const root = taskRoot(home, taskId);
  const history = await load(root);
  const { plan, phase, receipts, active } = history.state;
  if (plan.taskId !== taskId || !plan.project || !plan.memory || phase !== "finished" || active || receipts.length < 2) {
    throw new Error("A scoped project with a verified repair is required");
  }
  const first = receipts[0]!, last = receipts.at(-1)!;
  for (const receipt of receipts) {
    const observed = checkReceipt(root, receipt, plan.inputDigest);
    if (observed.missing.length || observed.status !== (receipt === last ? "passed" : "failed")) {
      throw new Error("Source evidence is missing or has changed");
    }
    verifySources(root, receipt, plan);
  }
  const before = first.review.evidence.find(item => item.criterionId === criterionId);
  const after = last.review.evidence.find(item => item.criterionId === criterionId);
  if (before?.outcome !== "violated" || after?.outcome !== "met" || !last.patch || first.manifest === last.manifest ||
      !plan.project.checks.some(check => check.id === criterionId)) {
    throw new Error("Select an observed behavior that changed from failed to passed");
  }
  const source: Source = { taskId, criterionId, revision: plan.revision, observationId: after.id,
    buildId: last.manifest, receiptDigest: sha(JSON.stringify(receipts)) };
  return { scope: plan.memory.scope, source };
}

async function verifyEntry(home: string, entry: Entry) {
  const current = await observation(home, entry.source.taskId, entry.source.criterionId);
  if (!isDeepStrictEqual(entry.scope, current.scope) || !isDeepStrictEqual(entry.source, current.source)) {
    throw new Error("The lesson no longer matches the retained observation");
  }
}

async function retained(home: string, db: Store, id: string, expected?: Scope) {
  const entry = db.inspect(id);
  if (!entry || (expected && !isDeepStrictEqual(expected, entry.scope))) throw new Error("Lesson unavailable in this scope");
  await verifyEntry(home, entry);
  if (!isDeepStrictEqual(db.inspect(id), entry)) throw new Error("Lesson changed during lookup");
  return entry;
}

export async function memoryBinding(home: string, directory: string, args: string[]): Promise<Binding | undefined> {
  if (!args.length) return;
  const [flag, projectId, version, category, select, id] = args;
  if (flag !== "--scope" || !projectId || !version || !category ||
      !(args.length === 4 || (args.length === 6 && select === "--lesson" && id))) {
    throw new Error("Expected --scope PROJECT VERSION CATEGORY [--lesson ID]");
  }
  const scope = { projectId, version, category, rootDigest: identity(directory) };
  if (!id) return { scope };
  const db = openMemory(home);
  try {
    const { generation } = await retained(home, db, id, scope);
    return { scope, selection: { id, generation } };
  } finally { db.close(); }
}

// Never project lesson text, identifiers or prior answers into a model request.
// Resolve the current grant again before reserving the planning invocation.
export async function lessonRisk(home: string, plan: Plan) {
  const selected = plan.memory?.selection;
  if (!selected || plan.intent?.stage !== "mapped") return;
  const db = openMemory(home);
  try {
    const entry = await retained(home, db, selected.id, plan.memory!.scope);
    if (entry.generation !== selected.generation) throw new Error("Lesson corrected. Start a new task to use the revision.");
    return entry.lesson.risk;
  } finally { db.close(); }
}

function read(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 64 * 1024 || info.nlink !== 1) throw new Error("Expected a small local JSON file");
    return JSON.parse(readFileSync(fd, "utf8"));
  } finally { closeSync(fd); }
}

export async function memoryCommand(home: string, args: string[]) {
  const [action, id = "", a = "", b = "", c = "", consent] = args;
  if (!id || args.some(arg => !arg.trim())) throw new Error("Missing memory command arguments");
  if (action === "suggest" && args.length === 2) {
    const { state } = await load(taskRoot(home, id));
    if (!state.plan.memory) return [];
    if (state.plan.taskId !== id) throw new Error("Task mismatch");
    const db = openMemory(home);
    try {
      const result = [];
      for (const candidate of db.list(state.plan.memory.scope)) {
        try {
          const { lesson, id, source, generation } = await retained(home, db, candidate.id, state.plan.memory.scope);
          result.push({ id, generation, source, risk: lesson.risk, repair: lesson.repair,
            appliesWhen: lesson.appliesWhen, counterexample: lesson.counterexample });
        } catch { /* Stale evidence cannot support a suggestion. */ }
      }
      return result.filter(item => db.inspect(item.id)?.generation === item.generation);
    } finally { db.close(); }
  }
  if (action === "record") {
    if (args.length !== 6 || consent !== "--consent") throw new Error("Explicit memory consent required");
    const expiresAt = Date.parse(c);
    if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(c) || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() ||
        new Date(expiresAt).toISOString().slice(0, 10) !== c.slice(0, 10)) {
      throw new Error("Supply a future UTC expiration timestamp");
    }
    const { scope, source } = await observation(home, id, a);
    const db = openMemory(home);
    try { return db.record(scope, source, read(b) as Lesson, expiresAt); } finally { db.close(); }
  }
  const db = openMemory(home);
  try {
    if (action === "revoke" && args.length === 2) {
      db.revoke(id);
      return { id, revoked: true };
    }
    if (action === "restore" && args.length === 2) {
      return await db.restore(read(id), entry => verifyEntry(home, entry));
    }
    if (action === "inspect" && args.length === 2) return await retained(home, db, id);
    if (action === "correct" && args.length === 3) {
      const { generation } = await retained(home, db, id);
      return db.correct(id, read(a) as Lesson, generation);
    }
    if (action === "export" && args.length === 4 && b === "--approve") {
      const { generation } = await retained(home, db, id);
      const backup = db.exportBackup(id, generation);
      writeFileSync(a, JSON.stringify(backup, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      return { id, destination: a };
    }
    throw new Error("Check memory command arguments and approval flags");
  } finally { db.close(); }
}
