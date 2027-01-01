---
name: gaps
description: Find missing cases and weak acceptance checks
---

# Find gaps in coverage

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:gaps` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

For a named task use `dispatch ID --action gaps`. Treat suggestions as hypotheses. A missing warning never certifies coverage. Check sensitivity and experience findings in the outcome.

1. Read `inspect ID` for an existing task. Without a task, use the supplied request and acceptance criteria. Ask for missing criteria if needed. Compare the intended user outcome with what each check can actually observe.
2. Describe a plausible broken version that would still pass. Look for stale state after reload, partial writes, duplicate actions, recovery after refusal or a control that changes unexpectedly. Select only scenarios relevant to this request.
3. If available, inspect `builds[].quality` for unstable repeats, unchanged variations or missing probes. Consider a valid default before declaring a check weak. Give each gap a concrete input, action and expected observation that separates the broken behavior from the intended one.
4. Rank gaps by user impact. Distinguish proposed cases from measured failures. Leave locked checks untouched and keep withheld cases out of writer prompts. This review makes no changes or model calls.
