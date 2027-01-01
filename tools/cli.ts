import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, realpathSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { menu, selection } from "./actions.ts";
import { appearance } from "./appearance.ts";
import { route } from "./route.ts";
import { dispatch } from "./runtime/dispatch.ts";
import { schedule } from "./runtime/schedule.ts";
import { parsePlan, projectSchema } from "@hecue/contracts";
import { needsJudgment, planningStep, replay } from "@hecue/kernel";
import { challengeProject } from "./project/challenge.ts";
import { discover } from "./project/discover.ts";
import { createIntent, createProject } from "./project/plan.ts";
import { localVersion, probeLocal } from "./host/local.ts";
import { probeCodex } from "./host/index.ts";
import { append, load, upgradeCopy, type History } from "./runtime/journal.ts";
import { deliverProject } from "./runtime/deliver.ts";
import { report, exportBundle, verifyBundle, summary } from "./runtime/report.ts";
import { template, attachReview } from "./runtime/review.ts";
import { memoryBinding, memoryCommand } from "./memory/service.ts";
import { createTask, executeManaged, managedWriter, perform, recover } from "./runtime/run.ts";

const examples = join(import.meta.dirname, import.meta.url.endsWith(".ts") ? "../examples/web" : "examples/web");
const home = resolve(process.env.HECUE_HOME || ".hecue");
const help = `Hecue 0.0.1 · Outcome-Driven Agent Framework

In chat, type the lowercase name and select hecue from the suggestions.
  Codex CLI or IDE skill    $hecue
  Codex plugin actions      $hecue:  (type a prefix such as $hecue:pl to find $hecue:plan)
  Codex or ChatGPT plugin   @hecue  (where the plugin picker is available)
  Cursor Agent              /hecue
  VS Code Copilot Chat      /hecue
  Claude Code               /hecue
Hecue accepts mixed-case shortcuts when forwarded. The client controls picker search.
If the picker is unavailable, ask "Use Hecue to check whether settings survive a reload."
The client needs access to the CLI and project. Selection does not approve a run.

In a terminal, use hecue COMMAND with no chat prefix.

  doctor
  schema
  actions
  appearance [01|02|03|04|05|reset|sync|--edit]
  appearance [--assistant ID] [--skills ID]
  route ROOT "REQUEST" [--action NAME]
  dispatch ID [--action NAME] [--run [--proposal DIRECTORY]]
  scan ROOT "REQUEST"
  task ID ROOT "REQUEST" codex TOTAL_CALLS [LIMIT] [--strict-review] [--outcome-review WRITER REVIEWER] [--scope PROJECT VERSION CATEGORY [--lesson ID]]
  prepare ID
  demo poster|settings ID
  plan poster|settings ID [handoff]
  revise ID PLAN.json ACTOR REASON
  plan poster|settings ID codex MAX_CALLS [--stop-tokens N | --hard-limit-micros N]
  project ID ROOT SPEC.json [(codex | local) MAX_CALLS [LIMIT]] [--strict-review] [--scope PROJECT VERSION CATEGORY]
  challenge ID REFERENCE REJECTED NEW_DIRECTORY --approve
  memory record TASK CRITERION LESSON.json EXPIRES_UTC --consent
  memory inspect|revoke ID
  memory suggest TASK
  memory correct ID LESSON.json
  memory export ID FILE --approve
  memory restore FILE
  approve ID [--use-local | --send-synthetic | --send-project | --send-task | --send-task-with-memory | --send-outcomes]
  extend ID NEW_TOTAL_CALLS --send-outcomes
  execute ID
  run ID
  repair ID [TRUSTED_PROPOSAL_DIRECTORY]
  show|inspect|replay|pause|resume|revoke|cancel|recover ID
  reconcile ID ATTEMPT --confirmed-stopped
  template ID U1|V1
  review ID FORM.json
  deliver ID NEW_DIRECTORY --approve
  export ID NEW_DIRECTORY --approve
  verify BUNDLE
  reproduce BUNDLE NEW_DIRECTORY
  restore BUNDLE NEW_DIRECTORY
  migrate ID NEW_JOURNAL_DIRECTORY

Appearance shows local preferences and paths. Use --edit for the local picker.
Both groups default to logo 02. Use 01 to 05 for logos or --assistant 20 for the portrait.
If needsSync is true, save or sync to replace the old assistant default with 02.
Use sync after upgrading, then refresh the client from the personal source.
Route is a read-only chat preview. Use --action auto when the client already consumed the selector.
Dispatch previews an existing task. --run advances only approved work. Explicit actions narrow the scope.
Use a fresh lowercase ID. Demo authorizes only an offline example and fixture repair.
Project mode defaults to offline handoff. Inspect the selected files and checks before approval.
New projects repeat passing checks and probe altered inputs locally. --strict-review makes review mandatory.
Challenge runs only the frozen functional checks on two trusted copies. Only a measured detection exits zero.
Deliver verifies a finished project, reruns all deterministic checks and restores locally. Only receipt.json marks success.
Delivery calls no model, preserves recorded review opinions and never publishes or approves a release.
Run only trusted, non-sensitive projects. A project export includes the full selected input and cases.
The local writer needs HECUE_LLAMA_HOME and authored checks. It runs offline on Apple silicon.
Codex needs a separate approval. Calls use the signed local ChatGPT client.
TOTAL_CALLS is 3 to 5, or 4 to 8 with --outcome-review. The latter requires two distinct model names.
Only --send-outcomes approves sending rendered screenshots and measured values to the reviewer. Prepare stops before the baseline.
New outcome tasks send fixed repair hints. Execute can spend a build and a call on one automatic edit correction.
MAX_CALLS for authored checks is 1 to 3. LIMIT is --stop-tokens N or --hard-limit-micros N.
A token stop applies between invocations. Money caps block dispatch.
Memory is off unless scoped. Only a selected risk category may enter planning.`;

