<img src="plugins/hecue/skills/hecue/assets/logo-02.png" width="64" height="64" alt="">

# Hecue {{VERSION}}

**Outcome-Driven Agent Framework**

Hecue checks a proposed change against an original project and records the evidence behind each result. This archive contains the CLI, two offline examples and a read-only report SDK.

Tested on Apple silicon macOS with Node.js 24.16.0 and Chromium 149.0.7827.55. Managed Codex execution is experimental and requires the signed CLI 0.180.0-alpha.5.1 bundled with ChatGPT for macOS. The examples need no model or account.

[Install, upgrade, roll back or uninstall](../docs/installation.md) · [Limit model work](../docs/allocation.md) · [Reconcile costs](../docs/cost.md)

## Install the archive

Check the trusted digest of `SHA256SUMS` before installing. Run `shasum -a 256 -c SHA256SUMS` alongside the archive and `manifest.json`. Stop if either file fails verification. A preview manifest identifies a local test build.

Use Node.js 24 and npm in a new directory containing the verified archive. The browser demo also requires Git and the `diff` command. The commands below use a POSIX shell. Installation may download pinned dependencies.

```sh
npm install --ignore-scripts --no-audit --no-fund ./hecue-{{VERSION}}.tgz
```

For an offline installation, add `--offline` if the required packages and matching platform binaries are already cached.

## Quick start

Preview the checks for a download that saves a small preview under the correct filename. These commands run offline without a browser, account or model.

```sh
./node_modules/.bin/hecue --version
./node_modules/.bin/hecue plan poster my-task
./node_modules/.bin/hecue show my-task
./node_modules/.bin/hecue dispatch my-task
./node_modules/.bin/hecue inspect my-task > report.json
```

