import { Type, type Static, type TProperties, type TSchema } from "@sinclair/typebox";
import { Ajv2020 } from "ajv/dist/2020.js";
import { validListText } from "./list.ts";

const record = <T extends TProperties>(fields: T) =>
  Type.Object(fields, { additionalProperties: false });
const id = Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$" });
const description = Type.String({ pattern: "\\S", maxLength: 4096 });
const integer = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const method = Type.Union([
  Type.Literal("artifact"),
  Type.Literal("user-observation"),
  Type.Literal("design-review"),
]);

const binding = {
  projectId: id,
  taskId: id,
  candidateId: id,
  buildId: id,
  attemptId: id,
  environmentId: id,
  revision: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
};

const criterion = record({
  id,
  expectation: description,
  required: Type.Boolean(),
  reviewerIds: Type.Array(id, { minItems: 1, maxItems: 16, uniqueItems: true }),
  method,
});

const observation = record({
  ...binding,
  id,
  criterionId: id,
  reviewerId: id,
  method,
  sourceId: id,
  outcome: Type.Union([Type.Literal("met"), Type.Literal("violated"), Type.Literal("unavailable")]),
  detail: description,
});

const envelope = {
  protocolVersion: Type.Literal(1),
  mode: Type.Union([Type.Literal("rehearsal"), Type.Literal("project")]),
};

export const reviewSchema = record({
  ...envelope,
  task: record({
    ...binding,
    request: description,
    writerId: id,
    criteria: Type.Array(criterion, { maxItems: 128 }),
  }),
  evidence: Type.Array(observation, { maxItems: 2048 }),
});

const scope = {
  grantId: id,
  projectId: id,
  taskId: id,
  actorId: id,
  action: Type.Union([Type.Literal("write"), Type.Literal("export"), Type.Literal("model-call")]),
  targetId: id,
};

export const grantCheckSchema = record({
  ...envelope,
  mode: Type.Literal("rehearsal"),
  nowMs: integer,
  grant: record({
    ...scope,
    validFromMs: integer,
    expiresAtMs: integer,
    revoked: Type.Boolean(),
    remainingMs: integer,
    reserveMs: integer,
  }),
  request: record({ ...scope, durationMs: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) }),
});

type Snapshot<T> = { readonly [Key in keyof T]: Snapshot<T[Key]> };
export type Review = Snapshot<Static<typeof reviewSchema>>;
export type Observation = Snapshot<Static<typeof observation>>;
export type GrantCheck = Snapshot<Static<typeof grantCheckSchema>>;

const ajv = new Ajv2020({ strict: true, ownProperties: true });

function parser<T extends TSchema>(schema: T) {
  const validate = ajv.compile<Static<T>>(schema);
  return (input: unknown): Static<T> => {
    const value = structuredClone(input);
    if (!validate(value)) {
      throw new TypeError(ajv.errorsText(validate.errors, { dataVar: "input" }));
    }
    return value;
  };
}

function freeze<T>(value: T): Snapshot<T> {
  if (value && typeof value === "object") {
    for (const nested of Object.values(value)) freeze(nested);
    Object.freeze(value);
  }
  return value;
}

const readReview = parser(reviewSchema);
const readGrant = parser(grantCheckSchema);

export function parseReview(input: unknown): Review {
  const review = readReview(input);
  const ids = new Set<string>();
  for (const criterion of review.task.criteria) {
    if (ids.has(criterion.id)) throw new TypeError("Duplicate criterion ID");
    ids.add(criterion.id);
  }
  const receipts = new Map<string, Observation>();
  for (const item of review.evidence) {
    const prior = receipts.get(item.id);
    // Receipt fields are all scalar. JSON key order has no effect on identity.
    if (prior && Object.entries(item).some(([key, value]) => Reflect.get(prior, key) !== value)) {
      throw new TypeError("Conflicting evidence for the same receipt ID");
    }
    receipts.set(item.id, item);
  }
  return freeze({ ...review, evidence: [...receipts.values()] });
}

