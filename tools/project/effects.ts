import type { Intent, Plan, ProjectSpec, ServiceCheck, WebCheck } from "@hecue/contracts";

type Effect = NonNullable<ProjectSpec["requires"]>[number];

export const effectAdvice = {
  download: "Check the saved filename, count and bytes against an independent expectation.",
  "retry-download": "Reject the first download, check the error and verify the retried file.",
  reopen: "Change the state, close the tab and inspect the restored value in another tab.",
  "account-save": "Check the save in a fresh session and read the stored account and control independently.",
  "refused-save": "Observe a refused save, the error and the unchanged account and control.",
  "unchanged-arguments": "Compare the caller's argument values before and after each function call.",
} satisfies Record<Effect, string>;

// Infer only observable obligations. Never invent expected bytes, a service
// contract or a success string. An explicit obligation can only add coverage.
const signIn = /\b(?:sign|log)[ -]?(?:back in|in again)\b|\b(?:fresh|new) sign[ -]in\b|\bre-?(?:login|authenticate)\b|\u91cd\u65b0\u767b\u5f55/iu;

export function requiredEffects(spec: ProjectSpec, intent?: Intent) {
  const required = new Set(spec.requires);
  const text = spec.request.toLowerCase().replace(/\s+/gu, " ");
  const kinds = new Set([...spec.checks, ...(intent?.entries ?? [])].map(c => c.kind));
  const account = signIn.test(text) || /\b(?:fresh|new|another|across|different) (?:browser )?sessions?\b|\u8de8\u4f1a\u8bdd/u.test(text);
  const labelOnly = /\bonly (?:change|update|rename) (?:the )?(?:button )?(?:label|copy|text)\b/u.test(text);
  if (kinds.has("web") || spec.checks.some(c => c.kind === "service" && c.ui)) {
    if (!labelOnly && /\bdownload(?:s|ing|ed)?\b|\bexport\b.{0,42}\b(?:file|csv|png|pdf|json)\b|\u4e0b\u8f7d/u.test(text) &&
        !/\b(?:do not|never|without) download\b/u.test(text)) {
      required.add("download");
      if (/\bretr(?:y|ies|ied)\b|\u91cd\u8bd5/u.test(text)) required.add("retry-download");
    }
    if (/\bre-?open(?:s|ing|ed)?\b.{0,32}\b(?:tab|page|site|browser|app)\b|\b(?:tab|page|browser|site)\b.{0,26}\b(?:closed|re-?opened)\b|\bclos(?:e|ing)\b.{0,24}\b(?:tab|browser|page)\b|\u91cd\u65b0\u6253\u5f00|\u5173\u95ed.{0,8}(?:\u6807\u7b7e|\u7f51\u9875)/u.test(text)) {
      required.add("reopen");
    }
    if (account && /sav(?:e|ing)|persist|setting|preference|\u4fdd\u5b58|\u8bbe\u7f6e/u.test(text)) {
      required.add("account-save");
      if (/\b(?:reject\w*|refus\w*|fail\w*)\b|\u62d2\u7edd|\u5931\u8d25/u.test(text)) required.add("refused-save");
    }
  }
  if (kinds.has("module") && requiresPreservation(text)) required.add("unchanged-arguments");
  return [...required];
}

export function requiresPreservation(request: string) {
  const text = request.toLowerCase().replace(/\s+/g, " ").replaceAll("’", "'");
  const object = "(?:(?:the|any|my|our|its|original|supplied|provided|passed|caller-owned|input) ){0,4}" +
    "(?:inputs?|arguments?|options?|objects?|arrays?|rows?|trees?|lists?|parameters?)\\b";
  return new RegExp("\\b(?:do not|don't|never|without|must not) (?:mutat(?:e|ing)|chang(?:e|ing)|modify(?:ing)?) " + object).test(text) ||
    new RegExp("\\b(?:leave|keep) " + object + "(?:(?:, | and | or )" + object + "){0,3} (?:unchanged|untouched|intact|unmodified)\\b").test(text) ||
    /(?:\u4e0d\u8981|\u4e0d\u80fd|\u4e0d\u5f97)(?:\u4fee\u6539|\u6539\u53d8)(?:\u8f93\u5165|\u53c2\u6570)/u.test(text);
}

function restored(check: WebCheck, action: "reload" | "reopen") {
  const i = check.actions.findLastIndex(a => a.action === action);
  return i > 0 && check.actions.slice(i + 1).every(a => a.action === "waitForText") &&
    check.actions.slice(0, i).some(a => ["click", "fill", "select", "clickButton", "pressButton", "doubleClick"].includes(a.action) ||
      (a.action === "press" && a.key !== "Tab")) &&
    ["checked", "value", "text", "listText", "expanded"].includes(check.assertion.property);
}

