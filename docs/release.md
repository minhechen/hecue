Search Codex, Claude Code and Cursor history across your own devices.

This patch fixes startup on Node.js builds without SQLite FTS5, including Node 22.13.0 on Linux. You can search without the extension and Hecue rebuilds the index when it becomes available.

- **Try it offline.** Download `hecue-demo.html` and open it in your browser. All nine sample conversations are fictional.
- **Install the CLI.** Use Node.js 24 and run `npm install -g ./hecue-VERSION.tgz`, replacing the filename with the downloaded package. The command `hecue demo` opens an in-memory archive on loopback.
- **Bring your own history.** [Select one conversation](https://github.com/minhechen/hecue/blob/main/docs/capture.md), [enable encrypted sync](https://github.com/minhechen/hecue/blob/main/docs/sync.md) or [configure read-only MCP](https://github.com/minhechen/hecue/blob/main/docs/mcp.md).

Local data is readable by your OS account. Sync is optional and append-only. Review the [privacy boundaries](https://github.com/minhechen/hecue/blob/main/SECURITY.md) before using personal data.

[简体中文使用说明](https://github.com/minhechen/hecue/blob/main/README.zh-CN.md)
