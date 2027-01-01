# Contributing to Hecue

Hecue is in early development. Useful contributions include a reproducible example, a correction to the documentation or a clearer way to decide whether an outcome was achieved.

## Naming

Write **Hecue** in titles and prose, including natural-language requests such as “Use Hecue to check the download.” Use lowercase for names people type or select. Format those names as inline code in documentation.

| Context | Convention | Examples |
| --- | --- | --- |
| Chat shortcuts | Lowercase, including the action after the colon | `@hecue`, `$hecue`, `/hecue`, `$hecue:plan` |
| Picker labels | Lowercase without the trigger character | `hecue`, `hecue:plan` |
| Repository, packages, plugin IDs, CLI and skill directories | Lowercase with hyphens between words | `hecue`, `hecue-local`, `@hecue/contracts` |
| Environment variables | Uppercase with underscores | `HECUE_HOME`, `HECUE_LLAMA_HOME` |

Clients control the search behavior, trigger characters and attribution text such as “From Hecue”. Accept mixed case on forwarded selectors. Keep plugin targets, file paths, task IDs and the user's remaining text exact. Preserve the original spelling in quotes and captured evidence.

When adding an action, register its lowercase name in [tools/actions.ts](tools/actions.ts). Use the same name for the skill directory and front matter. Set the picker label to `hecue:action` and start its English example with `$hecue:action`, replacing `action` with the registered name. Include the shortcut in [the chat instructions](AGENTS.md), [the guide](README.md#choose-an-action) and [the packaged guide](tools/archive-readme.md#use-the-plugin-across-projects). Update the independent package checks. Run `npm run check` and the [client and package checks](#run-the-browser-and-package-checks) before submitting.

## Check a change locally

Use Node.js 24. Run `npm ci --ignore-scripts`, then `npm run check` for strict TypeScript checking, package boundaries and the Node test suite. Run `npm run rehearse` to inspect the six synthetic cases. Expected failures in this demonstration are test inputs. A test suite failure needs investigation.

Keep validation of unknown input in `@hecue/contracts`. Keep decision rules in `@hecue/kernel`, which accepts only type imports from the contracts package. Keep page fixtures in `examples/web/`, browser observers in `tools/web/` and scenario registration in `tools/runtime/plans.ts`. Project observers and file selection live in `tools/project/`. Keep generated acceptance inputs and answers out of the writer payload. The review step may read the primary cases. Exercise a positive case, a known violation and missing evidence. Choose names that describe the behavior in plain English.

For a reproducible review, use `npm run --silent rehearse -- --json`. Save one record's `review` object as a local JSON file. Run `node tools/rehearse.ts --review FILE` with that file. The exit codes are 0 for passed, 1 for failed, 2 for invalid input or a command error and 3 for pending. Review packets contain synthetic assertions and cannot authorize an action.

## Run the browser and package checks

The [CI workflow](.github/workflows/ci.yml) runs on pushes and pull requests to `main`. It uses macOS on Apple silicon so the process isolation tests run alongside the browser tests. To reproduce it from a fresh clone, use Node.js 24.16.0 and run

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run check:all
git status --short
```

The integration tests use local pages, temporary profiles, isolated Node commands and a process double for the model host. The Node integration cases require macOS and skip elsewhere. No API key is required. Use `npm run test:web` for the browser and integration suite. Use `npm run test:package` to build a private archive in a temporary workspace, install it offline, reopen the task after reinstalling, test the report reader and check cleanup. The package test uses the local copies of the pinned dependencies.

With a compatible Codex CLI on PATH, run `npm run test:plugin` to check native discovery. Use `npm run test:plugin -- dist` after building to check the packaged copy. In a temporary home the test registers a local marketplace, checks the plugin, the general skill and all eight actions from a separate project, then switches to a personal copy. It reinstalls the same version to refresh the cache and checks the bytes Codex resolves for all six choices and a reset. Keep the catalog logo fixed at 02 and include both skill icon sizes for every new action. The test removes the temporary profile. It opens no chat and makes no model calls. Confirm the visual layout in the target client separately.

For request-based tasks, test discovery without executing source, invalid or repeated checks, a failing preservation control and at least one omission found on review. For service changes, verify a successful response, a restart and the committed rows separately. Include a case that acknowledges a write and loses the data. Test each change against its visible behavior. For downloads, inspect the actual saved bytes and source. For persistence, reopen the value in another session and check an unaffected account. A screenshot alone cannot establish either result. When changing decisions or storage, include a frozen replay, a failure path and a check that missing evidence keeps the relevant criterion open.

## Use Hecue on its own changes

Create a private working directory with `mkdir -p .local`. Run `npm run test:self` on supported macOS. It copies the project's real usage meter to a temporary workspace, drops unknown calls from the total in the copy and verifies that Hecue detects the undercount. It also checks preview rejection, a known-good handoff, a separate mixed ledger and replay. Pass a new directory with `npm run test:self -- .local/meter-evidence` to retain the private records. This is a deterministic regression exercise with no model calls.

For a new change, choose a self-contained module and write a [project specification](README.md#run-a-project) with positive, negative and unchanged cases. Include an explicit build for TypeScript. Keep at least one behavior out of the repair task. Capture the failing baseline, repair in a separate workspace, then use [local delivery](README.md#retrieve-the-measured-result). Verify the withheld behavior on the restored files and compare the patch before copying any changes into the checkout. Run the surrounding type, integration and consumer tests separately. The selected module cannot establish the behavior of the entire repository.

## Check a private candidate

On Apple silicon with Node 24, the locked dependencies and matching Chromium installed, use `npm run qualify -- .local/candidate-check` with a new destination. Keep that directory private. The command runs the engineering, browser, self-use and package checks offline. It packs the development archive, fingerprints its actual contents, inputs, tooling and logs, then verifies the fingerprint. Supply `--reserved FILE` after the destination to check a private name list against both the source and the distribution. Without it the name check is omitted.

An input change during the checks invalidates the run. Preserve the exact archive and logs together. A matching fingerprint records file consistency. Review the results and any skipped tests before using the archive. Human research, independent evaluation and publication remain separate decisions.

## Check managed execution safely

The default test suite never launches a live model. The separate `npm run test:local` exercise requires the [pinned offline runtime](README.md#run-a-local-writer) and runs only on Apple silicon. It generates repairs for an arithmetic example and a temporary copy of the framework’s list validator, and tests interruption of a separate inference. Never add it to the default test path.

For Codex tests, use a process double. The browser integration replaces the adapter inside a disposable test process. The normal executable has no mock switch. Exercise cancellation, budget persistence and recovery with `node --test test/process.test.ts test/meter.test.ts test/managed-budget.test.ts`. Validate unmeasured and invalid responses separately from the happy path. Keep live smoke tests out of automated runs. Use a separately authorized synthetic task with an explicit account usage allowance.

## Share an example

[Search existing issues](https://github.com/minhechen/hecue/issues) first. If the example is new, [open an issue](https://github.com/minhechen/hecue/issues/new) in English. Include the following details.

| Question | Example |
| --- | --- |
| What did the person need? | An original poster suitable for printing. |
| What did the existing check verify? | The download request succeeded and a file appeared. |
| What did the person actually receive? | A small preview with the same filename. |
| How could someone reproduce this? | Open the asset library in a fresh browser, save the visible preview and inspect its dimensions. |
| What evidence would settle the question? | Compare the saved file with the known original. Observe whether a first-time visitor can find it without hints. |

Use synthetic data. State which details you observed directly and which are hypotheses. Mark untested scenarios clearly. Keep sensitive material out of public reports and follow the [security policy](SECURITY.md) if needed.

## Propose a change

For a small documentation fix, open a focused pull request against `main`. Explain the problem and how you checked the result. Check that links resolve on GitHub and that examples do not imply unreleased features are available.

For a new feature, start with the user outcome and an example that should fail. Discuss the scope before committing to a large implementation.

Keep feedback specific and respectful. Challenge a proposed test by explaining what it would miss and how another person could check it.
