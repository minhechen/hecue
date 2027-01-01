---
name: deliver
description: Recheck a passing project and restore its files
---

# Deliver a verified project

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:deliver` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

Preview `dispatch ID --action deliver`. If readiness is false, explain the reason and stop. Readiness does not supply permission or indicate a completed delivery.

1. Use `inspect ID` to check for a finished, passing project, valid grant, complete evidence and settled usage. Check for active or suspended work. If the request is about readiness only, report blockers and stop.
2. For delivery, confirm a fresh private destination outside task storage. The bundle includes all selected files and checks, including cases withheld from the writer. Only with permission to export locally and rerun trusted code, use `deliver ID NEW_DIRECTORY --approve`.
3. Require exit code zero and a new `receipt.json` matching the task ID, journal digest, final build and destination. If delivery fails, preserve partial diagnostics and report the failed stage. Never reuse a partial directory.
4. Point to the restored files, bundle, reproduced evidence and receipt. Explain that the checks were rerun locally and prior model judgments retained. Do not integrate files, commit, publish or grant release approval.
