---
name: verify
description: Check a baseline or reproduce a saved result
---

# Verify a result

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:verify` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

For a task, preview `dispatch ID --action verify`. The only allowed fresh step here is an approved baseline. A saved result can be inspected even when another step is pending.

1. Identify whether the user supplied a task ID or an exported bundle. Ask for the missing identifier if needed. For a task, read `inspect ID` and check its phase, frozen criteria, grant, active attempt and missing evidence.
2. For an authorized first baseline with locked checks and a valid execution grant, use `dispatch ID --action verify --run`, then `inspect ID`. For an already measured task, `replay ID` checks the journal and available evidence without executing the project again.
3. For a local bundle, `verify BUNDLE` validates the stored evidence and patches. Read the recorded verdict from the verified `report.json`. For a requested fresh measurement with trusted code and execution permission, use `reproduce BUNDLE NEW_DIRECTORY` with a fresh directory outside the bundle. Compare every build, including the baseline whether it passed or failed.
4. Say which path ran, whether the readings matched and what remains unknown. A reproducible failure is still a failure. Keep recorded judgments separate from new observations. Do not start repairs, exports or model calls.
