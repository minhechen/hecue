import { lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { ServiceCheck } from "@hecue/contracts";
import type { Browser } from "playwright";
import { maxResponseBytes, withService } from "../host/service.ts";
import { snapshot } from "../host/workspace.ts";
import { observeForm, type FormReading } from "./service-form.ts";

type Row = readonly (string | number | null)[];
export type ServiceReading = {
  responses: { status: number; body: string; restarted: boolean }[];
  rows: Row[] | null;
  ui?: FormReading;
};

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid service observation");
}

function sorted(rows: readonly Row[]) {
  return rows.map(row => JSON.stringify(row)).sort();
}

function sameBody(expected: string, actual: string) {
  if (actual === expected) return true;
  function parse(text: string) {
    return JSON.parse(text, (_key, value: unknown) => {
      // Require byte equality when normal parsing could collapse distinct large integers.
      if (typeof value === "number" && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
        throw new Error("Unsafe numeric comparison");
      }
      return value;
    });
  }
  try { return isDeepStrictEqual(parse(expected), parse(actual)); }
  catch { return false; }
}

function validateRows(check: ServiceCheck, rows: Row[] | null) {
  valid(rows === null || (check.database && Array.isArray(rows) && rows.length <= 128));
  if (rows) {
    for (const row of rows) {
      valid(Array.isArray(row) && row.length === check.database!.columns.length);
      for (const value of row) {
        valid(value === null || (typeof value === "string" && value.isWellFormed()) || Number.isFinite(value));
      }
    }
  }
}

export function serviceOutcome(check: ServiceCheck, reading: unknown) {
  valid(reading && typeof reading === "object" &&
    Object.keys(reading).sort().join() === (check.ui ? "responses,rows,ui" : "responses,rows"));
  const { responses, rows, ui } = reading as ServiceReading;
  const steps = check.ui?.submit === "" ? check.requests.filter((_, i) => i !== 1) : check.requests;
  valid(Array.isArray(responses) && responses.length <= steps.length &&
    (check.ui || (responses.length === steps.length && responses.length > 0)));
  validateRows(check, rows);
  let matches = true;
  for (const [index, result] of responses.entries()) {
    const step = steps[index]!;
    valid(result && Object.keys(result).sort().join() === "body,restarted,status" &&
      Number.isInteger(result.status) && result.status >= 200 && result.status <= 599 &&
      typeof result.body === "string" && result.body.isWellFormed() && Buffer.byteLength(result.body) <= maxResponseBytes &&
      result.restarted === step.restart);
    if (result.status !== step.status || !sameBody(step.response, result.body)) matches = false;
  }
  valid(Buffer.byteLength(JSON.stringify(reading)) <= 1024 * 1024);
  if (check.database && rows && !isDeepStrictEqual(sorted(rows), sorted(check.database.rows))) matches = false;
  if (!check.ui) return matches && (!check.database || rows !== null) ? "met" : "violated";
  valid(ui && check.database && Object.keys(ui).sort().join() ===
    "before,blockedRequests,committed,edited,errors,feedback,fresh,initial,issue,notices,reloaded");
  validateRows(check, ui.before);
  validateRows(check, ui.committed);
  valid([ui.blockedRequests, ui.errors].every(n => Number.isSafeInteger(n) && n >= 0) &&
    (ui.issue === null || ["interaction", "observation"].includes(ui.issue)) &&
    Array.isArray(ui.notices) && ui.notices.length <= 32);
  const { initial, value, success, refusal } = check.ui;
  const saved = check.requests[1]!.status < 300;
  const expected = saved ? value : initial;
  const fields = [ui.initial, ui.edited, ui.feedback, ui.reloaded, ui.fresh];
  const wanted = [initial, value, saved ? success : refusal, expected, expected];
  const text = (v: unknown) => typeof v === "string" && v.length <= 16384 && v.isWellFormed();
  valid(fields.every(v => v === null || text(v)) && ui.notices.every(text));
  const prior = check.database.rows.map((row, i) => i === 0 ? [row[0]!, initial, ...row.slice(2)] : row);
  if (!matches || ui.issue === "interaction" || ui.blockedRequests || ui.errors ||
      fields.some((v, i) => v !== null && v !== wanted[i]) || ui.notices.includes(saved ? refusal : success) ||
      (ui.feedback !== null && !ui.notices.includes(ui.feedback)) ||
      (ui.before && !isDeepStrictEqual(sorted(ui.before), sorted(prior))) ||
      (ui.committed && !isDeepStrictEqual(sorted(ui.committed), sorted(check.database.rows)))) return "violated";
  if (!ui.before || !ui.committed || !rows || ui.issue || fields.includes(null) ||
      responses.length !== steps.length) return "unavailable";
  return "met";
}

