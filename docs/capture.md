# Capture conversations

Open Hecue Desktop v0.3.3 or run `hecue setup`. Choose **Import** to review an existing transcript or **Auto-capture** to save future messages. Use the project-specific [hooks](#capture-new-messages-automatically) below if only one project should be captured. To bring recent messages into a new chat, enable [Auto-restore](restore.md) separately.

## Turn on Auto-capture

1. Open **Auto-capture**. Enter a **Project name** next to Codex, Claude Code or Cursor. The name is a label for **all projects** in that tool on this computer.
2. Turn on the switch for that tool. Each tool starts off. Hecue records the current file positions without changing the tool’s configuration or installing hooks.
3. Send a harmless test message and look for it in Hecue. The panel shows a message count and **Last checked** or **Last saved**.

While Desktop or `hecue setup` is running, Hecue checks for new JSONL conversations and additions to existing ones. It catches up after reopening if the files are still available. The rule stays local to this archive. Saved messages are readable locally and included in sync. **Avoid combining hooks and transcript capture for the same chat.** A tool can assign different IDs to the same message.

Turn the switch off to stop collection. Saved messages remain. To change the label, turn the tool off, edit **Project name** and turn it back on. Each activation starts at the current end of existing files. Use manual import for earlier messages, including anything written while the switch was off.

Auto-capture checks the default folders below, up to 5,000 entries per tool and 16 MiB per JSONL file. It skips hidden entries, linked files and known subagent records. Recent files are checked about every 1.5 seconds. New files can take 15 seconds to appear. Larger backlogs arrive over several passes. Use manual import for Cursor Markdown exports, older Codex logs containing only `response_item` records and files that were replaced or truncated.

## Find a recent conversation

Run `hecue setup` (or `npm run setup` from a checkout). The private link opens a local browser tab. To open it yourself, use `hecue setup --no-open`. Keep the terminal open and the link private. Add `--device "Laptop"` to label new imports.

Choose a file, check the project name and preview it. The preview reads the selected file and shows a short excerpt. Import saves **all supported messages in the file**. If the transcript changes while you review it, scan again and preview the new version. A preview expires after five minutes. Use **Import** to add another chat.

Missing a file? The picker checks the standard directories below and lists up to 12 recent files per tool. It skips hidden entries, links, subagents, empty files and files over 16 MiB. It limits directory depth and examines up to 5,000 entries per tool. Use the CLI for custom paths, older sessions or larger files. You can also explore sample chats without importing anything.

## Import one file

Run these examples with the path to a file you have reviewed. Use the same project label on every device.

```sh
hecue import codex ./rollout.jsonl --project Orbit
hecue import claude ./session.jsonl --project Orbit
hecue import cursor ./conversation.jsonl --project Orbit
hecue import cursor ./export.md --project Orbit
```

| Client | Files to look for | What the importer reads |
| --- | --- | --- |
| Codex | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | User and assistant events, including structured question replies. Falls back to message records for older exports. |
| Claude Code | `~/.claude/projects/<project>/<session>.jsonl` | User and assistant text blocks in the main conversation. Skips known metadata, sidechains and compaction summaries. |
| Cursor | `~/.cursor/projects/<project>/agent-transcripts/` or a Markdown chat export | JSONL role and content records or Markdown turns separated by horizontal rules and labeled `**User**` and `**Cursor**`. |

Export formats vary by client version. The parser skips unrecognized records and malformed JSONL lines. Retry after the client finishes writing a file. Some exports omit timestamps or session IDs. Keep input files distinct and retain their names when reimporting. Reformatting a file can change line-based message IDs.

For an active file, add `--watch` to the import command. In watch mode, Codex capture waits for visible message events to avoid recording a prompt twice while the client is still writing. If an older Codex export contains only `response_item` records, import it once after the session ends. Codex sessions marked as subagents are skipped in both modes.

## Capture new messages automatically

These optional hooks run inside a trusted project. Turn off **Auto-capture** for that tool before adding hooks to avoid duplicate messages.

Install the CLI on the machine running your AI client. Check that `hecue` is on **the client's PATH**. For a source checkout you can replace the command name below with the absolute paths to Node and the entry point, for example `/opt/homebrew/bin/node /path/to/hecue/src/cli.mjs`.

1. Pick one client below. Merge its entries into the existing JSON in your project. Keep other hooks in place.
2. Replace `Orbit` with a project label of your choice. Quote labels containing spaces as shell arguments inside the JSON string.
3. Keep these settings local. Check Git status before committing any project changes. Restart the client, then review and trust the hooks if prompted.
4. Send a harmless prompt such as “What is the capital of Portugal?” and search your local archive for “Portugal”. Check the reply appears after the turn ends.

**Privacy** — Prompt hooks fire before the AI service accepts the request. They can record canceled or blocked prompts, pasted code and editor context. Use file import instead if you need to review each message before capture. The adapters only select text fields, but exports can include sensitive details in ordinary text. Review what you store before enabling sync or giving an AI client access through MCP.

### Codex

Merge into `.codex/hooks.json` in a trusted project. Use `/hooks` to review the commands in the CLI. See [Codex hooks](https://learn.chatgpt.com/docs/hooks).

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "hecue hook codex --project Orbit" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "hecue hook codex --project Orbit" }] }
    ]
  }
}
```

### Claude Code

Merge into `.claude/settings.local.json` for this project. See [Claude Code hooks](https://code.claude.com/docs/en/hooks).

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "hecue hook claude --project Orbit" }] }
    ],
    "Stop": [
      { "hooks": [{ "type": "command", "command": "hecue hook claude --project Orbit" }] }
    ]
  }
}
```

