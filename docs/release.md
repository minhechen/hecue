[Try the live viewer](https://minhechen.github.io/hecue/demo/?q=trigram&lang=en) · [中文演示](https://minhechen.github.io/hecue/demo/?q=%E7%AC%94%E8%AE%B0&lang=zh) · [Read the setup guide](https://github.com/minhechen/hecue#readme)

## Can another computer find the question before Codex replies?

Try it with Node.js 24 and Git.

```sh
npx --yes github:minhechen/hecue#v0.1.2 demo-sync
```

This release adds a reproducible sync demo. Two temporary archives exchange encrypted messages. The desktop retrieves a Codex prompt through MCP before the answer is recorded. A Cursor follow-up travels in the other direction. The script verifies both searches and cleans up.

The online viewer now lets you share a filtered search of **sample data**. Shared links include the search terms. Your local dashboard has no public sharing control.

For offline use, open `hecue-demo.html` in a browser or install the CLI with `npm install -g ./hecue-0.1.2.tgz`. Both demos use fictional messages. [Review the data handling notes](https://github.com/minhechen/hecue/blob/main/SECURITY.md) before importing personal transcripts.