export function judgeService(check: ServiceCheck, reading: unknown): boolean {
  return serviceOutcome(check, reading) === "met";
}

// Only the observer opens the committed store after the process group is gone.
// Recipes select a real table and named columns. They cannot supply SQL.
function inspect(file: string, check: NonNullable<ServiceCheck["database"]>): Row[] | null {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (!stat && !suffix) return null;
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024 * 1024)) {
      throw new Error("Invalid service database file");
    }
  }
  const db = new DatabaseSync(file, {
    readOnly: true, allowExtension: false, enableDoubleQuotedStringLiterals: false, timeout: 500,
    limits: { length: maxResponseBytes },
  });
  try {
    db.exec("PRAGMA trusted_schema = OFF");
    const table = db.prepare("SELECT type FROM pragma_table_list WHERE name = ? AND schema = 'main'").get(check.table);
    if (table?.type !== "table") return null;
    const fields = db.prepare("SELECT name FROM pragma_table_info(?)").all(check.table).map(item => item.name);
    if (check.columns.some(key => !fields.includes(key))) return null;
    const columns = check.columns.map(name => '"' + name + '"').join(",");
    const query = db.prepare('SELECT ' + columns + ' FROM "' + check.table + '" LIMIT 129');
    return query.all().map(row => check.columns.map(column => {
      const value = row[column];
      if (value === null || typeof value === "string" || typeof value === "number") return value;
      throw new Error("Unsupported service database value");
    }));
  } finally { db.close(); }
}

export async function observeService(
  check: ServiceCheck, work: string, signal: AbortSignal, expectedDigest: string,
  view?: { browser: Browser; files: readonly string[] },
): Promise<ServiceReading> {
  signal.throwIfAborted();
  if (process.platform !== "darwin") throw new Error("Service checks require macOS");
  if (check.entry.split("/").some(x => !x || x.startsWith(".") || x.includes("\\")) ||
      check.requests.length < 1 || check.requests.length > 12 || check.requests[0]?.restart ||
      check.requests.some(item => !/^\/(?!\/)[^\s#\\]*$/.test(item.path)) ||
      (check.database && [check.database.table, ...check.database.columns].some(key => !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(key)))) {
    throw new Error("Invalid service case");
  }
  // macOS Unix socket paths must fit sun_path, even for long user temporary paths.
  const root = mkdtempSync("/private/tmp/hecue-service-");
  const source = join(root, "app");
  const state = join(root, "state");
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  try {
    if (snapshot(work, source) !== expectedDigest) throw new Error("Service build drift");
    if (!lstatSync(join(source, check.entry), { throwIfNoEntry: false })?.isFile()) throw new Error("Missing service entry");
    mkdirSync(state, { mode: 0o700 });
    if (check.ui) {
      if (!view || !check.database) throw new Error("Missing form observer");
      return await observeForm(check, source, state, timeout, view, sameBody, () => inspect(join(state, "store.db"), check.database!));
    }
    const responses: ServiceReading["responses"] = [];
    while (responses.length < check.requests.length) {
      await withService(source, state, check.entry, timeout, async send => {
        do {
          const { method, path, body, restart } = check.requests[responses.length]!;
          responses.push({ ...await send({ method, path, body }), restarted: restart });
        } while (responses.length < check.requests.length && !check.requests[responses.length]!.restart);
      });
    }
    const rows = check.database ? inspect(join(state, "store.db"), check.database) : null;
    timeout.throwIfAborted();
    return { responses, rows };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
