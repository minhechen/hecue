# <img src="plugins/hecue/skills/hecue/assets/logo-02.png" width="36" height="36" alt="" align="absmiddle"> Hecue

**Did your coding agent fix the bug?** Hecue runs the same checks before and after a patch on fresh copies of your project. It shows what changed, saves the evidence and flags what still needs human review.

[**Try it in your browser**](https://minhechen.github.io/hecue/try/) · [Run locally](#try-the-wrong-file-example) · [Use in chat](#choose-hecue-in-chat) · [Check your project](#run-a-project) · [Choose a workflow](#choose-a-workflow)

The app says **“Changes saved.”** You sign in again and your settings are gone. [Try the interactive demo](https://minhechen.github.io/hecue/try/) to catch the lost update, inspect the request and retest a sample fix. It uses a simulated service in your browser. No installation required.

Using **Grok Build in Cursor**? [Set up the skill](#choose-hecue-in-chat), then type `/hecue` in Agent chat and describe what should work.

## Try the wrong-file example

Click **Download original** and the page says “Download started.” Both files look alike and share the name `poster.svg`. Hecue compares the saved bytes with the original and catches the 320 × 480 preview.

[![The same poster.svg goes from a 320 × 480 preview to the correct 1600 × 2400 original after the fix.](docs/poster-check.svg)](https://minhechen.github.io/hecue/try/?case=preview)

This local demo applies a predefined fix and tests the download on desktop and mobile screen sizes, including a retry after a failed request. **No account, API key or model required.**

Use Node.js 24, npm, Git and `diff` in a POSIX shell. Skip the first two lines in an existing checkout. Setup may need network access. The demo then runs offline.

```sh
git clone https://github.com/minhechen/hecue.git
cd hecue
npm ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/playwright install chromium
node tools/cli.ts demo poster print-check
```

Look for these lines in your terminal. If you get JSON, run `node tools/cli.ts show print-check` for the summary.

```text
Latest checks · 2 passed · 0 failed · 2 pending
Failed → passed · F1, F2
Pending · U1, V1
```

**Why is the result still `PENDING`?** Hecue verified that one original was saved on the first try (`F1`) and after a retry (`F2`). It still needs evidence that first-time visitors can do it unaided (`U1`) and that the action and recovery states are visually clear (`V1`). This demo accepts synthetic records only. Keep real participant data out of it.

[Read the browser checks](tools/web/poster.ts) · [Inspect the example page](examples/web/poster/index.html) · [Share a bug that passed your tests](CONTRIBUTING.md#share-an-example)

<details>
<summary>Inspect the evidence, rerun the demo or troubleshoot setup</summary>

Run `node tools/cli.ts inspect print-check` for the JSON record with evidence paths and build IDs. For another run, choose a fresh lowercase task ID such as `print-check-2`. Keep the same working directory or set `HECUE_HOME` to the original task root. The default is `.hecue` in the current directory. Keep evidence private.

Run `node tools/cli.ts --version` and expect `0.0.1`. Run `node tools/cli.ts doctor` and check `node24` and `chromium.installed`. An unavailable model host is fine for this example. The recorded setup uses macOS on Apple silicon, Node.js 24.16.0, Playwright 1.61.1 and Chromium 149.0.7827.55.

These commands use the current development branch. For a reproducible source install, check out the exact commit recorded in a trusted release manifest before running `npm ci`.

</details>

<details>
<summary>Try it without a browser</summary>

After `npm ci`, preview the checks without installing Chromium. This stores a separate local plan and shows its scope.

```sh
node tools/cli.ts plan poster my-task
node tools/cli.ts dispatch my-task
```

Look for four criteria and `"reason": "approval"`. No check has run yet. The browser demo above creates a separate task and needs no further approval. For six synthetic cases without a browser, run `npm run rehearse`.

</details>

## Choose a workflow

Start with a request and let Hecue map the relevant files, design checks and look for missed cases. After measuring the original behavior, it can ask an agent for a scoped edit. You can also supply your own checks and patch. Your original project stays untouched.

Hecue supports self-contained static websites, Node.js programs, exported functions and local HTTP services with optional SQLite checks. A pass covers the declared checks. Usability, design quality and release readiness require separate evidence.

| Goal | Requirements |
| --- | --- |
| [Plan checks from a request](#start-with-a-request) | The supported macOS Codex host, ChatGPT login and explicit transfer approval. |
| [Review outcomes with a second model](#review-outcomes-with-a-second-model) | Two model names on the same Codex account. Web review requires image support and permission to share rendered evidence. |
| [Supply checks and an edited copy](#run-a-project) | No model or account. Website checks use Chromium. Node.js, exported function and service checks require macOS process isolation. |
| [Generate edits offline](#run-a-local-writer) | Your own checks and the pinned local runtime and model on Apple silicon. |

Use only trusted, non-sensitive inputs. Hecue executes selected code during verification and stores copies, checks and evidence locally. See [supported execution](#supported-execution) before choosing a project.

The optional Codex integration in [0.0.1](VERSION) is experimental and requires the signed CLI 0.180.0-alpha.5.1 bundled with ChatGPT for macOS.

<details>
<summary>Installation, budgets and reference guides</summary>

- [Install a verified archive](#install-a-verified-archive) · [Upgrade, roll back or uninstall](docs/installation.md)
- [Manage Codex usage](#run-an-approved-codex-task) · [Set a task budget](docs/allocation.md) · [Reconcile costs](docs/cost.md)
- [Use project memory](#use-project-memory) · [Compare and reproduce](#compare-and-reproduce) · [Read reports with the SDK](#read-a-report-with-the-sdk)

</details>

## Choose Hecue in chat

Type shortcuts in lowercase. Select `@hecue` in the plugin picker and describe the result you want. Hecue can choose the steps for you.

> `@hecue` Our settings page says “Saved” but my changes disappear. Fix it and check that a failed save leaves my previous settings intact.

The chat agent interprets the request and its limits. Hecue checks the project scope, permissions and task history before each operation. A useful answer tells you what happened before and after, what still works, and which claims lack evidence. For planning only, try “`$hecue:plan` How would you detect a successful download that saved the wrong file?”

Look for `hecue` with the English description “Plan changes, fix issues and verify real-world outcomes”. The skill follows your request language for replies and defaults to English when no language is clear. You can [personalize the icons](#personalize-client-icons) on this device.

| Where you are | What to type | What makes it available |
| --- | --- | --- |
| Codex CLI or IDE extension | `$hecue` | Open this trusted checkout. Use `/skills` if you need to find it. |
| Codex skill picker with the plugin installed | `$hecue:` | Pick a specific action such as `hecue:plan` from the [plugin menu](#choose-an-action). |
| Codex or ChatGPT with a plugin picker and local project access | `@hecue` | Install `hecue` from `hecue-local` in the Plugins directory, then start a new chat. |
| Cursor Agent (Grok Build) | `/hecue` | In Agent chat, type `/hec` and press Tab. For a separate project, copy the skill to `.cursor/skills/hecue`. |
| VS Code with GitHub Copilot Chat | `/hecue` | Open a trusted project with skills enabled. Type `/hec` in Chat and press Tab to insert `/hecue`. |
| Claude Code | `/hecue` | Open this checkout with project skills enabled. |
| Terminal in this checkout | `node tools/cli.ts --help` | Follow the [quick start](#try-the-wrong-file-example). A locally installed package uses `./node_modules/.bin/hecue`. |

Use the [general skill](plugins/hecue/skills/hecue/SKILL.md) or `@hecue` when you want Hecue to choose the next step. Installing the plugin adds the action menu. A project skill can guide the agent on its own. To execute local checks, the agent also needs the [CLI and its dependencies](#try-the-wrong-file-example).

To check an installation without sending a prompt, open a new chat. Type `@hecue` and select `hecue`. Clear the draft, type `$hecue:` and choose `hecue:plan`. Check the selected label before sending. If the skill picker shows only the general skill, check that the plugin is installed and enabled. To check execution, ask the agent to run the local CLI with `--version` and report its output. Expect `0.0.1`. Chat execution requires model access even when the picker works.

When a client forwards the literal shortcut, Hecue accepts mixed case for the name and action. Your client controls picker search and may reserve a prefix for files or other tools. If the picker is unavailable, try “Use Hecue to check whether saved settings survive a reload.” The agent still needs access to the [skill](plugins/hecue/skills/hecue/SKILL.md), CLI and local project. Selection alone grants no permission to run project code, send files or spend model calls.

### Choose an action

Type `$hecue:` in a Codex skill picker and keep typing to narrow the list. Select one suggestion, then write your request. For example, try “`$hecue:gaps` Could the save confirmation appear even if the setting is lost after a reload?” The colon opens a search in the picker. Leave it out of terminal commands.

| Shortcut | When to use it |
| --- | --- |
| `$hecue:scan` | Find the files and entry points involved in a request. |
| `$hecue:plan` | Define what success looks like and how to observe it. |
| `$hecue:gaps` | Find broken behavior that could still pass the checks. |
| `$hecue:repair` | Fix a measured failure and retest the change. |
| `$hecue:verify` | Measure a baseline, check saved evidence or reproduce a result. |
| `$hecue:challenge` | Compare a working version with a known defect to test the checks. |
| `$hecue:evidence` | Trace a verdict to the observations behind it. |
| `$hecue:deliver` | Check readiness or restore a verified project to a fresh directory. |

### How automatic execution works

The chat agent chooses a scope from the request and respects explicit restrictions such as “only inspect”. The CLI accepts a literal selector or a forwarded Codex mention for this plugin. When the client consumes the selection, pass the remaining request with `--action auto` or the chosen action. A specialist still limits the work if the general mention is also present. The CLI uses recorded task state to decide what can run. Try these read-only commands from the checkout.

```sh
node tools/cli.ts actions
node tools/cli.ts route examples/web/settings '@hecue Check whether a saved preference survives a reload.'
node tools/cli.ts route examples/web/settings '$hecue:scan Find the save handler.'
```

The bundled settings page depends on a simulated service. Expect the automatic preview to request a narrower scope because a standalone scan cannot serve that endpoint. Use `node tools/cli.ts demo settings settings-demo` to run it with the bundled service.

After creating a [managed task](#start-with-a-request) or a [local project](#run-a-project), replace `ID` with its task ID. Keep its original working directory and task home.

| Command after `node tools/cli.ts` | Execution boundary |
| --- | --- |
| `dispatch ID` | Preview the next decision, permissions needed, scope, budget and current evidence. |
| `dispatch ID --action gaps` | Review coverage and weak checks without changing frozen criteria. Suggestions do not establish a defect. |
| `dispatch ID --action plan --run` | With managed approval, design checks and review omissions. Stop before measurement. |
| `dispatch ID --action verify --run` | Measure an approved first baseline only. A second call inspects the record. |
| `dispatch ID --action repair --run` | Attempt one authorized edit with local checks. Supply `--proposal DIRECTORY` for a handoff. |
| `dispatch ID --run` | Continue approved work until completion or a stop. A managed task can spend its remaining call budget, including independent judgment when configured. A handoff can measure one supplied proposal. |

Read `effect` and `attempts` to see what actually ran. Read `outcome` for the measured result. An exit code of zero also covers a preview or a safe stop. When `needsProposal` is true, prepare the authorized change in a separate copy and supply it with `--run --proposal DIRECTORY`. Missing evidence, unresolved usage, an interrupted task or an exhausted budget can block further work. A specific action never switches to the full loop. Comparing two trusted copies and delivering files still require separate commands and approval.

**When evidence is missing.** Start with `dispatch ID`. If it reports `recovery: remeasure`, authorized automatic dispatch (`dispatch ID --run`) can repeat the local checks on private copies of the same builds. It restores absent observer files only when every recorded digest matches. Look for `effect: remeasured` and check the outcome again. A failed match stays blocked. Each affected attempt gets one automatic remeasurement under its existing grant and time budget. This step never edits the project, replaces a file, regenerates a patch or invents a reviewer decision.

**When a check is in doubt.** Inspect the original evidence before changing code. For a contradicted control, review the expectation against the original input. For an unsupported claim, add an independent observation. Keep the original task and use a fresh task and approval for different requirements. Compare both versions under the revised checks and retain both results.

### Set up the desktop plugin

To use Hecue across projects, register the [local marketplace](.agents/plugins/marketplace.json) and install the plugin from this checkout with a compatible Codex CLI. Skip the first command if this source is already registered.

```sh
codex plugin marketplace add .
codex plugin add hecue@hecue-local
```

This updates your user configuration. Keep the source available. You can also install `hecue` from `hecue-local` in Plugins after registering the source. Restart the client and open a new chat. Look for `@hecue` in the plugin picker and `$hecue:plan` in the skill picker. Some clients also list the general skill as `hecue:hecue`. The plugin supplies instructions. It does not install Node, the CLI or a connection to your files.

For another project, see [the archive setup](tools/archive-readme.md#choose-hecue-in-chat). The project shortcuts depend on Git preserving symbolic links. The archive includes regular skill files for clients that require a copy.

## Personalize client icons

The catalog, `@hecue`, the general skill and all eight actions under `$hecue:` start with the navy and mint Hecue logo (02). The catalog always keeps 02. To use the portrait for `@hecue`, select **Portrait** under **Assistant** and save. Changing **Skills** alone leaves the assistant icon unchanged.

Run `node tools/cli.ts appearance --edit` and open the local URL within five minutes. Preview the icons, save your choices and expand **Use these icons in your client**. Saving creates a personal copy under `~/.config/hecue/appearance` or `$XDG_CONFIG_HOME/hecue/appearance`. Your checkout and client registrations stay unchanged.

| After `node tools/cli.ts` | What happens |
| --- | --- |
| `appearance` | Show the current choices and paths without writing files. |
| `appearance --assistant 04 --skills 03` | Set both groups separately. Omit either option to leave that group alone. |
| `appearance --assistant 20` | Use the portrait for `@hecue` only. Use `--assistant 02` to switch back. |
| `appearance 05` | Use the same logo for both groups. Choose `01` through `05`. Select portrait `20` separately with `--assistant` or `--skills`. |
| `appearance reset` | Restore the defaults at the same personal path. |
| `appearance sync` | Refresh the personal copy after upgrading Hecue and keep your choices. |

**Upgrading from the portrait default?** Earlier copies saved the portrait even when you left the assistant untouched. If `appearance` reports `needsSync`, run `appearance sync` to apply 02 or `appearance --assistant 20` to keep the portrait. Future syncs remember that choice.

**Connect Codex once.** After saving, check `codex plugin marketplace list`. If `hecue-local` already points to the personal `marketplace` path, skip registration. If it points elsewhere, confirm you want to replace that source before running `codex plugin marketplace remove hecue-local`. Register the new source with `codex plugin marketplace add "<absolute marketplace path>"` using the path from `appearance`.

**Refresh Codex after each change.** Run `codex plugin add hecue@hecue-local` even when the version stays the same. Restart the client and check both pickers in a new chat outside this checkout. A project skill may take precedence over the installed one.

For a portable installation, link the reported `skill` directory where supported or copy it again after each change. Clients control how suggestions appear. The tested Cursor (Grok Build) picker used a built-in symbol and VS Code Copilot Chat showed text only. Both accepted `/hecue`. Claude Code installation files were checked separately. Its picker was not tested.

## Start with a request

This example uses a small title formatter that trims both ends but leaves repeated spaces inside. From the checkout, create a disposable project in a new directory. You can also use this project for the [offline example](#run-a-project).

```sh
mkdir -p tmp
mkdir tmp/my-tool && (
  cd tmp/my-tool || exit 1
  mkdir bin lib
  echo 'import title from "../lib/title.mjs"; console.log(title(process.argv[2]));' > bin/title.mjs
  echo 'export default input => input.trim();' > lib/title.mjs
)
node tmp/my-tool/bin/title.mjs "  North   Star  "
```

The command prints the two words with three spaces between them. Inspect the proposed scope without starting Codex.

```sh
goal="Trim titles and collapse repeated whitespace in the CLI. Preserve spelling and case."
node tools/cli.ts scan ./tmp/my-tool "$goal"
node tools/cli.ts task normalize ./tmp/my-tool "$goal" codex 4
node tools/cli.ts show normalize
node tools/cli.ts inspect normalize
```

The task should report `mapped` and zero model calls. The scanner ranks entry points, traces static references and reads package metadata without executing project scripts. It selects up to 64 text files totaling 220 KiB and proposes up to 32 editable paths. It skips hidden paths, common sensitive filenames, tests, dependency trees and build directories. Use simple exclusion patterns in `.hecueignore` or `.gitignore`. Negations cannot restore excluded files.

The local `workspace` map lists package exports, possible cross-package links and related tests, documentation and observers. Inspect `workspace.blockers` before spending any calls. When multiple packages look plausible, specify the entry path in the request or narrow the root. Mapping a link does not install its dependencies. Automatic tasks require a self-contained executable selection. Related context paths and package manifest contents stay local.

Discovery is heuristic. Check the proposed entries, warnings and **every file in `.hecue/normalize/input/`**. An ordinary source file may contain secrets. Choose a narrower root or a manual specification if anything is missing or private.

**The next commands authorize data transfer and can consume ChatGPT account usage.** Approval covers the request, selected source files and their relative names and permissions, dependency map, generated planning material and later candidate sources. Use the [supported host](#run-an-approved-codex-task) and a total limit of 3–5 launches. A limit of four allows one design, one review and up to two edits.

```sh
node tools/cli.ts approve normalize --send-task
node tools/cli.ts execute normalize
node tools/cli.ts show normalize
```

| Stage | What Hecue checks |
| --- | --- |
| Design | The first model call selects a subset of the proposed editable files and describes the requested outcome and a behavior to preserve. |
| Review | A separate call sees the original cases and looks for missed boundaries, failures, recovery or persistence. It can add cases or flag a blocker. It cannot change prior checks or widen the edit scope. |
| Baseline | Hecue locks the cases before measuring the unchanged input. A control that fails here stops the task for review. A passing baseline needs no edit. |
| Repair and verification | The writer gets the goal, scoped files, build settings and pass or fail by category. Hecue keeps generated cases, expected answers and raw readings out of the edit request. The host measures the candidate from scratch, including every control. |

To inspect the assumptions, identified gaps and exact cases before execution, run `prepare normalize` after approval and then `inspect normalize`. Preparation uses the two planning calls. Continue with `execute normalize` or cancel and create a new task with a clearer request. Use `run normalize` for the baseline alone after preparation.

The planning and review calls use the same provider. They can share a misunderstanding. A pass means the frozen observations matched. Keep separate acceptance cases for high-impact outcomes, and have people assess subjective quality.

For requests to preserve a selected filter, tab or view across reloads, Hecue can add up to four checks before locking the plan. It looks for a click on a hash link followed by an exact visible acknowledgement. Each `derived-*` case replays the original steps up to that acknowledgement, reloads immediately and checks for the same result. Inspect these cases for transient messages or ambiguous requirements. The rule is heuristic and only covers interactions in the proposed plan.

### Review outcomes with a second model

Use this optional workflow for goals like “make it clear that a draft is safe to return to.” The ordinary task workflow keeps rendered evidence local. Here a second model can reject a functionally correct build based on the experience it observes.

Use a trusted, self-contained project. Set `WRITER` and `REVIEWER` to distinct model names available in the signed client. Review the selected files and the transfer scope in `show` before approving.

```sh
node tools/cli.ts task draft ./notes "Restore unfinished drafts on reload and show when my work is safe. Keep note creation working on a phone and desktop." codex 6 --outcome-review "$WRITER" "$REVIEWER"
node tools/cli.ts show draft
node tools/cli.ts approve draft --send-outcomes
node tools/cli.ts prepare draft
node tools/cli.ts inspect draft
node tools/cli.ts execute draft
node tools/cli.ts show draft
```

**What leaves the machine.** Both models see selected source files during planning. The reviewer sees original inputs without the expected answers. Its later assessment runs in a fresh process with the user goal, frozen questions, test stimuli, measured output excerpts and up to eight final browser screenshots (12 MiB combined). The writer receives no screenshots, reviewer text or test answers. See [data and execution limits](SECURITY.md). This mode cannot use a selected memory lesson.

1. **Freeze the questions.** The reviewer identifies missed scenarios and writes questions about the experience before an edit. Inspect `plan.intent.questions`, `questionSources`, `risks` and `explorations`. Each question has a required case in the same position in `questionSources`. Local rules can add up to four `explore-*` cases for repeated reloads, independent draft fields, recent edits, keyboard activation or a second service restart. They reuse existing stimuli and expectations. Check their assumptions before continuing.
2. **Observe the result.** Every required functional check and any strict review must pass before the reviewer sees a build. Each finding cites recorded cases. The overall assessment must cite a screenshot at each tested width for a web pass. A supported rejection can guide another edit. Uncertainty stops editing. A rejected or pending build remains a preview.
3. **Verify the decision.** Inspect the observations and citations alongside the screenshots. Bundle verification checks the build, the exact evidence submitted, the questions and the stored decision. Reproduction reruns the deterministic checks without calling a model. It cannot establish that another reviewer would agree.

To run unattended after approval, call `execute` once. You can skip `prepare` when you do not need a checkpoint before the baseline. New outcome reviews use `targeted-v3`. Hecue reserves a frame for every web case assigned to a question and for each tested width. Identical frames share one slot. The remaining slots favor additional scenarios and primary outcomes. Inspect the image numbers and case IDs in the report. Missing required frames stop dispatch. A missing required citation makes the decision inconclusive. Older records keep their original evidence selection rules. The writer gets a short description of the observed problem, the interaction or viewport class when relevant, and fixed suggestions. A reviewer selects from a closed list. Hecue prioritizes regressions, flags repeated failures and counts restored checks. A missing, transparent or obstructed target still fails the check. Its diagnostic sample cannot establish a wrong value. Every edited build runs the frozen checks again.

New guided plans with `recheck: "once"` allow one additional reviewer call per build under `--send-outcomes`. If the first review lacks support and reports no violation, Hecue preserves it in `preliminary`, repeats the frozen observations and checks for drift. With sufficient time, calls and tokens left, a fresh reviewer process receives the same cases plus repeat results and whether input variations changed the observations. The writer stays idle. Persistent uncertainty leaves the result pending. A violation alongside missing evidence fails the assessment and stops automatic editing. Existing plans without this setting keep their original limits.

Inspect `execution` for attempted and measured edits, the accepted attempt number, automatic corrections and operator events. Each failed build can include a `repair` summary derived from the evidence. These suggestions are hypotheses. An empty operator count alone cannot establish an unattended pass. Check the journal, independent decision and restored product.

Choose **4–8 total launches**. Two cover design and coverage review. A successful repair and its assessment each take one. An already working baseline still needs assessment. Automatic execution reserves room for review before another edit. If an explicit rejection exhausts the call limit, the operator can authorize one further pair with `extend ID NEW_TOTAL_CALLS --send-outcomes` and then `execute ID`. The new total must be exactly two higher and no more than eight. This retains the time, token and build limits, previous usage and frozen criteria.

In unattended mode one rejected proposal per task may receive a fresh, metered attempt. This applies to missing or ambiguous edit targets, overlaps, unchanged content, too many otherwise well-formed edits and conflicting structured answers. The rejected proposal is discarded. For 2–8 writable files totaling at most 48 KiB, the Codex writer supplies complete contents for changed files. A byte-identical file is ignored alongside actual changes. Duplicate targets and empty replacements invalidate the batch. The host validates all files, prepares the entire build and cumulative patch privately, checks the source snapshots again and publishes the pair together. For other scopes, ambiguous locations, overlaps or too many edits trigger a request for exact line labels tied to the path and original file contents. At most eight non-overlapping edits can be applied together. This consumes a build slot and needs room for the next edit and review. Manual `repair` stays single-step. Unknown usage, invalid scope, cancellation or insufficient evidence stops automatic execution.

Model separation uses distinct client selectors and fresh processes on one provider. Hecue cannot verify the underlying weights, guarantee independent errors or measure human satisfaction. Images sample specific states. A citation establishes the source of a claim and can still be misinterpreted. Use separate withheld checks and real user review for consequential decisions.

### Complete a fresh task without intervention

For a new outcome review, stop after the `approve draft --send-outcomes` step above. If local export and replay are also authorized, use this single command before any preparation or edit.

```sh
node tools/cli.ts complete draft ./draft-run --approve
```

Choose a new directory outside task storage. This consumes the existing grant. Hecue records the start, designs and challenges the checks, measures the original and runs the managed loop. Two consecutive edits blocked solely by the same unchanged browser click stop the loop. An approved task cannot automatically renew its grant. A stopped run exits nonzero. Inspect `result.json` for the reason, steps, usage and recorded operator events. A hard interruption can leave only `start.json`. Keep it and reconcile the task before proceeding.

Require `status` of `delivered` and a matching `delivery/receipt.json`. Inspect `delivery/restored/` for the measured copy. A working baseline can be delivered without an edit. Count a repair only when the input and output differ and the relevant failed checks improved. The operator event count covers the task journal and cannot prove who controlled the machine.

Read `review` on the result from `complete` or `deliver` when available. The `changed` flag distinguishes a repair from an already working baseline. Check `acceptance`, `experience` and the flagged `cases` under `review`. An advisory delivery can still have weak checks or interaction issues. Follow `next` and inspect the evidence before using the result. Choose [strict review](#review-the-experience-and-test-the-checks) at task creation to require stronger evidence.

For an [independent automatic holdout](docs/blind-evaluation.md), freeze the original, goal and private observer before the task. Keep the first attempt even on a stop. Use the separate [first-use study](docs/experience-study.md) to preflight two websites and record consented observations. A rehearsal, a model review or a browser check leaves human acceptance open.

## Run a project

To control the exact case inputs, expectations and sharing scope yourself, use a JSON specification. This workflow copies only the named files. No scenario registration or framework changes are needed. Run `node tools/cli.ts schema` to print the structural JSON Schema. Planning also checks file scope and cross-references.

Use the [two-file title formatter](#start-with-a-request) on macOS. You only need the project creation block. Save the following specification as `tmp/title.json` outside the selected files.

```json
{
  "projectId": "titles",
  "request": "Normalize repeated spaces in titles. Preserve spelling and case.",
  "files": ["bin/title.mjs", "lib/title.mjs"],
  "writable": ["lib/title.mjs"],
  "share": ["lib/title.mjs"],
  "checks": [
    {
      "kind": "node", "id": "spaces", "entry": "bin/title.mjs",
      "expectation": "Collapse runs of spaces and trim both ends.",
      "args": ["  North   Star  "], "stdin": "",
      "stdout": "North Star\n", "stderr": "", "exitCode": 0
    },
    {
      "kind": "node", "id": "control", "entry": "bin/title.mjs",
      "expectation": "Preserve an already normalized title.",
      "args": ["iOS Guide"], "stdin": "",
      "stdout": "iOS Guide\n", "stderr": "", "exitCode": 0
    }
  ]
}
```

For offline evaluation, use `project ID ROOT SPEC.json` without a writer. Review the frozen plan, then approve local execution. A failing baseline permits a handoff from a directory containing the same selected files, with edits confined to `writable`. Set `share` to an empty array for offline-only recipes.

```sh
node tools/cli.ts project titles-local ./tmp/my-tool tmp/title.json
node tools/cli.ts inspect titles-local
node tools/cli.ts approve titles-local
node tools/cli.ts run titles-local
node tools/cli.ts show titles-local
```

Expect `spaces` to fail and `control` to pass. Copy only the selected files and preserve their permission bits. Hecue checks the proposed paths and modes before spending a repair attempt.

```sh
mkdir tmp/edited-copy &&
  cp -Rp tmp/my-tool/. tmp/edited-copy/ &&
  printf '%s\n' 'export default input => input.trim().replace(/\s+/g, " ");' > tmp/edited-copy/lib/title.mjs
node tools/cli.ts repair titles-local ./tmp/edited-copy
node tools/cli.ts show titles-local
```

Both checks should now pass. The original `tmp/my-tool` still prints the extra spaces.

For autonomous repairs, create a separate task with a call limit. Inspect the request, public expectations, file list and frozen contents under `.hecue/titles-auto/input/` before approving. **The next approval authorizes sending data to Codex and can consume account usage.** The host sends the current contents and relative names in `share`, their edit permissions, the request and each public expectation with its outcome. Keep sensitive values out of these fields. The host excludes case arguments, exact assertions, raw output and screenshots from the proposal. Every writable path must be shared for this mode.

```sh
node tools/cli.ts project titles-auto ./tmp/my-tool tmp/title.json codex 2
node tools/cli.ts inspect titles-auto
node tools/cli.ts approve titles-auto --send-project
node tools/cli.ts execute titles-auto
node tools/cli.ts show titles-auto
```

A passing baseline consumes no model calls. After a measured failure, each proposal starts from the latest measured build. The host applies up to eight unambiguous edits to existing files, freezes a cumulative patch against the original and repeats **all** checks. The writer cannot submit a verdict. Missing evidence or an interrupted measurement stops the loop. Use a new task to change the checks.

### Review the experience and test the checks

New `task` and `project` plans include an advisory review. After each passing functional case, Hecue repeats it in a fresh environment and runs up to two variations with the original expected outcome. These observations run locally. They use the task's time budget without adding model calls. Older plans and rehearsal examples keep their original behavior.

Use `show ID` for findings and `inspect ID` for `builds[].quality`. The ordinary functional check runs first, without any delay for visual measurements. Web repeats examine the entry state (step 0) and the state after each action. An issue must appear in two samples. The case JSON includes structural element paths and measurements. A separate `*.review.png` captures one representative step when findings exist.

- **Experience.** Hecue looks for horizontal overflow, clipped or obstructed buttons, missing button names and English creation headings that conflict with an active edit form. At widths up to 480 CSS pixels it also checks for 44 × 44 buttons and 8 pixels of separation. These are product heuristics. Only the exercised states and viewports are sampled. A clear result leaves visual appeal, user comprehension and real-device behavior open.
- **Sensitivity.** Variations can omit a save, shorten a CLI argument, remove module arguments, or omit a service write before a read. A changed result shows sensitivity to that variation. A match before clicking Save can reveal a preview that looks like a committed change. An unchanged value may also be a valid default. Inspect each trial. A crash, missing target or unavailable reading cannot demonstrate sensitivity. An inconsistent repeat is marked `unstable`. Cases without a supported variation are `unprobed`. Failed functional cases defer the probes.

Add `--strict-review` when creating a task to make these checks required. The policy stays fixed through both planning passes and subsequent repairs. Strict review requires a repeatable result and evidence of sensitivity for each authored check or each generated `target`. The report lists other generated cases separately. Use advisory review for deliberate invariants or static assertions. An unresolved required check pauses edits. Review the observations and start a new task with stronger criteria. A measured experience issue alone allows a scoped repair. Managed repairs can receive fixed advice about the issue types. The writer never receives the review images, trial values or element paths.

After the title formatter example, test whether the frozen checks actually distinguish the corrected and original versions.

```sh
node tools/cli.ts project titles-strict ./tmp/edited-copy tmp/title.json --strict-review
node tools/cli.ts approve titles-strict
node tools/cli.ts run titles-strict
node tools/cli.ts show titles-strict
node tools/cli.ts challenge titles-strict ./tmp/edited-copy ./tmp/my-tool ./tmp/title-comparison --approve
```

`challenge ID REFERENCE REJECTED NEW_DIRECTORY --approve` runs the original functional checks on two distinct, trusted source copies. Supply a known good reference first and a version with one known defect second. The reference must pass before Hecue tests the second copy. The comparison excludes the added review criteria, records both source digests and the frozen check digest, and leaves the task and its verdict unchanged. Inspect `challenge.json` and the per-case evidence in the new directory.

| Result | Interpretation |
| --- | --- |
| `detected` | At least one completed observation distinguishes the rejected version. This is the only zero exit status. |
| `escaped` | Both versions passed. Add a case for the missing behavior. |
| `baseline-failed` | A measured result contradicts the reference. Check the reference and expectations. |
| `inconclusive` | The comparison lacks a reliable distinction. For a list, assert its visible contents or count instead of selecting an item that only exists when the answer is right. |

For a simple `:only-child` text assertion, a failed selector alone is inconclusive. The comparison can confirm a uniqueness violation when three samples show the expected text on exactly one visible row and at least one additional visible sibling. Repeat with independent defects. A single detected defect cannot establish complete coverage or validate the intended meaning of the request.

#### Hold a delivery after confirming a missed defect

First verify the defect independently. For example, compare the saved file with a trusted ledger. A label on a source directory proves nothing about its behavior. Only with explicit authorization to change the task, repeat the comparison in a fresh directory and append `--confirm CHECK ACTOR REASON`. Use the ID of the passing check that missed the defect and a reviewer distinct from the writer.

```sh
node tools/cli.ts challenge sales ./good ./bad ./proof --approve --confirm status auditor "The exported CSV omits the second transaction."
node tools/cli.ts dispatch sales --action deliver
node tools/cli.ts strengthen sales ./good ./extra-checks.json ./retest auditor "Compare both rows with the original ledger." --approve
```

Only an `escaped` comparison against the current measured build can set `deliveryHeld: true`. It still exits nonzero. Hecue binds the comparison to the task, check, revision, environment, frozen checks and both source digests. The report retains the original measurement and records a separate failed decision. The held task can export a diagnostic preview. It cannot issue a verified delivery or restore that preview. Previously exported copies remain independent.

Supply a nonempty JSON array of additional checks with fresh IDs in `extra-checks.json`. Under a valid grant, `strengthen` runs the combined checks on the same reference and the stored rejected build. Read `reassessment.json`. Only a new check that distinguishes the two versions produces `proposed-checks.json`. Inspect this local specification, which retains the old functional checks and clears `share`. Create a fresh project task with it, review the scope and review policy, approve again and measure both the original and the proposed change. The prior hold and approval stay with the old task.

### Require evidence of the requested effect

Before measuring, inspect `coverage` in `dispatch ID`. Each required effect lists the checks that can observe it. To declare obligations explicitly, add a top-level array such as `"requires": ["download", "retry-download"]` to the project specification. Supported values are `download`, `retry-download`, `reopen`, `account-save`, `refused-save` and `unchanged-arguments`. Use separate direct and retry checks for the same frozen asset. Pair a refused save with a successful save on the same preference.

Hecue also recognizes common English and Chinese requests for these effects. This inference is limited. Review coverage and the expected values yourself. A success message cannot establish the bytes in an export. With one suitable reload check, planning can add a separate tab reopening check. An argument preservation requirement enables before-and-after comparisons on every module case. If the plan lacks direct support, the required `direct-evidence` criterion stays pending and delivery stops. A measured violation still fails. Check sensitivity and strict review are separate decisions.

### Check a website

A project may combine Node and Web checks. For a static page include its HTML, scripts, styles and other required text assets in `files`. Use CSS selectors, an explicit viewport and one visible assertion per check. Here is one entry for the `checks` array.

```json
{
  "kind": "web", "id": "retained", "entry": "index.html",
  "expectation": "Keep an edited title after a reload.",
  "width": 390, "height": 844,
  "actions": [
    { "action": "fill", "selector": "#title", "value": "North Star" },
    { "action": "click", "selector": "#save" },
    { "action": "waitForText", "selector": "#status", "value": "Saved" },
    { "action": "reload" }
  ],
  "assertion": { "selector": "#title", "property": "value", "equals": "North Star" }
}
```

Each case runs up to 24 actions. For asynchronous writes, wait for an observable acknowledgement such as the page's own `Saved` message before reloading. Use a separate case for an immediate refresh while a write may still be pending. Acknowledgement alone cannot prove persistence.

| Interaction | What to supply |
| --- | --- |
| `click`, `doubleClick` | The CSS selector of one control. |
| `select` | A native, single-choice select and the exact option `value`. A duplicate, hidden or disabled option is invalid. Check the resulting state separately. |
| `probeClick` | A CSS selector for a negative control. Aim a real pointer at its visible, unobstructed center and check that the previous state is preserved. A disabled native button can legitimately ignore the click. Use ordinary `click` for required activation. |
| `clickButton` | An existing container selector and the exact accessible `name` of one descendant button. Narrow the scope to one row for repeated labels. |
| `pressButton` | Use the same container and accessible name, then a `key` of `Enter` or `Space`. The observer focuses the button, verifies focus and sends a real key press. This does not measure Tab reachability. |
| `fill`, `waitForText` | A selector and a `value`. The wait requires stable, visible, nonempty text. |
| `press` | The selector to focus and a `key` of `Enter`, `Escape`, `Space` or `Tab`. |
| `reload` | No other fields. The case retains its browser storage. |
| `reopen` | Close the current tab and load the entry in a new tab in the same browser context. Session storage is lost and local storage survives. This does not test a fresh sign-in. |

Assert exact visible `text` or a form control's `value`. The properties `checked` (checkbox or radio), `focused`, `visible`, `expanded`, `emptyList`, `fits` and `touchTargets` take the strings `"true"` and `"false"`. A missing target fails either expectation. `visible` distinguishes an attached hidden element from an exposed one. `expanded` reads `aria-expanded` and checks the rendered state of its `aria-controls` region when provided. An independent web review can also follow up to four Tab presses from a focused expanded disclosure after the final screenshot. Use `fits` to check horizontal overflow of the element and page. Single-line inputs may scroll their own text. For a specific large-button requirement, `touchTargets` examines 1–128 rendered buttons in a scope, checking at least 44 × 44 CSS pixels, 8 pixels of separation on either axis, horizontal fit, clipping and sampled pointer hits in the viewport. These measurements are heuristics. Check real devices, keyboard behavior and the screenshots separately.

New browser outcome plans record `plan.intent.browserControls`. In these plans a text wait scoped to `button` needs one accessible button with that name and matching visible text. A pointer-transparent label can activate its associated native checkbox or radio only when the control receives the actual hit at the center of the label.

When the request explicitly mentions assistive technology, a screen reader, accessible state or `aria-pressed`, check for `pressed-v1` before approval. The reviewer can then inspect up to eight visible toggle button names and pressed states per case from Chromium's accessibility tree. Only explicit true or false states are sampled. An empty sample is inconclusive. This does not measure announcements on a real screen reader.

Use `buttonReady` with a container such as `body` and the exact button name in `equals` to check a recovery action before activating it. The observer checks its accessible name, visible text and click readiness without clicking. Use a second case to measure the result of activating the control. A list region can legitimately disappear after its last row is deleted.

For an ordered, populated native list, use `listText` on its `ul` or `ol`. Each rendered direct `li` contributes one line, with nonblank text nodes separated by single spaces. For example, `"Ticket +5\nBus -2"` matches two records in that order. Button labels and rows styled with `display: none` are excluded. Check action buttons and keyboard behavior separately. The observer rejects nested lists, lists with more than 512 children and readings it cannot confirm in the viewport. Use a separate assertion for an empty view.

Use `emptyList` on a stable native `ul` or `ol` after deleting its last row. An empty list may naturally collapse to zero height. The observer checks its identity and surrounding visibility across samples. Hidden rows cannot establish emptiness. Use a separate assertion for totals, visible feedback or a filtered view.

Use `show ID` to locate a failed step, an unstable reading or browser errors. The linked JSON and adjacent screenshot stay in the task directory. Treat them as project data.

### Check a downloaded file

Add `download` to the Web check alongside the visible assertion. Chromium must save exactly one file after the final activation. This example checks the name and every UTF-8 byte, including line endings.

```json
{
  "kind": "web", "id": "export", "entry": "index.html",
  "expectation": "Save both sales rows in order.",
  "width": 390, "height": 844,
  "actions": [{ "action": "click", "selector": "#export" }],
  "assertion": { "selector": "#status", "property": "text", "equals": "Downloaded" },
  "download": { "name": "sales.csv", "content": "Name,Value\nA,3\nB,5\n" }
}
```

For binary or longer files, use `name`, `bytes` and a known lowercase `sha256` in place of the text expectation. For a static asset, use `{ "name": "poster.svg", "source": "original.svg", "failFirst": false }`. Include the source in `files` and keep it read-only. Both challenge copies must use that exact asset. A direct save requires one request. For a separate retry case, set `failFirst` to `true`, use `waitForText` to check visible failure feedback after the injected HTTP 503, then activate retry. The observer requires one request before retry, two in total and no early download.

Use a final click, named click or keyboard activation and optional feedback waits. The observer waits up to 1.2 seconds after the visible assertion for a download to start, up to 2 seconds for file access and 350 ms for duplicates after capture. Later activity falls outside this check. Downloads are enabled only for checks that request them. The first readable, nonempty file up to 4 MiB stays in local evidence as `<id>.download` and is included in exports. Treat these files as untrusted data. The independent outcome reviewer can receive file metadata, including the name and digest. The file payload stays out of the judgment packet.

### Check a service or library

A service check runs an ordered conversation with a local HTTP server. The selected Node entry must listen on the Unix socket path in `process.env.HECUE_SOCKET` or the raw `process.env.PORT` string. Numeric ports are unsupported. Open the temporary SQLite file using `HECUE_DB`, `DB_PATH` or `DATABASE_PATH`. Each case starts with a fresh private store. Setting `restart` stops the service before the next request and reopens the same store. The host reads the table after shutdown. For example, a service that only acknowledges the write would fail this check.

```json
{
  "kind": "service", "id": "durable", "entry": "server.mjs",
  "expectation": "Keep the saved title across a service restart.",
  "requests": [
    { "method": "POST", "path": "/titles", "body": "{\"name\":\"North Star\"}",
      "status": 201, "response": "{\"name\":\"North Star\"}", "restart": false },
    { "method": "GET", "path": "/titles", "body": "",
      "status": 200, "response": "[\"North Star\"]", "restart": true }
  ],
  "database": { "table": "titles", "columns": ["name"], "rows": [["North Star"]] }
}
```

**Verify a preference from the form to the database.** Add a `ui` object to a service check. Include the HTML page, its local assets and the Node service in `files`. In this example the service seeds two disposable accounts with weekly digests. Chromium selects Alice, changes one field and clicks Save. Hecue checks the notice, reloads the page and opens the same account in a fresh browser context.

```json
{
  "kind": "service", "id": "frequency", "entry": "server.cjs",
  "expectation": "Keep Alice's daily digest after reopening while Bob retains weekly.",
  "ui": {
    "entry": "settings.html", "width": 390, "height": 844,
    "signIn": "#use-alice", "field": "#frequency", "submit": "#save", "notice": "#status",
    "initial": "weekly", "value": "daily", "success": "Saved", "refusal": "Save refused",
    "injectRefusal": false
  },
  "requests": [
    { "method": "GET", "path": "/prefs/alice", "body": "", "status": 200, "response": "{\"frequency\":\"weekly\"}", "restart": false },
    { "method": "PUT", "path": "/prefs/alice", "body": "{\"frequency\":\"daily\"}", "status": 200, "response": "{}", "restart": true },
    { "method": "GET", "path": "/prefs/alice", "body": "", "status": 200, "response": "{\"frequency\":\"daily\"}", "restart": false },
    { "method": "GET", "path": "/prefs/alice", "body": "", "status": 200, "response": "{\"frequency\":\"daily\"}", "restart": true }
  ],
  "database": { "table": "prefs", "columns": ["owner", "frequency"], "rows": [["alice", "daily"], ["bob", "weekly"]] }
}
```

Keep these four steps and restart flags. The observer stops the service to inspect the committed rows before the write, after reload and after the fresh session. The first two columns are a unique key and the preference as text. Put the target first with its expected final value. List every other row as an unchanged control. A missing read leaves the check pending when there is no confirmed violation.

Use a separate check for refusal. Expect a 4xx write response and the initial value in both subsequent reads and the target row. Use `injectRefusal: true` to return the specified error without forwarding the write, or `false` to exercise the service's own rejection. The observer checks the visible refusal and watches the specified notice elements for a conflicting success message.

Use CSS selectors and one native text field, select, checkbox (strings `"true"` and `"false"`) or named radio group. Include `signIn` only for a one-click sample account selector. It runs at initial entry and in the new context. Reload must retain the account. Only the specified same-origin fetch or XHR calls are forwarded to the private socket. The page must load with one GET and submit one POST, PUT or PATCH. Real credentials, live authentication, cookies forwarded to the server and additional API calls are outside this check.

For a library, use `"kind": "module"` and specify `exportName`, `arguments` and `result` alongside `id`, `entry` and `expectation`. Encode the argument array and expected JSON result as strings. For example, `"arguments": "[2,3]"` and `"result": "5"` call a function with two numbers.

For an existing module that runs without a build, `referenceArguments` lets you check compatibility against the original export. For example, if a formatter should drop missing entries, use `"arguments": "[[1,null,2]]"`, `"referenceArguments": "[[1,2]]"` and `"result": ""`. Hecue measures the original function twice in separate processes with the reference inputs. Both readings must agree. It compares the candidate's output on the requested inputs with that original output. The two readings and original source digest stay with each observation. Inspect the inputs to confirm the comparison reflects the intended transformation. For a new export, use a literal result.

### Supported execution

For TypeScript, a top-level `build` object can declare a single bundle. For example, use `{"entry":"src/server.ts","output":"compiled/server.mjs","platform":"node","format":"esm"}` and point service checks at `compiled/server.mjs`. For browser builds, use `"platform":"browser"` and point the check at the page that loads the output. Request-based planning infers Node TypeScript entries and recognizes simple browser esbuild scripts with an explicit `--outfile`. Build failures leave runtime checks pending. Reproduction rebuilds the selected source in a fresh directory.

| Scope | What runs |
| --- | --- |
| Node.js 24 on macOS | A fresh, restricted process per case. Exact UTF-8 stdout, stderr and exit code, including trailing newlines. Five seconds per case and 128 KiB combined output. Local imports only. |
| Exported function | A fresh restricted Node process calls the named or default export with JSON arguments and compares its JSON result. New outcome reviews also compare nested input values after a successful call. With `preserveArguments: true`, a change fails the check. With `false`, the reviewer sees the comparison and can assess intentional in-place changes. Omitting the field in a manual check skips the comparison. Temporary changes reversed before completion are invisible. |
| Local HTTP service | Private Unix socket on macOS. Up to 12 requests per case. Response status and body, optional restarts and independent SQLite table and column checks. No live database. |
| Build | Pinned esbuild 0.27.4, selected local sources and Node built-ins for a Node target. Bundling does not type-check the project. |
| Static website | Pinned Chromium, fresh offline storage per case and selected files served in memory. [Drive keyboard and pointer interactions](#check-a-website), then check text, form state or layout. Matching requires consecutive samples, no browser errors and no blocked requests. Inspect the screenshot for visual quality. |
| Project files | Up to 128 nonempty UTF-8 files, 512 KiB each and 4 MiB total. Use relative paths without links, hidden segments or installed dependency trees. The serialized project input to the writer is capped at 480 KiB. |
| Acceptance | One to 32 required checks. Include a regression control and an independent case the implementation does not get to see. Use deterministic inputs and outputs. |

Hecue does not run package scripts, install project dependencies, contact live backends or edit the source checkout. Prepare self-contained inputs first. Computed imports, external runtime packages, arbitrary build pipelines and services requiring a TCP port are outside this workflow. Author the checks independently and ensure they exercise the behavior you care about. An incomplete specification can still pass.

### Retrieve the measured result

Use `titles-local` after the offline repair, or substitute another passing task ID. The bundle includes **all selected files and acceptance cases**, even those withheld from the model. Choose fresh, private destinations.

For a trusted project, run all delivery checks in one command while the grant is active.

```sh
node tools/cli.ts deliver titles-local tmp/title-delivery --approve
node tmp/title-delivery/restored/bin/title.mjs "  North   Star  "
```

The command verifies the exported `bundle/`, repeats each build's functional observations in `reproduced/` and writes the accepted files under `restored/`. It checks the current task and evidence again before writing `receipt.json`. An expired grant, missing evidence, changed task, failed reading comparison or incomplete usage blocks delivery. The command makes no model calls. The original model assessment is retained. A failure may leave diagnostic files. Require a zero exit code and a receipt for this task in a fresh destination outside task storage. A local receipt grants no publication rights. Check [review warnings](#complete-a-fresh-task-without-intervention) before using the files.

To perform the steps individually, run

```sh
node tools/cli.ts export titles-local tmp/title-bundle --approve
node tools/cli.ts verify tmp/title-bundle
node tools/cli.ts reproduce tmp/title-bundle tmp/repeat
node tools/cli.ts restore tmp/title-bundle tmp/accepted-files
node tmp/accepted-files/bin/title.mjs "  North   Star  "
```

The restored formatter should print `North Star` with one space. `verify` checks recorded readings and reconstructs patches without executing the project. `reproduce` runs trusted code again and compares the structured readings, including failing results. Screenshots are retained for inspection. `restore` verifies a passing project bundle and writes only the selected final files into a new directory. Review the patch before integrating it.

## Run an approved Codex task

The experimental Codex integration requires the signed CLI bundled with the macOS ChatGPT app at `/Applications/ChatGPT.app`, version `0.180.0-alpha.5.1` of that CLI and an existing ChatGPT login. Run `doctor` first and check `codex.supported`. A failed version, signature, isolation or login check blocks dispatch. The default demo stays offline.

```sh
node tools/cli.ts doctor
node tools/cli.ts plan settings daily-digest codex 1 --stop-tokens 24000
node tools/cli.ts inspect daily-digest
```

Review the scope and the spending controls first. The next commands authorize the transfer of the bundled synthetic HTML and fixed failure descriptions to Codex. They can consume account usage. No API key is used.

```sh
node tools/cli.ts approve daily-digest --send-synthetic
node tools/cli.ts execute daily-digest
node tools/cli.ts show daily-digest
```

Hecue measures the baseline, requests a scoped edit only after an observed failure, freezes the patch and verifies it in an independent Chromium process. The model never supplies the verdict. Missing observations stop the loop. For separate steps use `run` for the baseline and `repair` for a single proposal. Both `repair` and `execute` can start a model on a managed task.

| Limit | Behavior |
| --- | --- |
| Invocation limit | Set 3–5 total launches for a request-based task including planning and review, 4–8 with `--outcome-review`, or 1–3 for an existing specification or example. Every dispatched attempt counts, including a failed edit. Reapproval and restart preserve the ledger. |
| Token stop | `--stop-tokens N` checks the measured total before the next launch. A single invocation can exceed this threshold. Cached input is part of the input total. |
| Internal allocation | [`--allocation FILE.json`](docs/allocation.md) commits fixed per-role charges against a task budget before launch. A required follow-up review must also fit. |
| Currency requirement | `--hard-limit-micros N` declares a mandatory monetary cap. This host cannot enforce a per-task cash limit. Approval is refused even when N is zero. |
| Unknown usage | An unresolved launch blocks further dispatch. Reports preserve known usage separately. A missing bill stays unknown. |

For [cost per successful delivery](docs/cost.md), use `cost template ID...` and reconcile the journal with invoices and externally accepted build IDs. Unknown costs remain pending. Internal allocations are separate from provider bills.

This is a per-task limit on local CLI launches. A launch can make multiple service requests. Only the account provider determines the actual bill. Use the offline demo if you require zero account usage. A failed task cannot fall back to a fixture repair. The example approval flag cannot authorize project code.

### Reconcile a late result

Use `recover ID` for the active attempt. If a previously stopped attempt has since produced a result, use `recover ID ATTEMPT` with its recorded ID. A matching result within the original time window is archived once under `lateReceipts`. Its measurements cannot replace the current build, start another edit or charge the stopped interval again. A conflicting receipt is rejected. A managed candidate also needs independently settled matching usage. An unknown charge remains unresolved.

## Compare and reproduce

Run the [poster demo](#try-the-wrong-file-example) first. The first two commands below measure a second example. The remaining commands export and reproduce the original poster task.

```sh
node tools/cli.ts demo settings save-check
node tools/cli.ts show save-check
mkdir -p .hecue
node tools/cli.ts export print-check .hecue/poster-bundle --approve
node tools/cli.ts verify .hecue/poster-bundle
node tools/cli.ts reproduce .hecue/poster-bundle .hecue/fresh-check
```

The settings baseline acknowledges a save but keeps the old value. The candidate persists the selection after refresh and a fresh sign-in. A refused write leaves both accounts unchanged. A passing result covers only those synthetic checks.

Open `.hecue/poster-bundle/REPORT.md` to follow the change from the failed observation to the patch, recorded downloads, screenshots and traces. The bundle includes the input, a versioned JSON report, journal and file manifest. A preview identifies open checks. Missing files prevent full verification. `verify` checks the journal and rebuilds each patch in temporary storage. For these examples, `reproduce` also runs Chromium again without carrying over any reviewer judgments. Use trusted local bundles and new output directories.

## Use project memory

Task history is local. Reusing a lesson in another task is optional and off by default. To record a lesson later, add a scope when creating the source task. The following commands reuse the files, specification and edited copy from the [titles example](#run-a-project) under a new task ID.

```sh
node tools/cli.ts project titles-first ./tmp/my-tool tmp/title.json --scope titles v1 cli
node tools/cli.ts approve titles-first
node tools/cli.ts run titles-first
node tools/cli.ts repair titles-first ./tmp/edited-copy
```

Only a check that failed on the original and passed after a verified repair is eligible. The project ID must match the specification. The same checkout, project ID, version and category must all match for retrieval. Change the version when the relevant behavior changes. Save this example as `tmp/lesson.json` in the ignored directory created earlier.

```json
{
  "risk": "boundary",
  "failure": "Repeated spaces survived normalization.",
  "repair": "Collapse internal whitespace after trimming.",
  "appliesWhen": "A CLI title must occupy one line.",
  "counterexample": "Indentation in source code is significant."
}
```

Choose a future UTC expiry. Replace `LESSON_ID` below with the ID returned by `record`. A scope alone never consents to storage or reuse.

```sh
node tools/cli.ts memory record titles-first spaces tmp/lesson.json 2027-12-31T00:00:00Z --consent
node tools/cli.ts memory inspect LESSON_ID
goal="Trim titles and collapse repeated whitespace. Preserve spelling and case."
node tools/cli.ts task next ./tmp/my-tool "$goal" codex 4 --scope titles v1 cli
node tools/cli.ts memory suggest next
node tools/cli.ts task selected ./tmp/my-tool "$goal" codex 4 --scope titles v1 cli --lesson LESSON_ID
node tools/cli.ts show selected
```

To correct a lesson, edit a copy of the original JSON and run `node tools/cli.ts memory correct LESSON_ID tmp/corrected-lesson.json`. Create a new selection after any correction.

Inspect the selected files and lesson first. **`approve selected --send-task-with-memory` allows the normal Codex transfer and one additional risk category during initial planning.** The allowed categories are `boundary`, `failure`, `persistence` and `recovery`. The planner must decline the suggestion or design a fresh check in that category. Run `prepare selected` and inspect the decision before continuing. The lesson text, identifiers and past evidence stay outside the model request. A prior pass carries no credit. Corrections invalidate outstanding selections for initial planning.

```sh
node tools/cli.ts memory export LESSON_ID tmp/lesson-backup.json --approve
node tools/cli.ts memory restore tmp/lesson-backup.json
node tools/cli.ts memory revoke LESSON_ID
```

Exports are plaintext. Protect and remove your own copies. A restore requires the current grant in `HECUE_HOME/.memory/authority.sqlite`, the exact approved revision, an unexpired lesson and intact task evidence. Never roll back the authority file with an old backup. Revocation removes the lesson and its suggestions. It cannot erase external copies, recall information already sent or rewrite prior task history. Use `revoke TASK` or `cancel TASK` separately to stop a task.

## Run a local writer

For small projects with [authored checks](#run-a-project), a second writer runs offline on Apple silicon. It requires a separate installation and explicit approval. Natural-language planning still uses Codex. There is no automatic switch between hosts.

Place the following files in a new private directory outside your project. Verify the SHA-256 values before extraction. Hecue includes neither the runtime nor the model.

| Download | SHA-256 |
| --- | --- |
| [llama.cpp b13810, macOS arm64](https://github.com/ggml-org/llama.cpp/releases/download/b13810/llama-b13810-bin-macos-arm64.tar.gz) | `cd053a6d0989273f9527c96f09f9de423dabf3940d7a9f6f1572f6f0f812c192` |
| [Qwen2.5-Coder-0.5B-Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/ebb2015119c907b064c512bf053e945850b5875f/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf) | `1d9614638d18024d0fbb36575a15f1302a3adf044df10345688ec4f6e1c4ff32` |

From that directory, copy the listed libraries as ordinary files. Keep the GGUF file at the top level. Return to the Hecue checkout in the same shell before running the second block.

```sh
shasum -a 256 llama-b13810-bin-macos-arm64.tar.gz qwen2.5-coder-0.5b-instruct-q4_k_m.gguf
tar -xzf llama-b13810-bin-macos-arm64.tar.gz
mkdir -m 700 runtime
for name in llama-completion libllama-completion-impl.dylib libllama-common.1.dylib libllama.1.dylib \
  libggml.1.dylib libggml-cpu.1.dylib libggml-blas.1.dylib libggml-metal.1.dylib \
  libggml-rpc.1.dylib libggml-base.1.dylib
do
  cp -L "llama-b13810/$name" "runtime/$name"
done
export HECUE_LLAMA_HOME="$PWD"
```

```sh
node tools/cli.ts doctor
npm run test:local
node tools/cli.ts project local-titles ./tmp/my-tool tmp/title.json local 2
node tools/cli.ts inspect local-titles
node tools/cli.ts approve local-titles --use-local
node tools/cli.ts execute local-titles
```

To constrain a local repair to a single conditional return, start an authored request with `Insert a guard before line 3.` and describe the condition and desired return value. Substitute the one-based line number in the current file. Choose one writable JavaScript or TypeScript file. The host keeps every original line. In this mode the writer receives the goal and shared source files. It does not receive failure summaries. The model supplies a single `if` statement returning `true`, `false`, `null` or `undefined`. Conditions with nested parentheses are unsupported. Check both sides of the condition and verify the restored file.

`test:local` runs an isolated arithmetic repair, interrupts another generation and asks the local writer to restore a missing check in a temporary copy of Hecue's own list validator. It requires the pinned files. The writer receives the public request, expectations, results and shared files. The full prompt is limited to 3,200 UTF-8 bytes and the response to 768 generated tokens. For ordinary edits, pick small files because the response includes each entire original and replacement. Oversized prompts, mismatched originals and incomplete answers stop the task. No edits reach the original checkout. The pinned model can return the original file or produce invalid code even for a short request such as the title example. An unchanged proposal stops before a new build. Failed checks keep a candidate in preview. Inspect the failure with `show`. To try a trusted fix, start a fresh project task with the same specification, omit `local 2` and use the [offline handoff](#run-a-project). This requires a new approval and fresh observations.

The local provider fee is zero. Compute cost is unknown. The meter counts evaluated prompt tokens and sampled output excluding the stop token. Incomplete accounting blocks further dispatch. The call and token limits apply between invocations. Mandatory currency caps still block approval.

## Install a verified archive

Use a new directory containing `hecue-0.0.1.tgz`, `manifest.json` and `SHA256SUMS`. Compare `shasum -a 256 SHA256SUMS` with the digest from the trusted release record. Then run `shasum -a 256 -c SHA256SUMS` and require both files to pass. A preview is for local testing. Follow the [installation and recovery guide](docs/installation.md) to keep builds and task histories separate.

For a first installation, use the verified archive directly. This installation does not require a registry release of Hecue.

```sh
npm install --ignore-scripts --no-audit --no-fund ./hecue-0.0.1.tgz
./node_modules/.bin/playwright install chromium
./node_modules/.bin/hecue doctor
./node_modules/.bin/hecue demo poster print-check
./node_modules/.bin/hecue show print-check
```

With the pinned dependencies and matching platform binaries in the npm cache, add `--offline` to the install command. Alternatively, install from local archives for Hecue, Playwright, playwright-core, esbuild and the matching esbuild platform binary in one offline project. If the matching browser is already installed, skip the browser download. To repeat a handoff, run `./node_modules/.bin/hecue verify BUNDLE` and `./node_modules/.bin/hecue reproduce BUNDLE NEW_DIRECTORY` with the supplied bundle path and a fresh output path.

## Read a report with the SDK

Install the [verified archive](#install-a-verified-archive) in a separate Node 24 project. The reader needs no browser, Hecue task directory, model, account or network. Save this file as `read-result.mjs` in that project.

```js
import { readFileSync } from "node:fs";
import { readReport } from "hecue/sdk";

try {
  const report = readReport(JSON.parse(readFileSync(process.argv[2], "utf8")));
  console.log(report.taskId, report.phase, report.status ?? "unreported");
  for (const build of report.builds) console.log(build.buildId, build.status);
} catch (error) {
  console.error("Cannot display report.", error.message);
  process.exitCode = 1;
}
```

Run `node read-result.mjs ./report.json` with an exported report. For an intentional error, change `protocolVersion` to `2` in a disposable copy. The program must exit with code 1 and report an unsupported protocol. Keep the original bundle unchanged.

Use `readReport(input, { latestOnly: true })` for a compact display. It validates the entire history, then returns only the last build in recorded order, or an empty list. The task status stays independent of that selection.

The sole runtime export, `readReport`, accepts parsed version 1 JSON and returns a detached, deeply frozen summary. Its TypeScript types are `ReportSummary` and `BuildSummary`. A historical build can pass while the current task is pending. Older summaries may omit task status. The reader discards grants, raw evidence and release flags. It cannot change a decision or authorize a run. Use `./node_modules/.bin/hecue verify BUNDLE` to check the actual files before relying on a report.

## Control a run

```sh
node tools/cli.ts plan poster manual-check
node tools/cli.ts approve manual-check
node tools/cli.ts run manual-check
node tools/cli.ts repair manual-check
node tools/cli.ts show manual-check
```

- **Plan and approve.** Review the proposed criteria, reviewers, allowed file and budget. To revise the plan, save the `plan` object from `inspect`, increment its revision, tighten limits or change independent reviewer IDs and use `revise ID PLAN.json ACTOR REASON`. A new revision needs approval and fresh checks. The executable criteria are fixed for these examples.
- **Try a proposal.** Add `handoff` to the plan command before approval. After the baseline, put a trusted edited copy of the example's `index.html` in its own directory and pass that directory to `repair`. Only a measured failure permits a repair. The supplied file runs in Chromium.
- **Pause and resume.** Use `pause`, `resume`, `revoke` or `cancel` with the task ID. Revocation requires a new approval after resuming. Cancellation keeps the evidence readable. Use `recover` after interruption. If the effect is unknown, independently confirm the worker stopped before reconciling that exact expired attempt. Never retry an unresolved write.
- **Review.** Use `template ID U1` or `template ID V1` for a blank synthetic form and `review ID FORM.json` to append a finding. Preserve the binding. These forms exercise the decision rules. Do not enter participant data.
- **Keep records local.** The task directory defaults to `.hecue/ID`. Set `HECUE_HOME` to choose another local root. Files remain until removed. `replay` reads the journal and checks available evidence. `migrate` upgrades a copy of the journal only. Back up the whole task before changing versions.

Run `node tools/cli.ts --help` for the command list. For a locally installed development archive, use `./node_modules/.bin/hecue` in place of `node tools/cli.ts`.

[Contributing](https://github.com/minhechen/hecue/blob/main/CONTRIBUTING.md) · [Security reporting](https://github.com/minhechen/hecue/blob/main/SECURITY.md) · [MIT license](LICENSE)
