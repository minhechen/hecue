<p align="center"><img src="web/icon.svg" alt="" width="68"></p>
<h1 align="center">AI Context Hub</h1>
<p align="center"><strong>Ask in Codex on your laptop. Find the answer in Claude Code or Cursor on your desktop.</strong></p>
<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="https://github.com/minhechen/ai-context-hub/releases/latest/download/ai-context-hub-demo.html">Download offline demo</a> ·
  <a href="#try-it">Quick start</a> ·
  <a href="docs/capture.md">Capture</a> ·
  <a href="docs/sync.md">Sync</a> ·
  <a href="docs/mcp.md">MCP</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

AI Context Hub is a local-first chat history search engine for **Codex, Claude Code and Cursor**. Search across devices, copy a whole conversation or let an AI assistant retrieve a few messages through a read-only MCP server. You choose which projects to capture and where the encrypted copies go.

**Node.js 22.13+** · **Zero npm dependencies** · **No account or model API key** · [MIT](LICENSE)

![AI Context Hub showing sample Codex, Claude Code and Cursor sessions filtered by project and device, with an offline search discussion open](docs/dashboard.png)

## Try it

Run a disposable demo with Node.js 24 and Git installed.

```sh
npx --yes github:minhechen/ai-context-hub#v0.1.0 demo
```

Open [127.0.0.1:47821](http://127.0.0.1:47821). Search for `trigram` or `笔记`, select a project, then click **Copy context**. Press **/** to search, **J/K** to switch conversations and **?** for shortcuts. The demo uses nine invented conversations in memory. It never scans your files.

Prefer to inspect the source first?

```sh
git clone https://github.com/minhechen/ai-context-hub.git
cd ai-context-hub
npm run demo
```

| From a checkout | What you get |
| --- | --- |
| `npm run demo:sync` | Two temporary device stores exchange real encrypted messages, then query the result over MCP. No network or AI accounts involved. |
| `npm run build:demo` | A self-contained browser demo in `dist/index.html`. Open it offline or share it with a friend. |
| `npm test` | Local tests covering import, search, MCP, encryption and the relay. |

## From a prompt to a second computer

Imagine asking Codex how to keep search working on a plane. You close your laptop after sync. Later, on your desktop, you ask Claude Code:

> Search my Orbit history for “offline search”. Which tokenizer did we choose, and what happens with two-character Chinese queries? Cite the original conversation.

The assistant can retrieve the original text, see which tool and device it came from, and explain the decision. Your editors keep their own chat lists. The Hub provides a separate archive they can all query.

```text
                 Laptop                                  Desktop
   Codex · Claude Code · Cursor              Codex · Claude Code · Cursor
          ↓ hooks   ↑ MCP                           ↓ hooks   ↑ MCP
           SQLite + FTS5                             SQLite + FTS5
                 ↕                                         ↕
                 └──── encrypted folder or private relay ──┘
```

### 1. Import a conversation you choose

Install from the cloned directory with `npm link`, or replace `ai-context-hub` in every example with `node src/cli.mjs`.

```sh
ai-context-hub init --device "Laptop"
ai-context-hub import codex ./rollout.jsonl --project Orbit --dry-run
ai-context-hub import codex ./rollout.jsonl --project Orbit
ai-context-hub search "offline search" --project Orbit
ai-context-hub serve
```

Replace the sample path with a reviewed file. A dry run parses it in memory and reports a count. Import adds records to a persistent local archive. The dashboard is read-only, listens on loopback and shows **all projects in that store**. Use `--home DIR` or `AI_CONTEXT_HUB_HOME` to keep separate archives.

| Client | Import | Automatic capture |
| --- | --- | --- |
| Codex | Session JSONL | UserPromptSubmit + Stop |
| Claude Code | Project JSONL | UserPromptSubmit + Stop |
| Cursor | Agent transcript JSONL or Markdown export | beforeSubmitPrompt + afterAgentResponse |

[Set up capture](docs/capture.md) for future prompts and replies, or watch a selected transcript directory with `import … --watch`. Choose one capture route per conversation to avoid duplicates. Search matches literal terms within one message, with a substring fallback for short queries.

### 2. Sync the archive

Generate **one** shared secret with `ai-context-hub keygen`. Save it in a password manager, then load it into `AI_CONTEXT_HUB_KEY` on both devices. Pick a private directory already mirrored between them.

```sh
ai-context-hub sync "$HOME/PrivateDrive/Hub" --watch
```

Run this on each computer using its own path to the shared folder. Every 10 seconds the client looks for missing messages. It sends each prompt independently of the answer. The cloud drive or relay can hold the encrypted changes while the other computer is offline.

No shared drive? [Run a private relay](docs/sync.md#2b-run-your-own-relay) behind HTTPS or an SSH tunnel. Each client encrypts messages with AES-256-GCM before they leave the device. The relay only needs a separate access token. [Read the sync guide and limits](docs/sync.md).

### 3. Give your assistant read-only search

Register `ai-context-hub mcp --project Orbit` in your client. Try `--demo` first to limit the server to synthetic data. [Copy the configuration for Codex, Claude Code or Cursor](docs/mcp.md).

| Tool | Purpose |
| --- | --- |
| `search_history` | Find original snippets by text, source, project or device |
| `recent_context` | See what changed most recently |
| `get_conversation` | Read the selected conversation in chronological pages |

For automatic context at startup, an optional [SessionStart hook](docs/capture.md#optional-start-a-session-with-recent-context) supplies the latest excerpts from one project. The default setup keeps retrieval on demand.

## What stays private

- The local database at `~/.ai-context-hub/history.sqlite` contains **readable text**. Use disk encryption. Keep it outside Git and shared folders.
- Sync sends all locally captured messages in that archive. It is append-only. Deleting an original chat does not erase the archive. Use a separate store and exchange for each trust boundary.
- A best-effort filter masks some common secrets. Review what you import. A client may send retrieved context to its model provider.
- The archive stores visible text. Attachments, running tasks, native sidebar state and model internals are outside its scope.

See [security and data handling](SECURITY.md). This first release targets personal archives. Client transcript formats vary. The project has no affiliation with OpenAI, Anthropic or Cursor.

## Help shape the next release

Want support for another tool? [Request an adapter](https://github.com/minhechen/ai-context-hub/issues/new?template=feature.yml) with a tiny **invented** example. Fork the repo to add a parser or improve the translations. [The contributor guide](CONTRIBUTING.md) shows where to start.

If this saves you from explaining a decision twice, a GitHub star helps others find it.
