export const actionNames = ["scan", "plan", "gaps", "repair", "verify", "challenge", "evidence", "deliver"] as const;
export type Action = typeof actionNames[number];
export type Selection = Action | "auto";

const descriptions: Record<Action, string> = {
  scan: "Map project files and likely entry points",
  plan: "Define observable outcomes and acceptance checks",
  gaps: "Find missing cases and weak acceptance checks",
  repair: "Fix a measured failure and retest the change",
  verify: "Check a baseline or reproduce a saved result",
  challenge: "Test whether a known defect escapes detection",
  evidence: "Trace a verdict to its builds and observations",
  deliver: "Recheck a passing project and restore its files",
};

export const menu = actionNames.map(action => ({ selector: "$hecue:" + action, description: descriptions[action] }));

export function selection(value: string): Selection {
  const label = value.toLowerCase();
  if (label === "auto") return label;
  const action = actionNames.find(name => name === label);
  if (!action) throw new Error("Unknown action. Run hecue actions for the supported names.");
  return action;
}

// A client may change the visible label's case. Its plugin ID must still match exactly.
const pluginMention = /^\s*\[(@hecue)\]\(([^)\s]+)\)(?=\s|$)/i;
const literal = /^\s*([@$/]hecue|\$hecue:[^\s]*)(?=\s|$)/i;

// A client that consumes the token passes its selection separately.
// The remaining request is data, never a shell command or a grant.
export function selectRequest(input: string, selected?: Selection) {
  let request = input;
  let action = selected;
  for (;;) {
    const prefix = pluginMention.exec(request) ?? literal.exec(request);
    if (!prefix || (prefix[2] !== undefined && prefix[2] !== "plugin://hecue@hecue-local")) break;
    const token = prefix[1]!.toLowerCase();
    const suffix = token.split(":")[1];
    if (token === "$hecue:") return { kind: "menu", menu } as const;
    const named = suffix === undefined || token === "$hecue:hecue" ? "auto" :
      actionNames.find(name => token === "$hecue:" + name);
    if (!named) return { kind: "unknown", menu } as const;
    if (action && action !== "auto" && named !== "auto" && action !== named) {
      return { kind: "conflict", menu } as const;
    }
    if (action === undefined || named !== "auto") action = named;
    request = request.slice(prefix[0].length).trimStart();
  }
  if (!action) return { kind: "unselected" } as const;
  if (!request.trim()) return { kind: "help", action, menu } as const;
  return { kind: "request", action, request } as const;
}
