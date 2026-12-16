# Security and data handling

Hecue v0.2.0 keeps a personal archive of private messages. Check your organization’s rules before archiving work conversations, transferring them or sharing them with other AI providers. Hecue has no telemetry or bundled cloud service. It has not had an independent security audit.

## Local access

- **Setup** binds to IPv4 loopback on a random port by default. `hecue setup` prints a private link and tries to open it. Use `--no-open` to skip the browser launch. The link contains a temporary token that grants access to the whole archive, including import, deletion and retention controls. The browser stores it in tab session storage. Keep the link and terminal output private. Press Ctrl+C to stop setup and invalidate the token.
- **Discovery** checks local file metadata in the default Codex, Claude Code and Cursor transcript directories. Setup reads a selected file for preview and checks it again on import. The preview shows a short sample. Import saves all supported messages in the selected file. Import and deletion previews are single-use and expire after five minutes.
- **Dashboard** via `hecue serve` is read-only and requires no token. Other processes on this computer can read every project in the selected archive while it runs. Keep both local interfaces off port forwards and proxies.
- **Capture** hooks can record prompts before submission succeeds. Messages may contain code, credentials and editor context. Pattern matching masks some common secret formats. Review input files and hook scope for sensitive data.
- **Storage** includes plaintext, a search index and SQLite sidecar files. Protect the entire archive directory and backups with OS permissions and disk encryption. Use separate archives for unrelated projects. Avoid shared OS accounts.
- **MCP** offers read tools. Limit access with `--project`. A client running under your OS account may also have direct filesystem access. Treat retrieved messages as untrusted text. Passing them to an AI tool may send them to its model provider.

## Sync and deletion

Sync covers every project in an archive. Anyone with `HECUE_KEY` and exchange access can read messages and forge messages or deletion markers. Device labels cannot authenticate senders. Storage providers can observe sizes and timing, withhold changes or replay old data.

The relay uses `HECUE_TOKEN` for access. Its optional `HECUE_PURGE_TOKEN` authorizes removal of encrypted objects. Restrict that extra secret to the relay and trusted cleanup clients. Any writer with the encryption key can still send deletions to peers. Keep the encryption key off the relay. See the [sync guide](docs/sync.md).

Upgrade all devices before deleting. Deletion removes matching messages from the local archive and retains hashed IDs to suppress reimports. Sync sends encrypted markers to other devices. Offline peers retain their copies until they sync. Retention is opt-in per archive and can delete conversations across all projects, even if this device has missed recent activity.

Deletion cannot guarantee secure erasure. Source transcripts, provider history, exports, backups, disk remnants and obsolete relay ciphertext may survive. Removing a source file or stopping capture leaves existing archive copies intact. To retire an archive, stop sync and hooks on every device, remove MCP configuration, clear stores and exchanged copies according to your retention policy, and rotate exposed credentials.

## Reporting a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/minhechen/hecue/security/advisories/new) if available. Otherwise open a minimal issue requesting a private contact channel. Keep exploit details, secrets, private paths, real history and identifying information out of public issues. Use synthetic reproductions only.