// Before freezing, derive a second journey only when the existing one
// already supplies an unambiguous persistence assertion. Preserve the first.
export function completeScope(spec: ProjectSpec, intent?: Intent) {
  const requires = intent && intent.stage !== "locked" ? [] : requiredEffects(spec, intent);
  const checks = spec.checks.map(c => c.kind === "module" && requires.includes("unchanged-arguments")
    ? { ...c, preserveArguments: true } : c);
  let extended = intent;
  if (requires.includes("reopen") && checks.length < 32 && (!intent || intent.stage === "locked") &&
      !checks.some(c => c.kind === "web" && restored(c, "reopen"))) {
    const sources = checks.filter((c, i): c is WebCheck => c.kind === "web" && !c.download &&
      intent?.categories[i] !== "control" && restored(c, "reload"));
    if (sources.length === 1 && !checks.some(c => c.id.toLowerCase() === "verify-reopen")) {
      const source = sources[0]!;
      const index = source.actions.findLastIndex(a => a.action === "reload");
      const position = checks.length - (intent?.explorations?.length ?? 0);
      checks.splice(position, 0, { ...source, id: "verify-reopen", expectation: effectAdvice.reopen,
        actions: source.actions.map((a, i) => i === index ? { action: "reopen" } : a) });
      if (intent) extended = { ...intent, categories: [...intent.categories.slice(0, position), "persistence", ...intent.categories.slice(position)] };
    }
  }
  return { checks, intent: extended, requires };
}

function samePreference(save: ServiceCheck, rejection: ServiceCheck) {
  const a = save.ui, b = rejection.ui, left = save.database, right = rejection.database;
  return a && b && left && right && save.entry === rejection.entry &&
    a.entry === b.entry && a.field === b.field && a.submit === b.submit && a.signIn === b.signIn &&
    a.initial === b.initial && (!b.injectRefusal || a.value === b.value) &&
    save.requests[0]!.path === rejection.requests[0]!.path &&
    save.requests[1]!.path === rejection.requests[1]!.path && save.requests[1]!.method === rejection.requests[1]!.method &&
    left.table === right.table && left.columns[0] === right.columns[0] && left.columns[1] === right.columns[1] &&
    left.rows[0]![0] === right.rows[0]![0];
}

export function effectCoverage(plan: Plan) {
  const project = plan.project;
  if (!project?.requires || !project.checks.length || (plan.intent && plan.intent.stage !== "locked")) return [];
  return project.requires.map(effect => {
    const checks = project.checks.filter((c, i) => {
      if (effect === "unchanged-arguments") return c.kind === "module" && c.preserveArguments;
      if (plan.intent?.categories[i] === "control") return false;
      if (c.kind === "service" && c.ui && signIn.test(plan.request) && !c.ui.signIn) return false;
      switch (effect) {
        case "download":
        case "retry-download": {
          if (c.kind !== "web" || !c.download) return false;
          const filename = plan.request.match(/\b[\w-]+(?:\.[\w-]+)*\.(?:csv|pdf|json|txt|svg|png|jpe?g|zip)\b/iu)?.[0];
          if (filename && c.download.name !== filename) return false;
          const retry = "failFirst" in c.download && c.download.failFirst;
          if (effect === "download") return !retry;
          if (!retry || !("source" in c.download)) return false;
          const { name, source } = c.download;
          return !project.requires?.includes("download") || project.checks.some((other, j) =>
            plan.intent?.categories[j] !== "control" && other.kind === "web" && other.entry === c.entry &&
            other.download?.name === name && "source" in other.download &&
            other.download.source === source && !other.download.failFirst);
        }
        case "reopen": return c.kind === "web" && restored(c, "reopen");
        case "account-save": return c.kind === "service" && c.ui && c.database && c.requests[1]!.status < 300;
        case "refused-save": return c.kind === "service" && c.ui && c.database && c.requests[1]!.status >= 400 &&
          (!project.requires!.includes("account-save") || project.checks.some((save, j) =>
            plan.intent?.categories[j] !== "control" && save.kind === "service" && save.ui &&
            save.requests[1]!.status < 300 && samePreference(save, c)));
      }
    });
    const complete = effect !== "unchanged-arguments" || checks.length === project.checks.filter(c => c.kind === "module").length;
    return { effect, cases: complete ? checks.map(c => c.id) : [], advice: effectAdvice[effect] };
  });
}

export function directEvidence(plan: Plan, results: readonly { criterionId: string; outcome: string }[]) {
  const coverage = effectCoverage(plan);
  if (!coverage.length) return [];
  const reading = coverage.map(({ effect, cases }) => ({ effect, cases, observed: cases.filter(id =>
    results.some(r => r.criterionId === id && r.outcome === "met")) }));
  const missing = reading.filter(row => !row.cases.length);
  // A measured violation already fails its own rule. Never infer the direct
  // effect from mere presence of a check or a missing observation.
  const ready = reading.every(row => row.cases.length && row.cases.length === row.observed.length);
  if (!ready && !missing.length) return [];
  return [{ criterionId: "direct-evidence", reviewerId: "coverage-observer", reading,
    outcome: ready ? "met" : "unavailable",
    detail: ready ? "Direct checks support the required effects." : missing.map(row => effectAdvice[row.effect]).join(" ") }];
}
