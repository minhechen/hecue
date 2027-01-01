import { createHash } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { parsePlan, parseReview } from "@hecue/contracts";
import { replay, transition, type Event, type State } from "@hecue/kernel";

export type Head = { sequence: number; digest: string };
export type History = Head & { rows: Row[]; events: Event[]; state: State };
export type Row = Head & { body: string };
export type Request = { file: string; op: "read" | "append" | "backup" | "upgrade";
  row?: Row; expected?: Head; backup?: string };

function access(request: Request): Promise<Row[]> {
  if (existsSync(request.file) && !lstatSync(request.file).isFile()) throw new Error("Invalid journal file");
  const script = new URL(import.meta.url.endsWith(".ts") ? "./writer.ts" : "./writer.mjs", import.meta.url);
  return new Promise((resolve, reject) => {
    const worker = new Worker(script, { workerData: request, execArgv: ["--disable-warning=ExperimentalWarning"] });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => reject(new Error("Storage worker stopped without a response: " + code)));
  });
}

function digest(previous: string, sequence: number, body: string) {
  return createHash("sha256").update(JSON.stringify([previous, sequence, body])).digest("hex");
}

function decode(body: string): Event {
  const { version, rules, event } = JSON.parse(body);
  if (rules !== "assessment-1") throw new Error("Unsupported decision rules");
  if (version !== 1) throw new Error("Unsupported event version");
  if (event.type === "planned" || event.type === "revised" || event.type === "prepared") event.plan = parsePlan(event.plan);
  if (event.type === "received") event.receipt.review = parseReview(event.receipt.review);
  if (event.type === "reviewed" || event.type === "judged") event.review = parseReview(event.review);
  return event;
}

export async function load(root: string): Promise<History> {
  return fromRows(await access({ file: join(root, "state.sqlite"), op: "read" }));
}

export function fromRows(rows: Row[]): History {
  let previous = "";
  const events = rows.map(({ body, sequence, digest: actual }, index) => {
    if (sequence !== index + 1 || digest(previous, sequence, body) !== actual) {
      throw new Error("Journal integrity check failed");
    }
    previous = actual;
    return decode(body);
  });
  return { rows, events, sequence: rows.length, digest: previous, state: replay(events) };
}

export async function append(root: string, history: History | undefined, event: Event): Promise<History> {
  const expected = { sequence: history?.sequence ?? 0, digest: history?.digest ?? "" };
  const sequence = expected.sequence + 1;
  const body = JSON.stringify({ version: 1, rules: "assessment-1", event });
  const accepted = decode(body);
  const state = transition(history?.state, accepted);
  if (history && state === history.state) return history;
  const row = { sequence, body, digest: digest(expected.digest, sequence, body) };
  await access({ op: "append", file: join(root, "state.sqlite"), expected, row });
  return { rows: [...(history?.rows ?? []), row], sequence, digest: row.digest, events: [...(history?.events ?? []), accepted], state };
}

// A delayed receipt adds history without changing the running attempt. Any
// other intervening event, including a grant change, invalidates this start.
export function sameDispatch(locked: History, current: History) {
  if (locked.digest === current.digest) return true;
  return current.sequence > locked.sequence && current.rows[locked.sequence - 1]?.digest === locked.digest &&
    current.events.slice(locked.sequence).every(e => e.type === "received" &&
      locked.state.stoppedAttempts?.some(s => s.operation.id === e.receipt.review.task.attemptId));
}

// Only retry recording an already observed effect. A stale reservation must never be retried.
type Effect = Extract<Event, { type: "metered" | "unlaunched" | "stopped" | "received" | "judged" }>;
export async function recordEffect(root: string, event: Effect, basis?: History) {
  let history = basis ?? await load(root);
  for (let i = 0; ; i++) {
    try {
      return await append(root, history, event);
    } catch (error) {
      if (i >= 3 || !(error instanceof Error) || !error.message.includes("Concurrent task update")) throw error;
      history = await load(root);
    }
  }
}

export async function backup(root: string, destination: string) {
  await load(root);
  const backup = join(destination, "state.sqlite");
  if (existsSync(backup)) throw new Error("Use a new backup location");
  await access({ op: "backup", file: join(root, "state.sqlite"), backup });
  return load(destination);
}

export async function upgradeCopy(root: string, destination: string) {
  const original = await backup(root, destination);
  await access({ op: "upgrade", file: join(destination, "state.sqlite") });
  const upgraded = await load(destination);
  if (original.digest !== upgraded.digest) throw new Error("Upgrade changed history");
  return upgraded;
}