function approve(root: string, h: History, model = false) {
  return append(root, h, { type: "approved", ...(model && { model }), grant: randomUUID(), expires: Date.now() + h.state.plan.budget.totalMs });
}

function read(file: string) {
  if (!lstatSync(file).isFile() || lstatSync(file).size > 512 * 1024) throw new Error("Invalid record");
  return JSON.parse(readFileSync(file, "utf8"));
}

function limits(args: string[], planning = false, judging = false) {
  if (args.length !== 1 && args.length !== 3) throw new Error("Check arguments with hecue --help");
  const [count = "", option, amount] = args;
  if (!(judging ? /^[4-8]$/ : planning ? /^[3-5]$/ : /^[1-3]$/).test(count) || (args.length === 3 && (!option ||
      !["--stop-tokens", "--hard-limit-micros"].includes(option) || !amount ||
      !/^(0|[1-9][0-9]*)$/.test(amount) || !Number.isSafeInteger(Number(amount)) ||
      (option === "--stop-tokens" && !Number(amount))))) throw new Error("Invalid managed limits");
  return { maxCalls: Number(count),
    ...(option === "--stop-tokens" && { maxTokens: Number(amount) }),
    ...(option === "--hard-limit-micros" && { hardLimitMicros: Number(amount) }) };
}

