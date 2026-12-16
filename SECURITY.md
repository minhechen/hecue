# Security and data handling

AI Context Hub is a personal archive. Treat it like a copy of your private messages. Before importing work conversations, check whether your organization allows local archiving, transfer to another device and use by other AI providers.

## Boundaries

- **Collection** is explicit. Review input files and hook scope. Prompt hooks can run before submission succeeds. They can include code, credentials and editor context. Pattern matching masks a few common secret formats. It cannot guarantee removal of secrets or personal information.
- **Local storage** includes plaintext, a full-text index and SQLite sidecar files. Keep the entire home directory private. Use OS permissions, disk encryption and separate stores for separate projects when needed. Protect any backups. Avoid shared OS accounts.
- **Dashboard** listens on IPv4 loopback and serves all local projects in the selected archive. Other processes on your computer can read it while it is running. Do not expose this port through forwarding or a proxy. The dashboard treats transcript HTML and links as text.
- **MCP** only offers read tools. Bind the server to one project with `--project`. A client running under your OS account might also have direct filesystem access. Treat retrieved text as untrusted data, especially before granting an AI tool permission to act. Content passed into a model may leave your device.
- **Replication** uses one shared encryption key for the whole exchange. Anyone who holds it and has access to the exchange can read history and forge messages. Device labels do not authenticate senders. A storage provider can measure sizes and timing, withhold data or roll back an archive. Use separate credentials and keys for unrelated devices or archives. Read the [sync guide](docs/sync.md) before enabling sync.
- **Retention** is append-only. Stopping capture or deleting the original transcript does not delete copies. To retire an archive, stop the processes on every device, remove its hooks and MCP configuration, then clear the dedicated local stores, encrypted exchange, synced copies and backups according to your retention policy. Rotate any exposed credentials independently.

There is no telemetry or bundled cloud service. The first release has not had an independent security audit.

## Reporting a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/minhechen/ai-context-hub/security/advisories/new) if available. Otherwise open a minimal issue requesting a private contact channel. Keep exploit details, secrets, private paths, real history and identifying information out of public issues. Use synthetic reproductions only.