### Cursor

Merge into `.cursor/hooks.json`. See [Cursor hooks](https://cursor.com/docs/hooks).

```json
{
  "version": 1,
  "hooks": {
    "beforeSubmitPrompt": [{ "command": "hecue hook cursor --project Orbit" }],
    "afterAgentResponse": [{ "command": "hecue hook cursor --project Orbit" }]
  }
}
```

## Coverage and removal

Each hook reads one JSON object from standard input. Prompt and reply events arrive separately. An interrupted request can leave a prompt without a reply. A missing session ID, an empty answer or an unsupported event adds no message. No tool calls, thinking blocks or image attachments are requested by these configurations.

Remove only the `hecue` commands from the selected file and restart the client to stop future capture. Removing a hook leaves existing local and synced records intact.

## Follow a folder

```sh
hecue import claude ./reviewed-project --project Orbit --dry-run
hecue import claude ./reviewed-project --project Orbit --watch
```

The initial scan imports the whole selected tree. Every 10 seconds, watch mode reparses changed files. It skips symlinks, hidden entries, `subagents` and `node_modules`. Use `--interval 30` to change the period. Only choose a directory dedicated to one trusted project. Every JSONL file under it receives that label, as does every Markdown file in Cursor mode. Imports do not track source deletions.

Watch mode retries files it could not read or save. It reports the affected path on stderr and continues importing other files in the directory. File imports are transactional, so a failed file can be retried after repair. Malformed JSONL lines are still skipped.

### Keep unrelated exports separate

For exports without a native session ID, Hecue uses the filename relative to the import root. Two different conversations named `chat.md` in the same project can otherwise merge on sync. Give each collection a different namespace from the first import.

```sh
hecue import cursor ./laptop/chat.md --project Orbit --namespace laptop
hecue import cursor ./desktop/chat.md --project Orbit --namespace desktop
```

Keep the same namespace and input root when reimporting a collection, including a copy on another computer. Changing either can create a second copy. Existing imports keep their original IDs and native session IDs always take precedence. Namespaces only distinguish fallback IDs. They do not control access or sync. For exports without timestamps Hecue uses import time and the original message order.

## Optional start a session with recent context

Use [Auto-restore](restore.md) to give a new Codex, Claude Code or Cursor chat the latest eligible conversation from a chosen project. Desktop lets you preview the excerpts, choose a workspace and optionally limit restoration to received messages. The client may send these excerpts to its model provider. For retrieval on demand, use [MCP](mcp.md).

Existing `hecue recall --project Orbit` hooks keep their original output, with titles and excerpts from up to four recent conversations. Remove the old `recall` entry before enabling Auto-restore in the same workspace to avoid sending both sets of excerpts. Leave your prompt and response capture hooks in place.
