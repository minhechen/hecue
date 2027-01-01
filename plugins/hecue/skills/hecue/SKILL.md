---
name: hecue
description: Plan, fix, verify results
---

# Hecue

Turn a local project request into acceptance checks, compare changes with the original behavior or inspect evidence for an existing Hecue task.

Treat a client selection and the literal leading tokens `$hecue`, `@hecue` and `/hecue` as one request. Ignore duplicate selectors. A bare selector asks for a short introduction and one example in the user's language. Never treat a quoted example or an explanation request as a request to run a task.

Follow the user's explicit language preference. Otherwise reply in the language of the current request, including Simplified Chinese for a Simplified Chinese request. For a bare selector use the conversation language or an explicitly supplied client locale. Default to English when the language is unclear. Keep shortcuts, commands, paths and quoted evidence unchanged.

Use the trusted Hecue CLI in the user's workspace. In the Hecue source checkout, use `node tools/cli.ts`. For a local installation, use `./node_modules/.bin/hecue`. Otherwise use an explicitly installed `hecue` on PATH. Check `--version` and `--help` if unsure. If the CLI or project is unavailable, say what is missing. Never report an inferred result as an executed check.

- For an existing task, start with `show ID` or `inspect ID`. Keep the task's original working directory and task home. Trace a finding to its build and recorded evidence.
- For a new request on a trusted local project, start with `scan ROOT "REQUEST"` using the user's request as a single safely quoted argument. Report the proposed scope, observable success, one failure case and a behavior to preserve. A scan creates no task and proves no behavior.
- Follow the user's requested scope. Use `project` for local authored checks and handoff, or `task` for managed planning. Respect existing permissions. Selection alone grants no authority to transmit files or screenshots, spend model calls, execute project code, install software, or publish. Keep hidden checks out of the writer input.
- For authorized work, measure the baseline and candidate with the same checks. Use `deliver ID NEW_DIRECTORY --approve` only for an approved local delivery to a fresh directory. Require a successful command and its matching receipt before claiming delivery.

Report observed failures, missing evidence and remaining uncertainty. Distinguish a passing automated check from human acceptance and release approval. Use lowercase `hecue` in commands, selectors and menu labels. Write **Hecue** in prose.
