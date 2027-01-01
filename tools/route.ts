import { selectRequest, type Selection } from "./actions.ts";
import { discover } from "./project/discover.ts";

// The chat agent interprets the user's goal and constraints. This preview has no
// execution path and never guesses an existing task from directory or file names.
export function route(directory: string, input: string, selected?: Selection) {
  const request = selectRequest(input, selected);
  if (request.kind !== "request") return request;
  const { action } = request;
  if (action !== "auto" && action !== "plan" && action !== "scan") {
    const needs = {
      gaps: "Compare the requested behavior with supplied criteria or review a named task.",
      evidence: "Identify the task and inspect the recorded evidence.",
      repair: "Identify the task with a measured failure before proposing an edit.",
      verify: "Identify a task or exported bundle. For a new check, define the expected behavior first.",
      challenge: "Identify a task with frozen checks and two trusted comparison copies.",
      deliver: "Identify a passing project and check readiness before local delivery.",
    };
    return { ...request, next: action, guidance: needs[action] };
  }
  const scope = discover(directory, request.request);
  const ready = scope.entries.length > 0 && scope.writable.length > 0 && !scope.external.length && !scope.workspace.blockers.length;
  return { ...request, scope, next: action === "scan" ? "stop" : ready ? "plan" : "scope",
    guidance: action === "scan" ? "Review the proposed scope. No behavior has been measured."
      : !ready ? scope.workspace.blockers[0] ?? "Resolve missing entries or external dependencies before managed planning."
      : action === "plan" ? "Propose observable checks, a missed case and a control. Stop before execution."
      : "Review scope and permissions. Use a managed task or supply local checks. Measure the original first." };
}
