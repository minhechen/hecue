---
name: plan
description: Define observable outcomes and acceptance checks
---

# Plan acceptance checks

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:plan` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

For a new request use `route ROOT "REQUEST" --action plan`. For an existing task use `dispatch ID --action plan`. Only a separately approved managed plan can run planning and coverage review.

1. Start with the requested outcome and the trusted project root. Use the returned scope for a new project or `inspect ID` for an existing task. If the goal is ambiguous, identify the decision that changes the expected result.
2. For each check, give the starting state, action, observable result and what would contradict it. Include a failure or recovery path and an unchanged behavior. Separate independent observations from the implementation’s own claims.
3. Default to a written plan. For an authorized local task, use `schema` to draft a specification with minimal writable scope and empty `share`, then `project ID ROOT SPEC.json` with a fresh ID. For requested managed planning, `task ID ROOT "REQUEST" codex TOTAL_CALLS` maps the scope. The standard limit is 3–5 calls.
4. Only run `dispatch ID --action plan --run` for a managed request with explicit transfer and model approval, an active grant and enough budget. Inspect the resulting cases and unresolved assumptions. Stop before baseline execution. The CLI command `plan` is for bundled examples.
