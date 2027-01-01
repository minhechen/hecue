---
name: repair
description: Fix a measured failure and retest the change
---

# Repair a measured failure

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:repair` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

Preview `dispatch ID --action repair`. Require a candidate decision. Never broaden a single repair into automatic execution. If review remains pending, report it.

1. Start with `inspect ID`. Identify the failed build, observed discrepancy, unaffected controls and permitted files. Check `next`, active operations, missing evidence, grant and remaining budget. If there is no actionable measured failure, report the blocker. Never guess at an interrupted write.
2. Use the failure evidence and any `builds[].repair` guidance to propose the smallest change. Keep checks fixed and withheld cases private. For an authorized handoff, edit only permitted paths in a separate trusted copy with all selected files. Preserve relative paths and permission bits when copying (for example with `cp -p`). Use `dispatch ID --action repair --run --proposal PROPOSAL_DIRECTORY` under the local execution grant.
3. For a managed repair with explicit model approval, `dispatch ID --action repair --run` attempts one candidate. Reserve enough calls for any required independent review. Never increase limits implicitly.
4. Inspect the resulting build. Compare the original symptom and every preserved behavior against the same checks. Name any remaining failure or missing observation. A measured candidate does not change the user’s source tree.
