import { randomUUID } from "node:crypto";
import { linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { manifest } from "../host/workspace.ts";
import { describe } from "./evidence.ts";
import { outcomes } from "./outcomes.ts";
import { load, type History } from "./journal.ts";
import { exportBundle, report, verifyBundle } from "./report.ts";

export function eligible(root: string, history: History, data = report(root, history)) {
  if (data.mode !== "project" || !data.plan.project || data.taskId !== basename(root)) {
    throw new Error("Delivery requires a project task");
  }
  if (!data.grant || data.grant.expires <= Date.now()) throw new Error("Delivery requires a valid task grant");
  if (data.counterexample) throw new Error("Delivery blocked by a confirmed defect. Strengthen the checks and reassess both builds.");
  if (data.meter && !data.meter.usageComplete) throw new Error("Resolve incomplete model usage before delivery");
  if (data.builds.some(build => build.missing.length)) throw new Error("Missing or changed evidence in the project history");
  if (data.phase !== "finished" || data.status !== "passed" || data.active || data.suspended ||
      history.state.controlDiscrepancy || !data.builds.length) {
    throw new Error("Delivery requires a finished, passing project");
  }
  return data;
}

async function checkHead(root: string, expected: History) {
  const current = await load(root);
  if (current.digest !== expected.digest || current.sequence !== expected.sequence) {
    throw new Error("Task changed during delivery");
  }
  if (!current.state.grant || current.state.grant.expires <= Date.now()) throw new Error("Delivery grant expired");
}

export function createDestination(root: string, requested: string) {
  const path = resolve(requested);
  const parent = realpathSync(dirname(path));
  const home = lstatSync(realpathSync(dirname(root)));
  // Compare directory identities so aliases and case-insensitive paths cannot enter task storage.
  for (let dir = parent; ; dir = dirname(dir)) {
    const info = lstatSync(dir);
    if (info.dev === home.dev && info.ino === home.ino) throw new Error("Choose a destination outside task storage");
    if (dirname(dir) === dir) break;
  }
  const destination = join(parent, basename(path));
  try {
    mkdirSync(destination, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error("Destination already exists (EEXIST). Choose a new directory. Existing files were preserved.");
    }
    throw error;
  }
  return destination;
}

// Install a complete receipt without replacing an existing file, even after an interrupted write.
function complete(destination: string, receipt: object) {
  const pending = join(destination, ".pending-" + randomUUID());
  writeFileSync(pending, JSON.stringify(receipt, null, 2) + "\n", { mode: 0o600, flag: "wx", flush: true });
  try {
    linkSync(pending, join(destination, "receipt.json"));
  } finally {
    try { unlinkSync(pending); } catch { /* A leftover temporary link does not change the result. */ }
  }
}

export function verifyReproduction(data: ReturnType<typeof report>, bundle: string, reproduced: string,
                                   results: Awaited<ReturnType<typeof verifyBundle>>["results"]) {
  if (!Array.isArray(results) || results.length !== data.builds.length) throw new Error("Incomplete build history");
  for (const [i, build] of data.builds.entries()) {
    const result = results[i]!;
    const expectedResults = build.review.evidence.filter(e => e.method === "artifact")
      .map(({ criterionId, outcome }) => ({ criterionId, outcome }));
    if (!result || result.restored !== true || result.buildId !== build.buildId || !expectedResults.length ||
        !isDeepStrictEqual(result.fresh, expectedResults) ||
        manifest(join(reproduced, "build-" + i)) !== build.manifest) throw new Error("Replay build drift");
    // Earlier files can change while later builds are running.
    for (const { criterionId } of result.fresh) {
      const file = criterionId + ".json";
      const actual = join(reproduced, "evidence-" + i);
      describe(actual, file);
      const expected = join(bundle, build.attemptId, "evidence", file);
      if (!isDeepStrictEqual(JSON.parse(readFileSync(expected, "utf8")), JSON.parse(readFileSync(join(actual, file), "utf8")))) {
        throw new Error("Replay evidence changed for " + criterionId);
      }
    }
  }
}

// Keep delivery separate from assurance. A passing baseline can require
// no change, and the advisory policy can still have outstanding findings.
export function deliverySummary(data: ReturnType<typeof report>) {
  const { review, improved, preserved, regressed } = outcomes(data);
  const changed = data.builds.at(-1)?.buildId !== data.plan.inputDigest;
  const inspect = review?.cases.length || review?.experience === "review" || review?.acceptance === "review";
  const next = inspect
    ? "Inspect flagged checks and experience findings in bundle/REPORT.md before relying on this copy."
    : changed ? "Inspect the restored files and tested scope in bundle/REPORT.md."
      : "The original passed without an edit. Check the tested scope in bundle/REPORT.md.";
  return { changed, improved, preserved, regressed, ...(review && { review }), next, humanAcceptance: "pending" as const };
}

export async function deliverProject(root: string, history: History, requested: string, approved: boolean) {
  if (!approved) throw new Error("Use --approve to export the project and rerun its local checks");
  const data = eligible(root, history);
  const destination = createDestination(root, requested);
  const bundle = join(destination, "bundle");
  const restored = join(destination, "restored");
  const reproduced = join(destination, "reproduced");
  const buildId = data.builds.at(-1)!.buildId;
  let stage = "export";
  try {
    const exported = exportBundle(root, history, bundle, true);
    stage = "verification";
    const snapshot = manifest(bundle);
    await verifyBundle(bundle);
    stage = "reproduction";
    // Replay the entire history before exposing a restored candidate. A failure
    // on the original build must reproduce its actual reading, not just its verdict.
    const { results } = await verifyBundle(bundle, reproduced);
    verifyReproduction(data, bundle, reproduced, results);
    stage = "restoration";
    await checkHead(root, history);
    await verifyBundle(bundle, restored, true);
    if (manifest(restored) !== buildId || manifest(bundle) !== snapshot ||
        describe(bundle, "manifest.json").sha256 !== exported.manifest) throw new Error("Delivery files changed");
    stage = "final task check";
    eligible(root, history);
    await checkHead(root, history);
    const receipt = {
      protocolVersion: 1, mode: data.mode, taskId: data.taskId, status: "passed", releaseApproved: false,
      ...deliverySummary(data),
      modelCalls: 0, digest: data.digest, sequence: data.sequence, buildId, manifest: exported.manifest,
      destination, bundle, restored, reproduced, results, ...(data.reproduction && { reproduction: data.reproduction }),
    };
    stage = "receipt creation";
    complete(destination, receipt);
    return receipt;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown error";
    throw new Error("Local delivery failed during " + stage + ". " + reason +
      ". No receipt issued. Inspect the partial files in " + destination + " and retry in a new directory.");
  }
}
