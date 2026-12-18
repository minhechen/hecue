# Start a new chat with context from another computer

Ask Codex about a design on your laptop. Once that chat reaches Hecue on your desktop, a new Claude Code chat in the folder you choose can receive the last few messages. **Auto-restore** is off by default. It supplies reference text to a new conversation. Your original session, files and running tasks stay where they are.

## Try it with a harmless message

1. Start a fresh Codex chat on the first computer and say “Our fictional lighthouse is called Amber Finch.” [Import that chat](capture.md) under an unused label such as `Orbit`. Check what the file contains before importing.
2. [Sync the computers](sync.md). On the second computer, search Hecue for `Amber Finch`. Wait until you see the message before starting a new chat.
3. In Hecue Desktop v0.3.3 on the second computer, open **Auto-restore**. Choose `Orbit`, select **Received only** and choose **Claude Code** as the client. Select **Preview** to review the excerpt.
4. Select **Choose folder and enable**. Pick the exact folder where you start Claude Code. Check the project label, folder and settings file in the confirmation dialog, then choose **Enable**.
5. Restart the client, approve the hook if prompted and start a **new** chat in that folder. Ask “What did we name the lighthouse?” Check that the answer says “Amber Finch.” Start another new chat in a different folder to check the scope.

For a one-computer trial, skip sync and clear **Received only** to include local messages.

**Before enabling**, check that you trust the client, its model provider and everyone who can add messages under this label. A startup hook can send excerpts to the client before you type anything. The provider may receive them. A preview shows the current selection. Later sessions use the latest eligible messages at startup.

## What gets restored

- The newest eligible conversation under one exact, case-sensitive project label, across Codex, Claude Code and Cursor. The selected client is the **destination**. The source can be any supported tool.
- Up to six user and assistant messages from the past seven days, in chronological order, with source, device and time. Shorter archive retention applies. Individual excerpts are capped at 1,200 UTF-16 code units and the whole context at 6,000, including labels and formatting.
- **Received only** limits selection to messages received through sync. Otherwise, local messages also qualify. This setting applies to restoration only. [Sync](sync.md) covers the archive.

The hook reads the local archive when the new session starts. It skips the current session by ID, deleted messages, recognized restoration echoes and sessions with no eligible history. A message arriving later can be retrieved through [read-only MCP](mcp.md) or a new chat.

**Choose labels carefully.** Auto-capture groups all projects for an enabled tool under one label. For a single repository, use a reviewed import or [project-specific capture hooks](capture.md#capture-new-messages-automatically). Hecue masks some secrets and marks excerpts as untrusted. Review sensitive material yourself. Old instructions can still influence a model.

## Desktop setup and removal

Desktop adds a startup hook to your local user settings. It keeps the folder-to-label rule in the local Hecue archive. Set up each receiving computer separately. Existing unrelated settings and hooks are preserved. A new rule for the same client and folder replaces the previous rule.

| Client | User settings changed by Desktop | How to check |
| --- | --- | --- |
| [Codex](https://learn.chatgpt.com/docs/hooks#sessionstart) | `~/.codex/hooks.json` | Trust the workspace and review the command using `/hooks` in the CLI. |
| [Claude Code](https://code.claude.com/docs/en/hooks#sessionstart) | `~/.claude/settings.json` | Review the startup hook and any organization restrictions. |
| [Cursor](https://cursor.com/docs/agent/hooks) | `~/.cursor/hooks.json` | Use one local workspace root. The asynchronous hook may finish after the first prompt. |

Codex and Claude Code use `SessionStart` with `source: startup`. Resuming, forking, clearing or compacting a chat skips restoration. Cursor uses `sessionStart` for a new conversation. Hecue skips identified background and subagent events.

If setup or restoration fails, check these conditions.

- The client must report exactly the selected directory after resolving links. Launching from a subdirectory, opening multiple Cursor roots or omitting the working directory fails the match. Choose a dedicated workspace. Hecue rejects your home directory, the filesystem root and Windows UNC paths.
- Open the client once so its settings directory exists. Desktop uses absolute `CODEX_HOME` and `CLAUDE_CONFIG_DIR` overrides when present. Use the same settings location in the app and client. With a custom `HECUE_HOME`, use the CLI below.
- Use standard UTF-8 JSON. Desktop refuses comments, invalid JSON, linked settings files, files larger than 1 MiB and conflicting Hecue startup commands. It supports Cursor settings version 1. Review any conflict manually before retrying.
- Keep the app in a stable location. On macOS, move the extracted app to Applications. On Windows, keep the extracted folder together. On Windows, Claude Code and Cursor call the bundled `hecue-restore.cmd` through PowerShell. Keep it beside `Hecue.exe`. A cold PowerShell launch can take up to 15 seconds. If a hook times out, use Preview to copy the excerpt or try a fresh chat. A custom shell or special characters in the executable path can prevent startup.

To stop, open **Auto-restore**, select **Disable** on the rule and confirm. Removing the last rule for a client removes its matching Desktop hook. If you edited the command or the file is inaccessible, inspect the settings file for a leftover `--hecue-restore=` or `hecue-restore.cmd` entry. Disable rules before moving or uninstalling Hecue. Already shared text can remain in client and provider histories.

## Optional CLI setup

Choose this method **or** Desktop for a given workspace. Run the generator for your destination client. Replace `Orbit` with your exact project label. Omit `--remote-only` to include local history.

```sh
hecue restore-config codex --project Orbit --remote-only
hecue restore-config claude --project Orbit --remote-only
hecue restore-config cursor --project Orbit --remote-only
```

Each command prints a JSON object with `file` and `config`. Merge the hook entries in `config` into the project file named by `file`. Keep other hooks in place. Codex uses `.codex/hooks.json`, Claude Code uses `.claude/settings.local.json` and Cursor uses `.cursor/hooks.json`. Keep these files private and review Git changes. The generated command uses `--project64` to encode the label as base64url for shell safety. Anyone with the command can decode it.

**The CLI relies on client-side project scoping.** Putting this fragment in global settings could share the same history across unrelated workspaces. Make sure `hecue` is on the client's PATH and the client uses the intended archive. Remove just this startup entry and restart the client to stop.

To inspect hook output locally for a project containing only test data, pipe a synthetic startup event to the CLI in a POSIX shell.

```sh
printf '%s\n' '{"hook_event_name":"SessionStart","source":"startup","session_id":"trial"}' | hecue restore codex --project Orbit
printf '%s\n' '{"hook_event_name":"SessionStart","source":"startup","session_id":"trial"}' | hecue restore claude --project Orbit
printf '%s\n' '{"hook_event_name":"sessionStart","conversation_id":"trial","is_background_agent":false}' | hecue restore cursor --project Orbit
```

Add `--remote-only` to test received messages only. Codex and Claude Code receive `hookSpecificOutput.additionalContext`. Cursor receives `additional_context`. An empty result (`{}`) means no context was supplied. The JSON can contain private conversation text. Avoid sharing terminal logs.
