[Try the live viewer](https://minhechen.github.io/hecue/demo/?q=trigram&lang=en) · [中文演示](https://minhechen.github.io/hecue/demo/?q=%E7%AC%94%E8%AE%B0&lang=zh) · [Read the setup guide](https://github.com/minhechen/hecue#readme)

## Search your first local conversation

Run this with Node.js 24 and Git. Choose a file, preview it and confirm the import in your browser.

```sh
npx --yes github:minhechen/hecue#v0.2.0 setup
```

- **Local setup** detects recent Codex, Claude Code and Cursor transcripts. Keep the private setup link to yourself. Press Ctrl+C to close the server.
- **Sync status** shows message origins, pending uploads and deletions, last success and errors. Upload confirms storage. Each other computer still needs to sync.
- **Privacy & retention** lets you preview a single conversation or clean up whole inactive chats across all projects. Automatic cleanup is opt-in.
- **Whole chat search** can find one word in the question and another in the reply.

**Upgrade all clients before deleting anything.** Older clients may fail on encrypted deletion markers. Sync both sides to apply deletions. Source transcripts, backups and drive history remain. [Read about retention and optional relay cleanup](https://github.com/minhechen/hecue/blob/v0.2.0/docs/sync.md#delete-history-and-set-retention).

Open `hecue-demo.html` offline for fictional examples, or install the CLI with `npm install -g ./hecue-0.2.0.tgz` and run `hecue setup`. [Review the data handling notes](https://github.com/minhechen/hecue/blob/v0.2.0/SECURITY.md) before importing personal transcripts.
