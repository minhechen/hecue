# Hecue {{VERSION}}

**Outcome-Driven Agent Framework**

Hecue checks a proposed change against an original project and records the evidence behind each result. This private development archive contains the CLI, two offline examples and a read-only report SDK.

## Install the archive

Use Node.js 24 and npm in a new directory containing the trusted archive. The commands below use a POSIX shell. Installation may download pinned dependencies.

```sh
npm install --ignore-scripts --no-audit --no-fund ./hecue-{{VERSION}}.tgz
```

For an offline installation, add `--offline` if the required packages and matching platform binaries are already cached.

## Quick start

Create a plan for the bundled poster download example. These commands run offline without a browser, account or model.

```sh
./node_modules/.bin/hecue --version
./node_modules/.bin/hecue plan poster my-task
./node_modules/.bin/hecue show my-task
./node_modules/.bin/hecue inspect my-task > report.json
```

Expect `my-task · PENDING`. Planning creates a task and copies the example into `.hecue/my-task` by default. The report should have phase `planning` and an empty build list. Use a fresh ID for each new task. Keep task data and reports private.

## Choose Hecue in chat

Type the shortcut in lowercase and choose `hecue` in the suggestions. Use one integration for your client. Installing the archive leaves client settings alone.

Look for **hecue** with the English description “Plan, fix, verify results”. Your client controls the icon and how much of the description appears. The skill follows your request language for replies and defaults to English when no language is clear.

| Client | Shortcut | Project skill directory |
| --- | --- | --- |
| Codex CLI or IDE extension | `$hecue` | `.agents/skills` |
| Cursor Agent (Grok Build) | `/hecue` | `.cursor/skills` |
| Claude Code | `/hecue` | `.claude/skills` |
| VS Code with GitHub Copilot Chat | `/hecue` | `.github/skills` |
| ChatGPT desktop with local project access | `@hecue` | Install the local plugin below. |

For a project skill, run this from the directory containing `node_modules`. Change the first line to the directory for your client. The copy stops if a skill named `hecue` already exists.

```sh
skills=.agents/skills
mkdir -p "$skills" && mkdir "$skills/hecue" &&
  cp -R ./node_modules/hecue/plugins/hecue/skills/hecue/. "$skills/hecue/"
```

Open the project in a new session. In a trusted VS Code workspace, type `/hec` in Chat and press Tab to insert `/hecue`. Chat execution requires model access even when the picker works.

After the quick start above, try “`$hecue` Show the evidence for my-task.” Use your client's shortcut. If the picker is unavailable, try “Use hecue to show the evidence for my-task.” An agent with access to the CLI can run `./node_modules/.bin/hecue show my-task`.

If your client reads project instructions and forwards plain text, you can add this rule to your project's instructions to accept either spelling. It cannot change the client's picker.

> For a request beginning with the standalone token `$hecue` or `@hecue`, use the Hecue skill once. Keep the rest of the request intact. Mentioning Hecue in an example or question grants no permission to run it.

For the desktop plugin, register the local source with `codex plugin marketplace add ./node_modules/hecue` using a compatible Codex CLI. Restart the desktop app, open Plugins, choose `hecue-local`, install `hecue` and start a new chat. Type `@hecue` and select the plugin. This changes your client configuration. Keep the source installed while registered.

Chat prefixes belong to the client. In the terminal use `./node_modules/.bin/hecue --help`. A selection grants no permission to run a project, transmit files or spend model calls.

## Read a report with the SDK

Save this example as `read-result.mjs` next to `report.json`.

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

Run `node read-result.mjs report.json`. The first line should be `my-task planning pending`. The SDK accepts a parsed version 1 report and returns a deeply frozen summary. Its TypeScript types are `ReportSummary` and `BuildSummary`. Older reports can omit task status. A passing build alone does not establish that the task passed or that a release is approved.

For a compact dashboard, use `readReport(input, { latestOnly: true })`. The reader validates the complete history, keeps the final recorded build if present and preserves the task status.

## Run the browser example

Install the matching Chromium build if needed. The download may require network access. The demo itself runs offline with a predefined repair.

```sh
./node_modules/.bin/playwright install chromium
./node_modules/.bin/hecue demo poster print-check
./node_modules/.bin/hecue show print-check
```

The original download saves a preview. The repaired version should save the original image and recover after a failed request. The task stays pending until first-use and design reviews have evidence.

Run `./node_modules/.bin/hecue --help` for other workflows. Use only trusted, non-sensitive project files. Managed execution and isolated Node.js checks require supported macOS hosts. See the [source repository](https://github.com/minhechen/hecue) for development documentation.
