## Pair two computers without a terminal

[Mac · Apple silicon](https://github.com/minhechen/hecue/releases/download/v0.3.0/Hecue-0.3.0-mac-arm64.zip) · [Mac · Intel](https://github.com/minhechen/hecue/releases/download/v0.3.0/Hecue-0.3.0-mac-x64.zip) · [Windows · x64](https://github.com/minhechen/hecue/releases/download/v0.3.0/Hecue-0.3.0-win-x64.zip)

1. Extract and open Hecue on both computers on the same trusted network. Preview and import a chat on the first.
2. Select **Connect a computer** on both. Show a code on one computer. Scan the QR, choose its screenshot or type the code on the other.
3. Confirm only if the same six digits appear on both screens. Search for the message on the second computer.

**Direct sync** shares all archived projects, future messages and deletions in both directions. Keep the two apps open for automatic sync. They remember the connection. If the host address changes, forget the pairing on both computers and reconnect.

**Auto-capture** is optional for Codex, Claude Code and Cursor. Each switch follows new messages from supported JSONL files across that tool's projects under one chosen label. Existing conversations and Cursor Markdown exports can be imported manually.

**Desktop preview** includes the runtime. No separate Node.js installation is required. macOS builds are ad hoc signed without Apple notarization. Windows builds are unsigned. Your OS may block launch. Check the downloaded archive against SHA256SUMS before use.

[Desktop guide](https://github.com/minhechen/hecue/blob/v0.3.0/desktop/README.md) · [Pairing and sync](https://github.com/minhechen/hecue/blob/v0.3.0/docs/sync.md) · [Privacy](https://github.com/minhechen/hecue/blob/v0.3.0/SECURITY.md) · [Try the sample viewer](https://minhechen.github.io/hecue/demo/?lang=en)

Prefer the CLI? Run `npx --yes github:minhechen/hecue#v0.3.0 setup` with Node.js 24 and Git. The offline HTML viewer contains only sample chats.