async function main([command, ...args]: string[]) {
  if (command === "appearance") return appearance(args);
  if (command === "memory") return memoryCommand(home, args);
  const reviewAt = command === "task" ? args.indexOf("--outcome-review", 5) : -1;
  const outcome = reviewAt >= 0 ? args.splice(reviewAt, 3) : undefined;
  const models = outcome && { writer: outcome[1] ?? "", reviewer: outcome[2] ?? "", guidance: "targeted-v3" as const };
  const strict = command === "task" || command === "project" ? args.indexOf("--strict-review", 3) : -1;
  if (strict >= 0) args.splice(strict, 1);
  const policy = strict >= 0 ? "strict-v1" : "observe-v1";
  const scopeAt = command === "task" || command === "project" ? args.indexOf("--scope", 3) : -1;
  const scope = scopeAt === -1 ? [] : args.splice(scopeAt);
  const [a = "", b = "", c = "", d = ""] = args;
  function requireArgs(count: number) {
    if (args.length !== count || args.some(arg => !arg.trim())) throw new Error("Check arguments with hecue --help");
  }
  if (!command || command === "--help" || command === "help") return help;
  if (command === "--version") return "0.0.1";
  if (command === "actions") {
    requireArgs(0);
    return menu;
  }
  if (command === "route") {
    requireArgs(c === "--action" ? 4 : 2);
    return route(resolve(a), b, d ? selection(d) : undefined);
  }
  if (command === "schema") {
    requireArgs(0);
    return projectSchema;
  }
  if (command === "doctor") {
    requireArgs(0);
    const browser = chromium.executablePath();
    const codex = probeCodex();
    const local = await probeLocal();
    const managedExecution = codex.supported || local.supported;
    return {
      version: "0.0.1", mode: "rehearsal", modes: ["rehearsal", "project"], home, examples, node: process.version,
      platform: process.platform, arch: process.arch, node24: process.versions.node.startsWith("24."),
      chromium: { expected: "149.0.7827.55", installed: existsSync(browser), path: browser,
        setup: "Install the matching binary with npx playwright install chromium. Runs check the launch version." },
      codex, local, managedExecution,
      managedObservers: { node: managedExecution && process.versions.node.startsWith("24."),
        module: managedExecution && process.versions.node.startsWith("24."),
        service: managedExecution && process.versions.node.startsWith("24.") && !!process.versions.sqlite,
        web: managedExecution && existsSync(browser) },
      isolation: "Offline Chromium and isolated macOS Node checks on selected trusted files.",
      guidance: "Use Node 24 and the pinned dependencies. No account or model is needed for demo.",
    };
  }
  if (command === "verify" || command === "reproduce" || command === "restore") {
    requireArgs(command === "verify" ? 1 : 2);
    return verifyBundle(resolve(a), b ? resolve(b) : undefined, command === "restore");
  }
  if (command === "scan") {
    requireArgs(2);
    return discover(resolve(a), b);
  }
  const create = command === "plan" || command === "demo";
  const id = create ? b : a;
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error("Invalid task ID");
  if (existsSync(home) && !lstatSync(home).isDirectory()) throw new Error("Invalid task home");
  const root = join(home, id);
  if (command === "task") {
    requireArgs(args.length > 5 ? 7 : 5);
    if (d !== "codex") throw new Error("Choose codex and a total call limit");
    return report(root, await createIntent(home, id, resolve(b), c, limits(args.slice(4), true, !!models),
      await memoryBinding(home, resolve(b), scope), policy, models));
  }
  if (command === "project") {
    const managed = d === "codex" || d === "local";
    requireArgs(managed ? (args.length > 5 ? 7 : 5) : 3);
    const limit = managed ? { ...limits(args.slice(4)), ...(d === "local" && { hostVersion: localVersion }) } : undefined;
    return report(root, await createProject(home, id, resolve(b), read(c), limit,
      await memoryBinding(home, resolve(b), scope), policy));
  }
  if (create) {
    if (command === "plan" && c === "codex") {
      return report(root, await createTask(home, examples, id, a, "codex", limits(args.slice(3))));
    }
    requireArgs(command === "plan" && c === "handoff" ? 3 : 2);
    let h = await createTask(home, examples, id, a, c ? "handoff" : "fixture");
    if (command === "demo") {
      h = await perform(root, await approve(root, h));
      if (report(root, h).status === "failed") h = await perform(root, h);
    }
    const data = report(root, h);
    return command === "demo" && process.stdout.isTTY ? summary(data) : data;
  }
  if (!lstatSync(root).isDirectory()) throw new Error("Invalid task directory");
  let history = await load(root);
  const { state } = history;
  if (state.plan.taskId !== id) throw new Error("Task identity mismatch");
  switch (command) {
    case "dispatch":
      return dispatch(root, history, args.slice(1));
    case "challenge": {
      requireArgs(5);
      if (args[4] !== "--approve") throw new Error("Approve local execution on both trusted snapshots");
      const output = join(realpathSync(dirname(resolve(d))), basename(resolve(d)));
      if ((output + sep).startsWith(realpathSync(home) + sep)) throw new Error("Choose an output outside task storage");
      const result = await challengeProject(state.plan, resolve(b), resolve(c), output, join(root, "input"));
      if (result.status !== "detected") process.exitCode = 1;
      return result;
    }
    case "show":
      requireArgs(1);
      return summary(report(root, history), root);
    case "inspect": case "replay":
      requireArgs(1);
      if (JSON.stringify(replay(history.events)) !== JSON.stringify(state)) throw new Error("Replay mismatch");
      break;
    case "prepare": case "execute":
      requireArgs(1);
      if (command === "prepare" && !state.plan.intent) throw new Error("Prepare requires a natural-language task");
      history = await executeManaged(root, history, command === "prepare");
      if ((command === "execute" || planningStep(history.state.plan)) && schedule(root, history.state).reason === "grant-time") {
        throw new Error("Insufficient grant time. Review permissions before revoking, resuming and approving again.");
      }
      if (process.stdout.isTTY) return summary(report(root, history), root);
      break;
    case "extend":
      requireArgs(3);
      if (c !== "--send-outcomes" || !/^[6-8]$/.test(b) || !state.grant) throw new Error("Explicit approval required for another repair and review");
      if (report(root, history).builds.some(r => r.missing.length)) throw new Error("Restore missing evidence before extending");
      history = await append(root, history, { type: "extended", at: Date.now(), maxCalls: Number(b),
        previousGrant: state.grant.id, grant: randomUUID() });
      break;
    case "approve":
      requireArgs(state.plan.modelLimit ? 2 : 1);
      if (state.plan.modelLimit && b !== (state.plan.writerId === "local-writer" ? "--use-local"
          : state.plan.outcomeReview ? "--send-outcomes" : state.plan.memory?.selection ? "--send-task-with-memory"
          : state.plan.intent ? "--send-task" : state.plan.project ? "--send-project" : "--send-synthetic")) {
        throw new Error("Explicit model approval required for this scope");
      }
      history = await approve(root, history, Boolean(state.plan.modelLimit));
      break;
    case "revise": {
      requireArgs(4);
      const original = state.plan;
      const plan = parsePlan(read(b));
      // The executable checks are fixed. Only independent review assignments and tighter limits can change.
      const allowed = parsePlan({ ...original, revision: original.revision + 1, budget: plan.budget,
        criteria: original.criteria.map((rule, i) => rule.method === "artifact" ? rule
          : { ...rule, reviewerIds: plan.criteria[i]?.reviewerIds }) });
      if (!isDeepStrictEqual(allowed, plan) || plan.budget.totalMs > original.budget.totalMs ||
          plan.budget.reserveMs < original.budget.reserveMs || plan.budget.maxBuilds > original.budget.maxBuilds ||
          plan.criteria.some(rule => rule.method !== "artifact" && rule.reviewerIds.includes("browser"))) {
        throw new Error("Revision changes a pinned field or expands authority");
      }
      history = await append(root, history, { type: "revised", plan, actor: c, reason: d });
      break;
    }
    case "run": case "repair":
      if (needsJudgment(state)) throw new Error("Use execute for independent outcome review");
      if (planningStep(state.plan)) throw new Error("Use prepare or execute to complete acceptance planning");
      requireArgs(command === "repair" && state.plan.writerId === "handoff-writer" ? 2 : 1);
      if ((command === "repair") !== Boolean(state.receipts.length)) throw new Error("Run once, then repair a measured failure");
      history = await perform(root, history, state.plan.modelLimit ? managedWriter(state.plan) : b ? { kind: "handoff", directory: resolve(b) } : { kind: "fixture" });
      break;
    case "pause": case "resume": case "revoke": case "cancel": {
      requireArgs(1);
      const types = { pause: "paused", resume: "resumed", revoke: "revoked", cancel: "canceled" } as const;
      history = await append(root, history, { type: types[command], at: Date.now() });
      break;
    }
    case "recover":
      requireArgs(1);
      history = await recover(root, history);
      break;
    case "reconcile": {
      requireArgs(3);
      const op = state.active;
      if (c !== "--confirmed-stopped" || !op || op.id !== b || Date.now() < op.started + op.limitMs ||
          existsSync(join(root, op.id, "receipt.json"))) throw new Error("Reconcile only expired, confirmed stops with no receipt");
      history = await append(root, history, { type: "stopped", operationId: b, elapsedMs: op.limitMs,
        reason: "Operator confirmed no outstanding effect. Full reserved time charged." });
      break;
    }
    case "template":
      requireArgs(2);
      return template(history, b);
    case "review":
      requireArgs(2);
      history = await attachReview(root, history, read(b));
      break;
    case "deliver":
      requireArgs(3);
      return deliverProject(root, history, b, c === "--approve");
    case "export":
      requireArgs(3);
      return exportBundle(root, history, b, c === "--approve");
    case "migrate":
      requireArgs(2);
      mkdirSync(b, { mode: 0o700 });
      return { digest: (await upgradeCopy(root, b)).digest, destination: b, journalOnly: true };
    default: throw new Error("Unknown command. Run hecue --help");
  }
  return report(root, history);
}

try {
  const result = await main(process.argv.slice(2));
  console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Operation failed");
  process.exitCode = 1;
}
