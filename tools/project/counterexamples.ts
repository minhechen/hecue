import { parseModuleJson, type ProjectSpec, type WebCheck } from "@hecue/contracts";

export type Check = ProjectSpec["checks"][number];
type Trial = { kind: string; trial: Check };

function webTrials(check: WebCheck): Trial[] {
  const { actions } = check;
  const last = actions.findLastIndex(step => step.action !== "waitForText" && "selector" in step);
  if (last < 0) return [];

  // The acknowledgement may never arrive without the action. Measure the
  // original target directly, keeping setup waits and persistence boundaries.
  function omit(index: number) {
    return { ...check, actions: actions.filter((step, i) =>
      i < index || (i > index && step.action !== "waitForText")) };
  }
  const trials = [{ kind: "omit-action", trial: omit(last) }];
  const end = actions[last]!;
  const before = actions.slice(0, last).findLastIndex(step => step.action !== "waitForText");
  const submit = end.action === "clickButton" || end.action === "pressButton" || end.action === "click" ||
    (end.action === "press" && end.key === "Enter");
  if (submit && actions[before]?.action === "fill") {
    trials.push({ kind: "omit-fill", trial: omit(before) });
  } else if (submit && actions[before]?.action === "select") {
    trials.push({ kind: "omit-selection", trial: omit(before) });
  } else if (last >= 1 && actions.length < 24 && actions.every(step => step.action === "click")) {
    // A sequence of clicks may produce no visible answer until the last input.
    // Repeat an existing choice on a private copy to keep the output measurable.
    trials.push({ kind: "repeat-action", trial: { ...check, actions: [...actions, end] } });
  } else if (actions.slice(0, last).some(step => step.action !== "waitForText" && "selector" in step)) {
    trials.push({ kind: "initial-state", trial: { ...check, actions: [] } });
  }
  return trials;
}

// Only reuse stimuli from a validated check. A probe is useful evidence
// only if the observer can still measure the original outcome.
export function counterexamples(check: Check): Trial[] {
  const trials: Trial[] = [];
  switch (check.kind) {
    case "web":
      return webTrials(check);
    case "node":
      if (check.args.length) trials.push({ kind: "omit-args", trial: { ...check, args: [] } });
      if (check.stdin) trials.push({ kind: "omit-stdin", trial: { ...check, stdin: "" } });
      if (check.args.length === 1 && !check.stdin && !check.args[0]!.startsWith("-")) {
        // Many programs require argv[2]. Keep the arity and remove one
        // non-space character, preserving Unicode boundaries and whitespace.
        const shortened = check.args[0]!.replace(/\S(?=\s*$)/u, "");
        if (shortened.trim() && shortened !== check.args[0]) {
          trials.push({ kind: "shorten-argument", trial: { ...check, args: [shortened] } });
        }
      }
      break;
    case "module": {
      const args = parseModuleJson(check.arguments);
      if (!Array.isArray(args) || !args.length) break;
      trials.push({ kind: "omit-args", trial: { ...check, arguments: "[]" } });
      if (args.length > 1) {
        // JSON.stringify would change a retained -0 into 0.
        let lossy = false;
        const prefix = JSON.stringify(args.slice(0, -1), (_, value: unknown) => {
          if (Object.is(value, -0)) lossy = true;
          return value;
        });
        if (!lossy && prefix.length <= 16384) {
          trials.push({ kind: "omit-last-argument", trial: { ...check, arguments: prefix } });
        }
      }
      break;
    }
    case "service": {
      if (check.ui) {
        // Empty selectors cannot enter a plan. Omit only the submit click
        // and keep the real page, reads and independent store checks.
        trials.push({ kind: "omit-submit", trial: { ...check, ui: { ...check.ui, submit: "" } } });
        break;
      }
      const { requests } = check;
      if (requests.at(-1)?.method !== "GET") break;
      const write = requests.findLastIndex(r => r.method !== "GET" && r.status < 300);
      if (write < 0) break;
      const steps = requests.slice(0, write);
      let restart = false;
      for (const step of requests.slice(write)) {
        restart ||= step.restart;
        if (step.method !== "GET") continue;
        steps.push({ ...step, restart: steps.length > 0 && restart });
        restart = false;
      }
      trials.push({ kind: "omit-write", trial: { ...check, requests: steps } });
      break;
    }
  }
  return trials;
}
