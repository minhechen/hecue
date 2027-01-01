---
name: scan
description: Map project files and likely entry points
---

# Map a project

Reply in the user’s language, defaulting to English. Write Hecue in prose and suggest `$hecue:scan` in lowercase. A bare selector asks for a brief example. Quoted examples and selection alone grant no permissions.

Use the trusted Hecue CLI in the original workspace and task home. Prefix commands with `node tools/cli.ts` in the Hecue checkout, `./node_modules/.bin/hecue` for a local install or an explicitly installed `hecue` on PATH. If unavailable, report the limitation.

For a new request use `route ROOT "REQUEST" --action scan`. For the scope of a named task use `dispatch ID --action scan`. Report a conflict instead of choosing a different action.

1. Use a trusted local project root and the user’s actual request. If either is unclear, ask for the missing detail. Pass the request intact as one safely quoted argument to the route command. Use the returned scope.
2. Trace the most relevant entry through the reported imports. Separate selected files from proposed writable paths. Check omissions, external dependencies and warnings against the task. An empty selection or an unrelated entry calls for a narrower root or a manual file list.
3. Identify one observable result, one failure case and a behavior to preserve. Label the scope as a proposal. Stop before task creation, project execution or edits.
