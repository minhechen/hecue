---
name: evidence
description: Trace a verdict to its builds and observations
---

# Explain the evidence

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:evidence` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

For a concise comparison use `dispatch ID --action evidence`. Use the original and latest build IDs and eligible evidence IDs. Do not claim improvement when a comparison is unavailable.

1. Use the task ID provided by the user or unambiguously identified in the conversation. Ask if the task is unclear. Start with `show ID`. For a request for one line or a single command, honor that limit.
2. For deeper questions, use `inspect ID` to connect the requested criterion to the baseline, any patch and the latest measured build. Cite the build ID, expected behavior, actual observation and relevant local evidence path when present. Flag changed or missing files, incomplete usage and unresolved attempts.
3. Explain which claims the evidence supports and what remains open. For an unmeasured task report the pending state and next step. Distinguish synthetic examples, project outcomes and subjective review. Keep this inspection read-only. Do not approve, rerun, export or publish anything.
4. Distinguish missing direct observations from a missing file, a contradicted expectation and a measured violation. Check `coverage`, `counterexample`, `preliminary`, `remeasurements` and `lateReceipts` when present. Explain a delivery hold separately from the original measurement. Delayed results cannot replace the selected build.