Expect `{{VERSION}}`, `my-task · PENDING`, four proposed checks and `"reason": "approval"`. No check has run yet. The report should have phase `planning` and an empty build list. Continue with the [browser demo](#run-the-browser-example) to see the failed download, automatic repair and remaining human checks.

The plan is stored under `.hecue/my-task` by default. Revisit it with `./node_modules/.bin/hecue show my-task`. Use the original working directory or set `HECUE_HOME` to the same task root. Choose a fresh lowercase ID for a new run. Keep task data and reports private.

## Choose Hecue in chat

Type the shortcut in lowercase and choose `hecue` in the suggestions. Use one integration for your client. Installing the archive leaves client settings alone.

Look for `hecue` with the English description “Plan changes, fix issues and verify real-world outcomes”. The skill follows your request language for replies and defaults to English when no language is clear. You can [personalize the icons](#personalize-client-icons) on this device.

| Client | Shortcut | Project skill directory |
| --- | --- | --- |
| Codex CLI or IDE extension | `$hecue` | `.agents/skills` |
| Cursor Agent (Grok Build) | `/hecue` | `.cursor/skills` |
| Claude Code | `/hecue` | `.claude/skills` |
| VS Code with GitHub Copilot Chat | `/hecue` | `.github/skills` |
| Codex or ChatGPT with a plugin picker and local project access | `@hecue` | Install the local plugin below. |
| Codex skill picker with the plugin installed | `$hecue:` | Choose an action such as `hecue:plan`. |

For a project skill, run this from the directory containing `node_modules`. Change the first line to the directory for your client. The copy stops if a skill named `hecue` already exists.

```sh
skills=.agents/skills
mkdir -p "$skills" && mkdir "$skills/hecue" &&
  cp -R ./node_modules/hecue/plugins/hecue/skills/hecue/. "$skills/hecue/"
```

Open the project in a new session. In a trusted VS Code workspace, type `/hec` in Chat and press Tab to insert `/hecue`. Chat execution requires model access even when the picker works.

After the quick start above, try “`$hecue` Show the evidence for my-task.” Use your client's shortcut. If the picker is unavailable, try “Use Hecue to show the evidence for my-task.” An agent with access to the CLI can run `./node_modules/.bin/hecue show my-task`.

If your client reads project instructions and forwards plain text, you can add this rule to your project's instructions. The client controls picker search.

> For a request beginning with the standalone token `$hecue`, `@hecue` or `/hecue`, use the Hecue skill once. Accept mixed case and keep the rest of the request intact. Suggest lowercase shortcuts and write Hecue in prose. Mentioning Hecue in an example or question grants no permission to run it.

### Use the plugin across projects

The portable skill above works on its own. For the full menu, use a compatible Codex CLI to register this local source and install the plugin. This changes your client configuration. Keep the source installed while registered.

```sh
codex plugin marketplace add ./node_modules/hecue
codex plugin add hecue@hecue-local
```

Restart the client and start a new chat. Type `@hecue` and select `hecue` for a whole request. To check a specific action, clear the draft, type `$hecue:` and choose `hecue:plan`. You can check both labels without sending a message. Some clients also show the general skill as `hecue:hecue`.

Try “`@hecue` My preferences disappear after a reload. Fix the save flow and check that failed saves keep the previous value.” The agent interprets your goal and limits. Hecue uses the approved scope, remaining budget and measured results to decide each step.

- Start with `$hecue:scan` to map a project or `$hecue:plan` to define observable outcomes.
- Use `$hecue:gaps` to find missed cases or `$hecue:challenge` to test the checks against a known defect.
- Try `$hecue:repair` for a measured failure or `$hecue:verify` to check or reproduce a result.
- Trace a verdict with `$hecue:evidence` or check readiness for local restoration with `$hecue:deliver`.

Use `./node_modules/.bin/hecue actions` for the full menu. After the quick start, `./node_modules/.bin/hecue dispatch my-task` previews the next step without running code. Expect a stop for approval. With an approved task, adding `--run` can continue the entire managed workflow and spend the remaining budget. Include `--action verify` to limit execution to the initial baseline. The `attempts` list records work done by this invocation. The `outcome` field separates passing checks, regressions, missing evidence and open reviews.

Chat prefixes belong to the client. In the terminal use `./node_modules/.bin/hecue --help`. A selection grants no permission to run a project, transmit files or spend model calls.

## Personalize client icons

The catalog, `@hecue`, the general skill and all eight actions under `$hecue:` start with the navy and mint Hecue logo (02). The catalog always keeps 02. To use the portrait for `@hecue`, select **Portrait** under **Assistant** and save. Changing **Skills** alone leaves the assistant icon unchanged.

Run `./node_modules/.bin/hecue appearance --edit` and open the local URL within five minutes. Preview the icons, save your choices and expand **Use these icons in your client**. Saving creates a personal copy under `~/.config/hecue/appearance` or `$XDG_CONFIG_HOME/hecue/appearance`. Your checkout and client registrations stay unchanged.

| After `./node_modules/.bin/hecue` | What happens |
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

This creates a separate task. The original download saves a preview. After repair, `F1` and `F2` should pass for the original image and recovery after a failed request. Expect `PENDING` overall because first-use observation (`U1`) and design review (`V1`) still need human evidence. The demo accepts synthetic records only. Keep real participant data out of it.

For an approved fresh outcome-review task with explicit permission to export, `./node_modules/.bin/hecue complete ID NEW_DIRECTORY --approve` runs through local replay. Require a delivered result and a matching receipt. Inspect any `review` warnings and follow `next` before relying on a delivery. The [automatic holdout](https://github.com/minhechen/hecue/blob/main/docs/blind-evaluation.md) and [first-use study](https://github.com/minhechen/hecue/blob/main/docs/experience-study.md) have separate scoring and consent requirements.

Run `./node_modules/.bin/hecue --help` for other workflows. Use only trusted, non-sensitive project files. Managed execution and isolated Node.js checks require supported macOS hosts. See the [source repository](https://github.com/minhechen/hecue) for development documentation.
