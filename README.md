# Hecue

**Outcome-Driven Agent Framework**

Give Hecue a plain-language request and a trusted local project. It maps the relevant files, designs acceptance checks and looks for missed cases. After measuring the original behavior, it can ask an agent for a scoped edit. Hecue runs the same checks on a fresh copy and records the evidence behind each verdict. Your original project stays untouched.

**[0.0.1](VERSION) is in development.** Run from source. No package has been released. Hecue supports self-contained static websites, Node.js programs, exported functions and local HTTP services with optional SQLite checks. A pass covers the declared checks. Usability, design quality and release readiness require separate evidence.

[Try the browser demo](#try-the-wrong-file-example) · [Start with a request](#start-with-a-request) · [Bring your own checks](#run-a-project) · [Supported execution](#supported-execution) · [Manage Codex usage](#run-an-approved-codex-task) · [Project memory](#use-project-memory) · [Local writer](#run-a-local-writer) · [Report SDK](#read-a-report-with-the-sdk)

## Try the wrong-file example

The download succeeds and the filename looks right, but the visitor receives a 320 × 480 preview. This demo applies a predefined repair and checks that the saved file matches the 1600 × 2400 original, including after a failed request.

Use Node.js 24, npm, Git and `diff`. Installation may require network access. The demo runs offline in Chromium with no model, account or API key. Skip the first two commands if you are already in the checkout.

```sh
git clone https://github.com/minhechen/hecue.git
cd hecue
npm ci --ignore-scripts
npx playwright install chromium
node tools/cli.ts doctor
node tools/cli.ts demo poster print-check
node tools/cli.ts show print-check
```

Check that `node24` and `chromium.installed` are both true in the `doctor` report. Unavailable model hosts are fine for this demo. The recorded setup uses macOS on Apple silicon, Node.js 24.16.0, Playwright 1.61.1 and Chromium 149.0.7827.55. For six synthetic cases without a browser, run `npm run rehearse` after `npm ci`.

| Check | Baseline | Candidate |
| --- | --- | --- |
| Save exactly one original on desktop and a narrow screen | Failed | Passed |
| Detect the failed request and save one original on retry | Failed | Passed |
| First-time visitors save the original unaided | Pending | Pending |
| The action and recovery states are visually clear | Pending | Pending |

**Expect `PENDING` after the repair.** The automated checks (`F1` and `F2`) verify the saved bytes and retry behavior. First-use observation (`U1`) and design review (`V1`) still need human evidence. Run `node tools/cli.ts inspect print-check` for the JSON record with evidence paths and build IDs. Each new run needs a fresh task ID.

### Choose a workflow

| Goal | Requirements |
| --- | --- |
| [Plan checks from a request](#start-with-a-request) | The supported macOS Codex host, ChatGPT login and explicit transfer approval. |
| [Supply checks and an edited copy](#run-a-project) | No model or account. Website checks use Chromium. Node.js, exported function and service checks require macOS process isolation. |
| [Generate edits offline](#run-a-local-writer) | Your own checks and the pinned local runtime and model on Apple silicon. |

Use only trusted, non-sensitive inputs. Hecue executes selected code during verification and stores copies, checks and evidence locally. See [supported execution](#supported-execution) before choosing a project.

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

Expect `spaces` to fail and `control` to pass. Prepare the proposed change separately and ask Hecue to check it.

```sh
mkdir tmp/edited-copy &&
  cp -R tmp/my-tool/. tmp/edited-copy/ &&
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
| `clickButton` | An existing container selector and the exact accessible `name` of one descendant button. Narrow the scope to one row for repeated labels. |
| `fill`, `waitForText` | A selector and a `value`. The wait requires stable, visible, nonempty text. |
| `press` | The selector to focus and a `key` of `Enter`, `Escape`, `Space` or `Tab`. |
| `reload` | No other fields. The case retains its browser storage. |

Assert exact visible `text` or a form control's `value`. The properties `checked` (checkbox or radio), `focused`, `fits` and `touchTargets` take the strings `"true"` and `"false"`. A missing target fails either expectation. Use `fits` to check horizontal overflow of the element and page. Single-line inputs may scroll their own text. For a specific large-button requirement, `touchTargets` examines 1–128 rendered buttons in a scope, checking at least 44 × 44 CSS pixels, 8 pixels of separation on either axis, horizontal fit, clipping and sampled pointer hits in the viewport. These measurements are heuristics. Check real devices, keyboard behavior and the screenshots separately.

Use `show ID` to locate a failed step, an unstable reading or browser errors. The linked JSON and adjacent screenshot stay in the task directory. Treat them as project data.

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

For a library, use `"kind": "module"` and specify `exportName`, `arguments` and `result` alongside `id`, `entry` and `expectation`. Encode the argument array and expected JSON result as strings. For example, `"arguments": "[2,3]"` and `"result": "5"` call a function with two numbers.

### Supported execution

For TypeScript, a top-level `build` object can declare a single bundle. For example, use `{"entry":"src/server.ts","output":"compiled/server.mjs","platform":"node","format":"esm"}` and point service checks at `compiled/server.mjs`. For browser builds, use `"platform":"browser"` and point the check at the page that loads the output. Request-based planning infers Node TypeScript entries and recognizes simple browser esbuild scripts with an explicit `--outfile`. Build failures leave runtime checks pending. Reproduction rebuilds the selected source in a fresh directory.

| Scope | What runs |
| --- | --- |
| Node.js 24 on macOS | A fresh, restricted process per case. Exact UTF-8 stdout, stderr and exit code, including trailing newlines. Five seconds per case and 128 KiB combined output. Local imports only. |
| Exported function | A fresh restricted Node process calls the named or default export with JSON arguments and compares its JSON result. |
| Local HTTP service | Private Unix socket on macOS. Up to 12 requests per case. Response status and body, optional restarts and independent SQLite table and column checks. No live database. |
| Build | Pinned esbuild 0.27.4, selected local sources and Node built-ins for a Node target. Bundling does not type-check the project. |
| Static website | Pinned Chromium, fresh offline storage per case and selected files served in memory. [Drive keyboard and pointer interactions](#check-a-website), then check text, form state or layout. Matching requires consecutive samples, no browser errors and no blocked requests. Inspect the screenshot for visual quality. |
| Project files | Up to 128 nonempty UTF-8 files, 512 KiB each and 4 MiB total. Use relative paths without links, hidden segments or installed dependency trees. The serialized project input to the writer is capped at 480 KiB. |
| Acceptance | One to 32 required checks. Include a regression control and an independent case the implementation does not get to see. Use deterministic inputs and outputs. |

Hecue does not run package scripts, install project dependencies, contact live backends or edit the source checkout. Prepare self-contained inputs first. Computed imports, external runtime packages, arbitrary build pipelines and services requiring a TCP port are outside this workflow. Author the checks independently and ensure they exercise the behavior you care about. An incomplete specification can still pass.

### Retrieve the measured result

Use `titles-local` after the offline repair, or substitute another passing task ID. The bundle includes **all selected files and acceptance cases**, even those withheld from the model. Choose fresh, private destinations.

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
| Invocation limit | Set 3–5 total launches for a request-based task including planning and review, or 1–3 for an existing specification or example. Every dispatched attempt counts, including a failed edit. Reapproval and restart preserve the ledger. |
| Token stop | `--stop-tokens N` checks the measured total before the next launch. A single invocation can exceed this threshold. Cached input is part of the input total. |
| Currency requirement | `--hard-limit-micros N` declares a mandatory monetary cap. This host cannot enforce a per-task cash limit. Approval is refused even when N is zero. |
| Unknown usage | An unresolved launch blocks further dispatch. Reports preserve known usage separately. A missing bill stays unknown. |

This is a per-task limit on local CLI launches. A launch can make multiple service requests. Only the account provider determines the actual bill. Use the offline demo if you require zero account usage. A failed task cannot fall back to a fixture repair. The example approval flag cannot authorize project code.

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

`test:local` runs an isolated arithmetic repair and interrupts a second generation. It requires the pinned files. The writer receives the public request, expectations, results and shared files. The full prompt is limited to 3,200 UTF-8 bytes and the response to 768 generated tokens. Pick small files because the response includes each entire original and replacement. Oversized prompts, mismatched originals and incomplete answers stop the task. No edits reach the original checkout. The pinned model can return the original file or produce invalid code even for a short request such as the title example. An unchanged proposal stops before a new build. Failed checks keep a candidate in preview. Inspect the failure with `show`. To try a trusted fix, start a fresh project task with the same specification, omit `local 2` and use the [offline handoff](#run-a-project). This requires a new approval and fresh observations.

The local provider fee is zero. Compute cost is unknown. The meter counts evaluated prompt tokens and sampled output excluding the stop token. Incomplete accounting blocks further dispatch. The call and token limits apply between invocations. Mandatory currency caps still block approval.

## Use a private development archive

If you received a trusted local archive, start in an empty directory containing the archive. You can skip the source checkout and its installation steps.

```sh
npm install --ignore-scripts --no-audit --no-fund ./hecue-0.0.1.tgz
./node_modules/.bin/playwright install chromium
./node_modules/.bin/hecue doctor
./node_modules/.bin/hecue demo poster print-check
./node_modules/.bin/hecue show print-check
```

With the pinned dependencies and matching platform binaries in the npm cache, add `--offline` to the install command. Alternatively, install from local archives for Hecue, Playwright, playwright-core, esbuild and the matching esbuild platform binary in one offline project. If the matching browser is already installed, skip the browser download. To repeat a handoff, run `./node_modules/.bin/hecue verify BUNDLE` and `./node_modules/.bin/hecue reproduce BUNDLE NEW_DIRECTORY` with the supplied bundle path and a fresh output path.

## Read a report with the SDK

Install the [private archive](#use-a-private-development-archive) in a separate Node 24 project. The reader needs no browser, Hecue task directory, model, account or network. Save this file as `read-result.mjs` in that project.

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

The sole runtime export, `readReport`, accepts parsed version 1 JSON and returns a detached, deeply frozen summary. Its TypeScript types are `ReportSummary` and `BuildSummary`. A historical build can pass while the current task is pending. Older summaries may omit task status. The reader discards grants, raw evidence and release flags. It cannot change a decision or authorize a run. Use `hecue verify BUNDLE` to check the actual files before relying on a report.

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

Run `node tools/cli.ts --help` for the command list. For a locally installed development archive, use `hecue` in place of `node tools/cli.ts`.

[Contributing](https://github.com/minhechen/hecue/blob/main/CONTRIBUTING.md) · [Security reporting](https://github.com/minhechen/hecue/blob/main/SECURITY.md) · [MIT license](LICENSE)
