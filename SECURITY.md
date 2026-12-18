# Security and data handling

Hecue v0.3.2 keeps a personal archive of private messages. Check your organization’s rules before archiving work conversations, transferring them or sharing them with other AI providers. Hecue has no telemetry. Choosing Internet pairing or a synced folder involves an external service. It has not had an independent security audit.

## Desktop and direct pairing

- Extract the official ZIP and compare its SHA-256 digest with the release checksums. Look for the signing status of each platform in the release notes. An ad hoc Mac signature does not verify the publisher. Windows builds may be unsigned. See [release verification](desktop/README.md#signing-a-release).
- **Auto-capture** is off by default. Each enabled tool covers all projects in supported default folders under one chosen label. Hecue records a starting position, reads changed files locally and checks for missed messages when reopened. This can include code and secrets. Turning it off keeps prior messages.
- **Direct pairing** opens a dedicated TLS 1.3 listener on a private IPv4 address on the computer showing the code. The dashboard stays on loopback. QR codes carry a temporary locator for that listener. Screenshots and camera frames are decoded locally. Only use this on trusted networks with two computers you control.
- Both peers use self-signed certificates. On first use they exchange commitments to random values before revealing them, then display a six-digit comparison derived from both values and the TLS channel. Check every digit yourself on both computers before accepting. A mismatch or unsolicited prompt is a reason to cancel. Only after both approvals do device labels and history cross the link. Each side remembers the other certificate for automatic reconnection.
- The database stores the pairing private key, peer certificate fingerprint and connection details locally. Keep database copies private. Anyone with a trusted peer's archive can impersonate that device. **Disconnect and forget** on both computers to revoke the link. Pairing grants read and deletion rights to all archived projects, including messages from other sync methods. Each computer retains its own copies.
- **Internet pairing** is opt-in. We recommend [your own bridge](bridge/README.md#host-a-bridge) so you control its configuration and quota. The optional **Free Hecue bridge** shares its quota across users. Hecue only contacts the bridge you choose and never switches automatically. A QR code cannot specify a server.
- Both computers open outbound WebSockets to the bridge. An independent TLS 1.3 connection inside them uses the same verification and certificate pins as LAN pairing. The initial room is derived from the random invitation. After verification, a separate TLS exporter generates a private room for future reconnections. The bridge can link repeated visits and see IP addresses, timing, room identifiers, roles and ciphertext sizes. It can interrupt traffic or try to impersonate a peer. Never skip the six-digit comparison. The [reference bridge](bridge/README.md) has no application logs or archive storage. A provider or operator can retain metadata or encrypted traffic.
- **Start Hecue at login** is off by default. When enabled, sync, retention and any selected capture rules can run after login and after the window closes. Quit from the menu bar or tray to stop. Turning startup off does not revoke paired devices.
- **Desktop folder sync** stores the folder path and archive key encrypted using Electron safeStorage. An explicit copy operation places a private setup key on the clipboard. It unlocks the archive key in an AES-256-GCM invitation on the drive. Hecue checks a 24-hour expiry and removes the invitation after use, but neither expiry nor file removal revokes a copied secret and envelope. Protect clipboard history and use a new folder and key if exposed. The app checks a keyed marker before each exchange. See [folder setup](docs/sync.md#use-a-synced-folder-on-desktop).

## Local access

- **Setup** binds to IPv4 loopback on a random port by default. `hecue setup` prints a private link and tries to open it. Use `--no-open` to skip the browser launch. The link contains a temporary token that grants access to the whole archive, including import, deletion and retention controls. The browser stores it in tab session storage. Keep the link and terminal output private. Press Ctrl+C to stop setup and invalidate the token.
- **Discovery** checks local file metadata in the default Codex, Claude Code and Cursor transcript directories. Setup reads a selected file for preview and checks it again on import. The preview shows a short sample. Import saves all supported messages in the selected file. Import and deletion previews are single-use and expire after five minutes.
- **Dashboard** via `hecue serve` is read-only and requires no token. Other processes on this computer can read every project in the selected archive while it runs. Keep both local interfaces off port forwards and proxies.
- **Capture** hooks can record prompts before submission succeeds. Messages may contain code, credentials and editor context. Pattern matching masks some common secret formats. Review input files and hook scope for sensitive data.
- **Storage** includes plaintext, a search index and SQLite sidecar files. Protect the entire archive directory and backups with OS permissions and disk encryption. Use separate archives for unrelated projects. Avoid shared OS accounts.
- **MCP** offers read tools. Limit access with `--project`. A client running under your OS account may also have direct filesystem access. Treat retrieved messages as untrusted text. Passing them to an AI tool may send them to its model provider.

## Automatic context restoration

- [Auto-restore](docs/restore.md) is off by default. After confirmation, Desktop adds a user-level startup hook pointing to the local Hecue executable. It stores each client, workspace path, project label and message filter locally. Keep the executable and settings files under your control. Disable rules before moving or uninstalling the app.
- Desktop checks the exact resolved folder reported by the client and skips multi-root workspaces. A same-account process can submit a forged event or read the database directly. CLI fragments rely on the client's project settings scope. Keep them private. Base64url project labels are reversible.
- A matching new session can receive recent excerpts before you type a prompt. The AI client may store them or send them to its provider. A preview covers the current selection only. **Received only** filters by how the message reached this archive. It does not authenticate senders. Labels shared across projects can mix unrelated material.
- Treat synced history as untrusted. Even with secret masking, length limits and explicit context boundaries, sensitive text and malicious instructions can influence a model. Enable restoration only for trusted workspaces and archives. Keep tool approvals on. Disable rules to stop future disclosure. Removing a rule or deleting local history cannot retract excerpts already passed to another tool.

## Sync and deletion

Sync covers every project in an archive. Anyone with `HECUE_KEY` and exchange access can read messages and forge messages or deletion markers. Device labels cannot authenticate senders. Storage providers can observe sizes and timing, withhold changes or replay old data.

The relay uses `HECUE_TOKEN` for access. Its optional `HECUE_PURGE_TOKEN` authorizes removal of encrypted objects. Restrict that extra secret to the relay and trusted cleanup clients. Any writer with the encryption key can still send deletions to peers. Keep the encryption key off the relay. See the [sync guide](docs/sync.md).

Upgrade all devices before deleting. Deletion removes matching messages from the local archive and retains hashed IDs to suppress reimports. Sync sends encrypted markers to other devices. Offline peers retain their copies until they sync. Retention is opt-in per archive and can delete conversations across all projects, even if this device has missed recent activity.

Deletion cannot guarantee secure erasure. Source transcripts, provider history, exports, backups, disk remnants and obsolete relay ciphertext may survive. Removing a source file or stopping capture leaves existing archive copies intact. To retire an archive, stop sync and hooks on every device, remove MCP configuration, clear stores and exchanged copies according to your retention policy, and rotate exposed credentials.

## Reporting a vulnerability

Use [GitHub private vulnerability reporting](https://github.com/minhechen/hecue/security/advisories/new) if available. Otherwise open a minimal issue requesting a private contact channel. Keep exploit details, secrets, private paths, real history and identifying information out of public issues. Use synthetic reproductions only.
