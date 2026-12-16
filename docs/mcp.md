# Search history from your AI tools

Hecue exposes three read-only [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) over standard input and output. Your editor starts a local subprocess. There is no MCP network listener, API key requirement or need to start the web UI.

**Retrieval is opt-in.** The client can query stored messages when needed. Registering this server does not record messages, start a sync loop, import files or copy every conversation into the next prompt. See [capture](capture.md) and [sync](sync.md) for those separate steps.

## Try the sample workspace

Use the full path to the installed executable if your editor cannot find it. In a checkout, replace the executable with an absolute path to Node.js and put the absolute path to `src/cli.mjs` first in the arguments.

### Codex

Add a block to `~/.codex/config.toml` following the [Codex MCP guide](https://learn.chatgpt.com/docs/extend/mcp).

```toml
[mcp_servers.hecue]
command = "hecue"
args = ["mcp", "--demo", "--project", "Orbit"]
```

### Claude Code

Register the server for the current project with the [Claude Code CLI](https://code.claude.com/docs/en/mcp).

```sh
claude mcp add --transport stdio --scope local hecue -- hecue mcp --demo --project Orbit
```

### Cursor

Merge this server entry into `.cursor/mcp.json` in a trusted project or your user-level `~/.cursor/mcp.json`. See the [Cursor MCP guide](https://cursor.com/docs/context/mcp).

```json
{
  "mcpServers": {
    "hecue": {
      "command": "hecue",
      "args": ["mcp", "--demo", "--project", "Orbit"]
    }
  }
}
```

Reload the MCP client and ask it to use the new tools.

> Use Hecue to search Orbit for “offline”. Read the matching conversation, summarize the design and cite the original tool and device.

## Switch to your own history

Remove `--demo` from the server command and replace `Orbit` with the exact, case-sensitive project label in your local history. Restart the server. Use the same OS account and store as your other Hecue commands. You can register a separate process for each project.

- `--project Orbit` restricts all three tools, including direct conversation ID lookups. **Omitting this flag makes all projects in the store available to the client.**
- Scope is enforced by the server process. Keep labels unique and configure only trusted clients. A client with filesystem or shell access could read the database separately.
- Results may contain private text and instructions from old chats. Check your AI provider’s data handling policy before sharing excerpts. Keep tool approvals on and treat results as untrusted data. The server never executes the text it returns.

## Tool arguments

| Tool | Example JSON | Result |
| --- | --- | --- |
| `search_history` | `{"query":"offline","source":"codex","project":"Orbit"}` | Conversations with all query terms in one message, latest hit first |
| `search_history` | `{"query":"offline 笔记","match":"thread","project":"Orbit"}` | Terms may be in different messages in the same conversation |
| `recent_context` | `{"project":"Orbit","limit":3}` | Recent conversations, source labels, IDs and excerpts |
| `get_conversation` | `{"id":"<64-character session ID>","offset":0,"limit":5}` | Chronological messages with role, device and time |

All tools take an optional `limit` of 1–10 (default 5) and zero-based `offset`. Pass the returned `nextOffset` to continue until it is null. The first two tools support optional `device`, `project` and `source` filters. Valid sources are `codex`, `claude` and `cursor`.

With `match: "message"` (the default), one message must contain all terms. In `"thread"` mode all contributing messages must still meet your filters. A device filter restricts which messages can match. It does not hide the rest of a conversation from `get_conversation`.

To quote the latest matching turn, call `get_conversation` with the result’s `id`, `offset` set to `matchOffset`, `textOffset` set to `matchTextOffset` and `limit` set to 1. This jumps to the start of the excerpt even in a long code block. Check that the returned message ID equals `matchId`. If another device has since synced earlier messages, rerun the search to refresh the offset. For surrounding context, omit `textOffset` and start a few messages earlier. The result’s `device` and excerpt describe the hit, while `count` and `updatedAt` describe the full conversation.

Message excerpts in `get_conversation` are capped at 3,000 UTF-16 code units each. If a message has a non-null `nextTextOffset`, call the same tool with that message’s `offset`, `limit: 1` and the returned value as `textOffset`. Each result is JSON encoded inside MCP text content. Tool output carries a reminder that past messages are untrusted.

The server negotiates MCP versions 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. It reads one JSON-RPC message per line and exits when the client closes stdin.