export function parseGrantCheck(input: unknown): GrantCheck {
  const check = readGrant(input);
  if (check.grant.expiresAtMs <= check.grant.validFromMs) {
    throw new TypeError("Grant expiry must follow its start");
  }
  return freeze(check);
}

// The project recipe is data. No shell commands, callbacks or mutable verdicts.
const path = Type.String({ maxLength: 240, pattern: "^[A-Za-z0-9_-][A-Za-z0-9_.-]*(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$" });
const writable = Type.Array(path, { minItems: 1, maxItems: 32, uniqueItems: true });
const text = Type.String({ maxLength: 16384 });
const common = {
  id: Type.String({ pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$" }),
  expectation: description, entry: path,
};
const nodeCheck = record({
  ...common, kind: Type.Literal("node"),
  args: Type.Array(Type.String({ maxLength: 2048, pattern: "^[^\\u0000]*$" }), { maxItems: 32 }),
  stdin: text, stdout: text, stderr: text, exitCode: Type.Integer({ minimum: 0, maximum: 255 }),
});
const moduleCheck = record({
  ...common, kind: Type.Literal("module"),
  exportName: Type.String({ pattern: "^[A-Za-z_$][A-Za-z0-9_$]{0,127}$" }),
  arguments: text, result: text, referenceArguments: Type.Optional(text),
  // Omission keeps legacy output-only observations. False records the comparison
  // for independent review. True also makes non-mutation a pass condition.
  preserveArguments: Type.Optional(Type.Boolean()),
});
const selector = Type.String({ pattern: "\\S", maxLength: 256 });
const dimension = Type.Integer({ minimum: 240, maximum: 2048 });
const downloadName = Type.String({ minLength: 1, maxLength: 240 });
const download = Type.Union([
  record({ name: downloadName, content: Type.String({ minLength: 1, maxLength: 16384 }) }),
  record({ name: downloadName, bytes: Type.Integer({ minimum: 1, maximum: 4 * 1024 * 1024 }),
    sha256: Type.String({ pattern: "^[0-9a-f]{64}$" }) }),
  record({ name: downloadName, source: path, failFirst: Type.Boolean() }),
]);
const webCheck = record({
  ...common, kind: Type.Literal("web"), width: dimension, height: dimension,
  download: Type.Optional(download),
  actions: Type.Array(Type.Union([
    record({ action: Type.Literal("click"), selector }),
    record({ action: Type.Literal("probeClick"), selector }),
    record({ action: Type.Literal("fill"), selector, value: text }),
    record({ action: Type.Literal("select"), selector, value: text }),
    record({ action: Type.Literal("press"), selector, key: Type.Union([
      Type.Literal("Enter"), Type.Literal("Escape"), Type.Literal("Tab"), Type.Literal("Space"),
    ]) }),
    record({ action: Type.Literal("doubleClick"), selector }),
    record({ action: Type.Literal("pressButton"), selector, name: Type.String({ pattern: "\\S", maxLength: 160 }),
      key: Type.Union([Type.Literal("Enter"), Type.Literal("Space")]) }),
    record({ action: Type.Literal("clickButton"), selector, name: Type.String({ pattern: "\\S", maxLength: 160 }) }),
    record({ action: Type.Literal("waitForText"), selector, value: Type.String({ pattern: "\\S", maxLength: 16384 }) }),
    record({ action: Type.Literal("reload") }),
    record({ action: Type.Literal("reopen") }),
  ]), { maxItems: 24 }),
  assertion: record({
    selector, property: Type.Union([Type.Literal("text"), Type.Literal("value"), Type.Literal("checked"),
      Type.Literal("focused"), Type.Literal("visible"), Type.Literal("expanded"), Type.Literal("emptyList"), Type.Literal("listText"), Type.Literal("buttonReady"),
      Type.Literal("fits"), Type.Literal("touchTargets")]), equals: text,
  }),
});
const sqlName = Type.String({ pattern: "^[A-Za-z_][A-Za-z0-9_]{0,62}$" });
const serviceCheck = record({
  ...common, kind: Type.Literal("service"),
  ui: Type.Optional(record({
    entry: path, width: dimension, height: dimension, signIn: Type.Optional(selector),
    field: selector, submit: selector, notice: selector,
    initial: text, value: text, success: text, refusal: text, injectRefusal: Type.Boolean(),
  })),
  requests: Type.Array(record({
    method: Type.Union([Type.Literal("GET"), Type.Literal("POST"), Type.Literal("PUT"),
      Type.Literal("PATCH"), Type.Literal("DELETE")]),
    path: Type.String({ pattern: "^/(?!/)[^#\\\\\\x00-\\x20\\x7f-\\uffff]*$", maxLength: 2048 }),
    body: text, status: Type.Integer({ minimum: 200, maximum: 599 }), response: text, restart: Type.Boolean(),
  }), { minItems: 1, maxItems: 12 }),
  database: Type.Optional(record({
    table: sqlName, columns: Type.Array(sqlName, { minItems: 1, maxItems: 16, uniqueItems: true }),
    rows: Type.Array(Type.Array(Type.Union([text, Type.Number(), Type.Null()]), { maxItems: 16 }), { maxItems: 128 }),
  })),
});
const build = record({
  entry: path, output: path, platform: Type.Union([Type.Literal("node"), Type.Literal("browser")]),
  format: Type.Union([Type.Literal("cjs"), Type.Literal("esm"), Type.Literal("iife")]),
});
const check = Type.Union([nodeCheck, moduleCheck, webCheck, serviceCheck]);
const projectFields = {
  requires: Type.Optional(Type.Array(Type.Union([
    Type.Literal("download"), Type.Literal("retry-download"), Type.Literal("reopen"),
    Type.Literal("account-save"), Type.Literal("refused-save"), Type.Literal("unchanged-arguments"),
  ]), { uniqueItems: true, minItems: 1, maxItems: 6 })),
  files: Type.Array(path, { minItems: 1, maxItems: 128, uniqueItems: true }),
  share: Type.Array(path, { maxItems: 64, uniqueItems: true }),
  build: Type.Optional(build),
  checks: Type.Array(check, { minItems: 1, maxItems: 32 }),
};
export const projectSchema = record({ projectId: id, request: description, writable, ...projectFields });
export type ProjectSpec = Snapshot<Static<typeof projectSchema>>;
export type NodeCheck = Snapshot<Static<typeof nodeCheck>>;
export type ModuleCheck = Snapshot<Static<typeof moduleCheck>>;
export type WebCheck = Snapshot<Static<typeof webCheck>>;
export type ServiceCheck = Snapshot<Static<typeof serviceCheck>>;
export type ProjectBuild = Snapshot<Static<typeof build>>;
const readProject = parser(projectSchema);

// Apply the same numeric limits to the contract and the replayed measurement.
// Overflow and rounded integers must never silently become matching values.
export function parseModuleJson(source: string): unknown {
  try {
    if (typeof source !== "string" || !source.isWellFormed()) throw new TypeError();
    return JSON.parse(source, (_key, value: unknown) => {
      if (typeof value === "number" && (!Number.isFinite(value) ||
          (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw new TypeError();
      return value;
    });
  } catch {
    throw new TypeError("Invalid module JSON or unsupported numeric value");
  }
}

export function validateModuleArguments(source: string) {
  if (!Array.isArray(parseModuleJson(source))) throw new TypeError("Module arguments must be a JSON array");
}

// A form exercises the real service through a fixed, narrowly scoped sequence.
// The first row identifies the target. Remaining rows are unchanged controls.
function validateServiceForm(check: ServiceCheck, files: readonly string[]) {
  const { ui, requests, database } = check;
  if (!ui) return;
  const [first, save] = requests;
  if (!files.includes(ui.entry) || !/\.html?$/.test(ui.entry) || ui.initial === ui.value ||
      !ui.success.trim() || !ui.refusal.trim() || ui.success.trim() === ui.refusal.trim() ||
      [ui.initial, ui.value, ui.success, ui.refusal].some(value => !value.isWellFormed())) {
    throw new TypeError("Expected a selected form with distinct values and notices");
  }
  if (requests.length !== 4 || !save || !first || !["POST", "PUT", "PATCH"].includes(save.method) ||
      !(save.status < 300 || (save.status >= 400 && save.status < 500)) || (ui.injectRefusal && save.status < 400) ||
      requests.some((r, i) => r.restart !== (i === 1 || i === 3) || files.includes(r.path.slice(1)) ||
        (i !== 1 && (r.method !== "GET" || r.path !== first.path || r.status !== 200)))) {
    throw new TypeError("A form needs an initial read, write, reload and fresh session read");
  }
  if (!database || database.rows.length < 2 || database.columns.length < 2 ||
      database.rows[0]![1] !== (save.status < 300 ? ui.value : ui.initial) ||
      database.rows.some(row => row[0] === null) ||
      new Set(database.rows.map(row => row[0])).size !== database.rows.length) {
    throw new TypeError("Expected a target key and final value followed by unchanged keyed control rows");
  }
}

function validateProject({ files, writable, share, checks, build }: Omit<ProjectSpec, "projectId" | "request">) {
  const names = new Set(files.map(name => name.toLowerCase()));
  if (names.size !== files.length || files.some(name =>
    /(^|\/)node_modules(\/|$)|\.(key|pem|p12|pfx|env)$/i.test(name))) {
    throw new TypeError("Ambiguous or unsupported file");
  }
  if (![...writable, ...share].every(file => files.includes(file))) throw new TypeError("File outside project scope");
  if (new Set(checks.map(c => c.id.toLowerCase())).size !== checks.length) throw new TypeError("Duplicate check");
  if (build) {
    const browser = build.platform === "browser";
    const extension = build.format === "cjs" ? /\.(cjs|js)$/ : build.format === "esm" ? /\.(mjs|js)$/ : /\.js$/;
    const dest = build.output.toLowerCase();
    if (!files.includes(build.entry) || !/\.(?:[cm]?[jt]s|[jt]sx)$/.test(build.entry) || !extension.test(build.output) ||
        /(^|\/)node_modules(\/|$)/.test(dest) || [...names].some(n => n === dest || n.startsWith(dest + "/") || dest.startsWith(n + "/")) ||
        (browser ? build.format === "cjs" : build.format === "iife") ||
        !checks.some(c => browser ? c.kind === "web" : c.kind !== "web" && c.entry === build.output) ||
        checks.some(c => c.id.toLowerCase() === "compile")) throw new TypeError("Invalid project build");
  }
  for (const check of checks) {
    const extension = check.kind === "web" ? /\.html?$/ : /\.[cm]?[jt]s$/;
    if ((!files.includes(check.entry) && !(build?.platform === "node" && build.output === check.entry)) ||
        !extension.test(check.entry)) throw new TypeError("Invalid entry file");
    if (check.kind === "web" && check.assertion.property === "listText" &&
        !validListText(check.assertion.equals)) {
      throw new TypeError("Expected one nonempty normalized line per list row");
    }
    if (check.kind === "web" && check.assertion.property === "buttonReady" &&
        (!check.assertion.equals.trim() || check.assertion.equals.length > 160)) throw new TypeError("Expected a button name");
    if (check.kind === "web" && ["checked", "focused", "visible", "expanded", "emptyList", "fits", "touchTargets"].includes(check.assertion.property) &&
        !["true", "false"].includes(check.assertion.equals)) throw new TypeError("Expected a boolean web result");
    if (check.kind === "web" && check.download) {
      const { name } = check.download;
      if (!name.isWellFormed() || /[\\/\p{Cc}\p{Cf}]/u.test(name) || !name.trim() || name === "." || name === ".." ||
          ("content" in check.download && !check.download.content.isWellFormed())) throw new TypeError("Invalid download name or content");
      const controls = check.actions.flatMap((a, i) => a.action === "click" || a.action === "clickButton" ||
        ((a.action === "press" || a.action === "pressButton") && (a.key === "Enter" || a.key === "Space")) ? [i] : []);
      const last = controls.at(-1);
      if (last === undefined || check.actions.slice(last + 1).some(a => a.action !== "waitForText")) {
        throw new TypeError("Finish the download with an explicit activation and optional feedback");
      }
      if ("source" in check.download) {
        const { source, failFirst } = check.download;
        if (!files.includes(source) || writable.includes(source) || source === check.entry) {
          throw new TypeError("Download source must be a selected read-only resource");
        }
        if (failFirst && (controls.length < 2 ||
            !check.actions.slice(controls.at(-2)! + 1, last).some(a => a.action === "waitForText" &&
              (check.assertion.property !== "text" || a.selector !== check.assertion.selector || a.value !== check.assertion.equals)))) {
          throw new TypeError("Require visible failure feedback before retrying a download");
        }
      }
    }
    if (check.kind === "module") {
      validateModuleArguments(check.arguments);
      if (check.referenceArguments === undefined) parseModuleJson(check.result);
      else {
        if (build || check.result !== "") throw new TypeError("An original reference requires an unbuilt module and no literal result");
        validateModuleArguments(check.referenceArguments);
      }
    }
    if (check.kind === "service") {
      const db = check.database;
      if (check.requests[0]!.restart || check.requests.some(r => r.method === "GET" && r.body.length)) {
        throw new TypeError("Invalid request sequence");
      }
      if (db && (new Set(db.columns.map(c => c.toLowerCase())).size !== db.columns.length ||
        db.rows.some(row => row.length !== db.columns.length))) throw new TypeError("Invalid database result shape");
      validateServiceForm(check, files);
    }
  }
}

export function projectCriteria(scope: Pick<ProjectSpec, "build" | "checks" | "requires">, policy?: Plan["reviewPolicy"], independent = false) {
  const outcomes = scope.checks.map(({ id, expectation, kind }) => ({ id, expectation, reviewer: kind + "-observer" }));
  if (scope.build) outcomes.unshift({ id: "compile", expectation: "Build the selected entry successfully.", reviewer: "builder" });
  if (policy === "strict-v1" && scope.checks.length) {
    if (scope.checks.some(c => ["experience-review", "acceptance-review"].includes(c.id.toLowerCase()))) {
      throw new TypeError("Reserved review criterion");
    }
    if (scope.checks.some(c => c.kind === "web")) outcomes.push({
      id: "experience-review", reviewer: "experience-observer",
      expectation: "Keep buttons named, visible and reachable, avoid horizontal overflow and match the heading to the editor mode. At phone widths use 44px buttons with 8px gaps.",
    });
    outcomes.push({ id: "acceptance-review", reviewer: "acceptance-observer",
      expectation: "Repeat the checks and show that changing inputs can change the required outcome." });
  }
  if (scope.requires && scope.checks.length) {
    if (scope.checks.some(c => c.id.toLowerCase() === "direct-evidence")) throw new TypeError("Reserved evidence criterion");
    outcomes.push({ id: "direct-evidence", reviewer: "coverage-observer",
      expectation: "Measure each required effect directly on this build." });
  }
  if (independent && scope.checks.length) {
    if (scope.checks.some(c => c.id.toLowerCase() === "outcome-review")) throw new TypeError("Reserved outcome criterion");
    outcomes.push({ id: "outcome-review", reviewer: "outcome-judge",
      expectation: "Verify the requested experience from independent observations and cite any remaining friction." });
  }
  return outcomes;
}

export function parseProject(input: unknown): ProjectSpec {
  const spec = readProject(input);
  validateProject(spec);
  return freeze(spec);
}

const notes = Type.Array(description, { maxItems: 64 });
const intent = record({
  lessonDecision: Type.Optional(Type.Union([Type.Literal("applied"), Type.Literal("declined")])),
  stage: Type.Union([Type.Literal("mapped"), Type.Literal("drafted"), Type.Literal("locked")]),
  entries: Type.Array(record({ path, kind: Type.Union([
    Type.Literal("node"), Type.Literal("module"), Type.Literal("web"), Type.Literal("service"),
  ]) }),
    { minItems: 1, maxItems: 128 }),
  imports: Type.Array(record({ from: path, to: path }), { maxItems: 4096 }),
  browserBuild: Type.Optional(record({ entry: path, output: path })),
  browserControls: Type.Optional(Type.Union([Type.Literal("native-v1"), Type.Literal("pressed-v1")])),
  sqlite: Type.Optional(Type.Boolean()),
  external: Type.Array(description, { maxItems: 512 }), scripts: Type.Array(description, { maxItems: 512 }),
  omitted: integer, warnings: Type.Array(description, { maxItems: 512 }),
  primaryCount: Type.Integer({ minimum: 0, maximum: 31 }),
  assumptions: notes, risks: notes,
  questionSources: Type.Optional(Type.Array(id, { minItems: 1, maxItems: 6 })),
  questions: Type.Optional(Type.Array(Type.String({ pattern: "\\S", maxLength: 480 }),
    { minItems: 1, maxItems: 6, uniqueItems: true })),
  explorations: Type.Optional(Type.Array(record({ id, kind: id, reason: description }), { maxItems: 4 })),
  categories: Type.Array(Type.Union([Type.Literal("target"), Type.Literal("control"), Type.Literal("boundary"),
    Type.Literal("failure"), Type.Literal("persistence"), Type.Literal("recovery")]), { maxItems: 32 }),
});
export type Intent = Snapshot<Static<typeof intent>>;

const modelName = Type.String({ pattern: "^[a-z][a-z0-9._-]{1,63}$" });
const launchRate = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const allocation = record({
  currency: Type.Literal("USD"), limitMicros: integer, overheadMicros: integer,
  writerMicros: launchRate, reviewerMicros: launchRate,
});
export const parseAllocation = parser(allocation);

const planSchema = record({
  recheck: Type.Optional(Type.Literal("once")),
  outcomeReview: Type.Optional(record({ writer: modelName, reviewer: modelName, guidance: Type.Optional(Type.Union([Type.Literal("targeted-v1"), Type.Literal("targeted-v2"), Type.Literal("targeted-v3")])) })),
  reviewPolicy: Type.Optional(Type.Union([Type.Literal("observe-v1"), Type.Literal("strict-v1")])),
  ...envelope,
  taskId: id,
  projectId: id,
  inputDigest: Type.String({ pattern: "^[a-f0-9]{64}$" }),
  revision: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  request: description,
  goals: Type.Array(id, { maxItems: 64, uniqueItems: true }),
  criteria: Type.Array(criterion, { maxItems: 128 }),
  steps: Type.Array(record({
    id, goal: id, criterionId: id, skill: method,
    after: Type.Array(id, { uniqueItems: true, maxItems: 64 }),
  }), { maxItems: 128 }),
  budget: record({
    totalMs: integer, reserveMs: integer,
    maxBuilds: Type.Integer({ minimum: 1, maximum: 3 }),
  }),
  modelLimit: Type.Optional(record({
    maxCalls: Type.Integer({ minimum: 1, maximum: 8 }),
    judging: Type.Optional(Type.Literal(true)),
    includesPlanning: Type.Optional(Type.Literal(true)),
    hostVersion: Type.Optional(id),
    maxTokens: Type.Optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
    hardLimitMicros: Type.Optional(integer),
    allocation: Type.Optional(allocation),
  })),
  writerId: id,
  memory: Type.Optional(record({
    scope: record({ projectId: id, version: id, category: id, rootDigest: Type.String({ pattern: "^[a-f0-9]{64}$" }) }),
    selection: Type.Optional(record({ id: Type.String({ pattern: "^[0-9a-f-]{36}$" }),
      generation: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) })),
  })),
  writable,
  project: Type.Optional(record({ ...projectFields, checks: Type.Array(check, { maxItems: 32 }) })),
  intent: Type.Optional(intent),
  environmentId: id,
});

export type Plan = Snapshot<Static<typeof planSchema>>;
const readPlan = parser(planSchema);

export function parsePlan(input: unknown): Plan {
  const plan = readPlan(input);
  const funds = plan.modelLimit?.allocation;
  if (funds && funds.overheadMicros > funds.limitMicros) throw new TypeError("Task overhead exceeds the allocation");
  if ((plan.mode === "project") !== Boolean(plan.project)) throw new TypeError("Project scope mismatch");
  if (plan.reviewPolicy && !plan.project) throw new TypeError("Review policy requires a project");
  const intent = plan.intent;
  const mapped = intent?.stage === "mapped";
  const independent = plan.outcomeReview;
  if (Boolean(independent) !== Boolean(plan.modelLimit?.judging) ||
      (independent ? !intent || !plan.reviewPolicy || independent.writer === independent.reviewer ||
        (plan.modelLimit?.maxCalls ?? 0) < 4 || plan.memory?.selection : (plan.modelLimit?.maxCalls ?? 0) > 5)) {
    throw new TypeError("Independent review requires distinct models, an isolated task and 4 to 8 calls");
  }
  if (intent?.browserControls && (independent?.guidance !== "targeted-v3" || !intent.entries.some(e => e.kind === "web"))) {
    throw new TypeError("Unexpected browser control policy");
  }
  if (plan.recheck && independent?.guidance !== "targeted-v3") throw new TypeError("Recheck requires pinned questions");
  const pinned = independent?.guidance === "targeted-v3" && intent?.stage === "locked";
  if (Boolean(intent?.questionSources) !== pinned || (intent?.questionSources &&
      (intent.questionSources.length !== intent.questions?.length ||
        intent.questionSources.some(source => !/^(primary|additional)-[1-9]\d*$/.test(source) ||
          !plan.project?.checks.some(c => c.id === source))))) {
    throw new TypeError("Invalid outcome question sources");
  }
  if (Boolean(intent?.questions) !== Boolean(independent && intent?.stage === "locked") ||
      (intent?.explorations && (!independent || intent.stage !== "locked" ||
        intent.explorations.some((item, i) => item.id !== "explore-" + (i + 1) ||
          plan.project?.checks.at(i - intent.explorations!.length)?.id !== item.id)))) {
    throw new TypeError("Invalid outcome review scope");
  }
  if (plan.memory && (!plan.project || plan.memory.scope.projectId !== plan.projectId ||
      (plan.memory.selection && !intent))) throw new TypeError("Invalid project memory scope");
  if (Boolean(intent?.lessonDecision) !== Boolean(plan.memory?.selection && !mapped)) {
    throw new TypeError("Invalid project memory decision");
  }
  if (intent ? !plan.project || !plan.modelLimit?.includesPlanning || plan.modelLimit.maxCalls < 3 :
      plan.modelLimit?.includesPlanning || (plan.modelLimit?.maxCalls ?? 0) > 3) throw new TypeError("Invalid planning budget");
  if (!mapped && (!plan.goals.length || !plan.steps.length || !plan.criteria.length)) throw new TypeError("Incomplete plan");
  if (plan.project) {
    const { checks, files } = plan.project;
    if (mapped !== !checks.length || (mapped && (plan.goals.length || plan.steps.length || plan.project.build))) {
      throw new TypeError("Invalid planning stage");
    }
    if (intent && (intent.entries.some(e => !files.includes(e.path)) ||
        intent.imports.some(edge => !files.includes(edge.from) || !files.includes(edge.to)) ||
        (intent.browserBuild && (!files.includes(intent.browserBuild.entry) || files.includes(intent.browserBuild.output))) ||
        intent.categories.length !== checks.length ||
        (mapped ? intent.primaryCount !== 0 : !intent.primaryCount || !intent.categories.includes("target")) ||
        (intent.stage === "drafted" && intent.primaryCount !== checks.length) ||
        (intent.stage === "locked" && (intent.primaryCount >= checks.length || !intent.categories.includes("control") ||
          !intent.risks.length || !intent.categories.some(c => c !== "target" && c !== "control"))))) {
      throw new TypeError("Incomplete outcome coverage");
    }
    validateProject({ ...plan.project, writable: plan.writable });
    if (!["codex-writer", "local-writer", "handoff-writer"].includes(plan.writerId) ||
        (plan.modelLimit && !plan.writable.every(file => plan.project!.share.includes(file)))) {
      throw new TypeError("Project writer lacks explicit file scope");
    }
    const outcomes = projectCriteria(plan.project, plan.reviewPolicy, !!independent);
    if (plan.criteria.length !== outcomes.length || outcomes.some((check, i) => {
      const rule = plan.criteria[i]!;
      return check.id !== rule.id || check.expectation !== rule.expectation || !rule.required ||
        rule.method !== (independent && check.id === "outcome-review" ? "design-review" : "artifact") || rule.reviewerIds.length !== 1 || rule.reviewerIds[0] !== check.reviewer;
    })) throw new TypeError("Checks must match the project criteria");
  } else if (plan.writable.some(file => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(file))) {
    throw new TypeError("Invalid rehearsal file");
  }
  const local = plan.writerId === "local-writer";
  if (local !== Boolean(plan.modelLimit?.hostVersion) ||
      (local && (!plan.project || intent))) {
    throw new TypeError("A pinned local writer requires authored checks");
  }
  if ((local || plan.writerId === "codex-writer") !== Boolean(plan.modelLimit)) {
    throw new TypeError("Managed writer requires a matching model limit");
  }
  const rules = new Map(plan.criteria.map(c => [c.id, c]));
  const steps = new Map(plan.steps.map(s => [s.id, s]));
  if (rules.size !== plan.criteria.length || steps.size !== plan.steps.length) {
    throw new TypeError("Duplicate step or criterion");
  }
  if (plan.budget.totalMs <= plan.budget.reserveMs) throw new RangeError("No execution budget");
  if (!mapped && !plan.criteria.some(c => c.required)) throw new TypeError("No required criterion");
  for (const rule of plan.criteria) {
    if (rule.reviewerIds.includes(plan.writerId)) throw new TypeError("Writer cannot review");
    if (!plan.steps.some(s => s.criterionId === rule.id)) throw new TypeError("Unplanned criterion");
  }
  for (const goal of plan.goals) {
    if (!plan.steps.some(s => s.goal === goal && rules.get(s.criterionId)?.required)) {
      throw new TypeError("Uncovered goal: " + goal);
    }
  }
  const ordered = new Set<string>();
  const visiting = new Set<string>();
  function visit(key: string) {
    if (ordered.has(key)) return;
    if (visiting.has(key)) throw new TypeError("Cyclic step: " + key);
    const step = steps.get(key);
    if (!step) throw new TypeError("Unknown step: " + key);
    if (!plan.goals.includes(step.goal) || rules.get(step.criterionId)?.method !== step.skill) {
      throw new TypeError("Step does not match a goal and method: " + key);
    }
    visiting.add(key);
    step.after.forEach(visit);
    visiting.delete(key);
    ordered.add(key);
  }
  plan.steps.forEach(step => visit(step.id));
  plan.steps.sort((a, b) => [...ordered].indexOf(a.id) - [...ordered].indexOf(b.id));
  return freeze(plan);
}
