---
name: challenge
description: Test whether a known defect escapes detection
---

# Challenge the checks

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:challenge` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

Preview `dispatch ID --action challenge` and require frozen checks. The preview does not run code, confirm source correctness or grant approval.

1. Read `inspect ID` and confirm the project has frozen checks. Identify a trusted known-good reference and a distinct trusted copy with one known defect in the selected files. Ask for any missing input, including a fresh destination outside task storage and both source trees. State which observation should distinguish the two.
2. Only with permission to execute both copies and write local evidence, use `challenge ID REFERENCE REJECTED NEW_DIRECTORY --approve`. Keep the good copy first. The comparison runs the original functional checks and leaves the task verdict unchanged.
3. Inspect `challenge.json` even on a nonzero exit if available. For `detected`, cite the distinguishing criterion and reading. For `escaped`, propose a check that would expose the defect. For `baseline-failed`, reassess the reference or expectation. For `inconclusive`, identify the missing observation.
4. Report command errors separately. A crash or missing selector alone cannot establish detection. Limit the conclusion to the tested defect.
