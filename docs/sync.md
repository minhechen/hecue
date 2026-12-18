# Sync your history between devices

Install [Hecue Desktop](https://github.com/minhechen/hecue/releases/latest) on two computers you control. Import one chat on the first computer or turn on **Auto-capture** and send a new message in a supported tool. The other archive can be empty. Choose **Connect a computer** on both.

| Connection | Both online together? | What you need |
| --- | --- | --- |
| [Same network](#pair-on-a-local-network) | Yes | A trusted LAN that allows device-to-device traffic |
| [Different networks](#pair-across-networks) | Yes | Outbound WebSocket access to the same Hecue bridge |
| [Synced folder](#use-a-synced-folder-on-desktop) | No | A private folder already mirrored by your drive service |

## Pair on a local network

Choose **Same network** on one computer. Hecue creates a code for a private IPv4 address and dynamic TCP port. No Internet access is needed. Continue with [Verify the connection](#verify-the-connection). A guest network, VPN or firewall might block the connection. Try showing the code on the other computer. If the address changes, disconnect on both and pair again. Existing LAN pairings stay on the LAN.

## Pair across networks

On the first computer, choose **Different networks**. Pick a bridge, review its address and choose **Show a code**. On the second computer, scan or enter that code and choose the same bridge before connecting.

- **Your own bridge** (recommended) gives you control over configuration and quota. [Review the template](https://github.com/minhechen/hecue/tree/main/bridge), [deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/minhechen/hecue/tree/main/bridge) and paste the resulting `workers.dev` hostname on both computers.
- **Free Hecue bridge** is included in the official 0.3.3 downloads. Select it on both computers to connect without entering an address. Sync may pause if the shared daily quota runs out.

Keep both computers online with Hecue running. Both connect outbound, so no router changes are needed. The bridge forwards an end-to-end TLS stream. It sees IP addresses, connection times, room identifiers and traffic sizes. It has no offline queue. A QR code cannot specify a server. Always [verify both screens](#verify-the-connection).

Custom builds can omit the free bridge by removing `hecueBridge` from the root `package.json`. For a custom domain, launch both clients with `HECUE_BRIDGE=wss://bridge.example.org`, replacing the example with your own bridge origin. This pins the bridge and hides the other choices. Omit paths, credentials, queries and fragments.

After a network change, Hecue reconnects to the same bridge and syncs missing messages and deletions. A silent interruption can take about a minute to detect. Hecue never switches to a different bridge automatically. If the connection stays offline, check both computers can reach the selected bridge. To change bridges, disconnect on both computers and pair again.

If either computer cannot reach `workers.dev`, a self-hosted bridge on that domain may also be unavailable. Choose **Same network** on a trusted LAN or **Use a synced folder** with a drive you already use.

## Verify the connection

1. On the second computer select **Scan or enter a code**. Scan the QR, choose a cropped screenshot or type the 12 characters. The code expires after five minutes.
2. Compare all six digits on **both** screens. Cancel if any differ or if you didn’t initiate the request. Confirm on each screen only if both computers should have full read and deletion rights for both archives.
3. Check the connection and last exchange above the conversation list. Select the latest received message to jump to it. You can now [set up auto-restore for new chats](restore.md) on this computer. Both local and Internet pairing support one peer and up to 100,000 combined messages and deletion markers. The browser UI from `hecue setup` also supports these modes.
4. To stop, choose **Disconnect and forget** on both computers. Already received messages stay on each computer.

## Use a synced folder on desktop

This option works across networks and at different times. Use a dedicated, private folder with offline files enabled in iCloud Drive, OneDrive or another sync service. Keep the local Hecue database and the original transcripts outside this folder.

1. Choose **Use a synced folder → Create a folder exchange** on the first computer. Pick the private folder, review its path and confirm the sharing scope. Hecue creates a new `hecue-v1` directory inside. An existing directory with this name is never overwritten during setup.
2. Click **Copy setup key**. Transfer this secret privately, ideally using a password manager. Keep it out of the shared folder, logs and public chats. Wait for the drive app to finish syncing the folder.
3. Copy the key on the second computer. In Hecue choose **Use a synced folder → Paste key and choose folder**. Select the **parent** of `hecue-v1`, review the path and confirm. Clear any clipboard history holding the key.
4. Check **Sync** on both computers. Keep Hecue and the drive app running when you want to exchange messages. Hecue checks about every eight seconds, or you can click **Sync now**. The drive provider can add a delay. If the OS key store was locked, unlock it and retry.

Each computer publishes its own imports and captures across all projects. It receives other computers' uploads without republishing messages it received through another route. Deletions travel both ways. Hecue Desktop prevents a live computer pairing and desktop folder sync from being active together. This restriction does not manage independent CLI sync jobs.

Copying a key generates a fresh 24-hour invitation. The previous invitation stops working once the drive has updated. An accepted invitation is removed on the local replica. Offline replicas, clipboard managers and backups can keep old copies. Protect the setup key like a password. **Stop folder sync** removes the local link, leaving other computers and files alone. If all computers forget the folder, you may lose access to its encrypted copies. Re-pair using a new empty folder if a secret is exposed.

## Keep syncing after login

In the desktop app, enable **Sync → Start Hecue at login** on each computer. With the option on, closing the window keeps sync, retention and enabled auto-capture running. Open or quit Hecue from the Mac menu bar or Windows system tray. With the option off, closing the window stops Hecue. Login startup uses the default archive. See [desktop setup](../desktop/README.md) for OS approval and app location.

## Sync with a shared directory or private relay

When computers are on different networks or online at different times, choose a **shared directory** on a private drive or a **relay** on an always-on computer. Use a dedicated archive per trust boundary. Direct pairing includes messages received through other transports. A direct receipt does not imply a drive upload.

## 1. Prepare the clients

1. Upgrade every device to **v0.2.0 or later** before deleting history. Older clients may stop at a deletion marker or upload old messages again.
2. On the source device, run `hecue setup --device "Laptop"`, preview a transcript and import it. A new archive has no active sync or capture rules. On the other device, run `hecue init --device "Desktop"` to label future messages.
3. Check the archive with `hecue status`. **Sync covers all projects** in that archive. Use a separate `--home` directory or `HECUE_HOME` for each group of devices and stick to one exchange per archive.
4. Run `hecue keygen` once. Save the key in a password manager and set `HECUE_KEY` to the same value on each client. It encodes 32 random bytes as unpadded base64url. Keep it out of the exchange, project files, shell history and relay. Losing it makes encrypted copies unreadable.

In Bash you can paste the saved key at a hidden prompt.

```bash
read -rs -p 'Sync key ' HECUE_KEY
echo
export HECUE_KEY
```

## 2a. Use a shared directory

Choose an empty folder already mirrored by your drive service or mounted from a trusted file server. Use a separate folder per key and enable offline access. Keep SQLite databases and tool configuration directories outside it.

```sh
# Machine A
hecue sync "$HOME/PrivateDrive/Hecue"

# Machine B, after the drive downloads the files
hecue sync "$HOME/PrivateDrive/Hecue"
```

Use the actual path on each machine. Your drive handles file transfer. Repeat the command for new messages or run `hecue sync "$HOME/PrivateDrive/Hecue" --watch` on both machines. Watch checks every 10 seconds by default. Press Ctrl+C to stop.

## 2b. Run your own relay

Generate a separate bearer token with a second `hecue keygen`. Set `HECUE_TOKEN` on the server and all clients. **Keep HECUE_KEY off the relay.** Anyone with the bearer token can read or upload ciphertext and consume disk space. Use a dedicated directory with a quota.

```sh
# Server
hecue relay --dir "$HOME/hecue-relay" --host 127.0.0.1 --port 47822

# Client, replacing user@host with your SSH destination
ssh -N -L 127.0.0.1:47822:127.0.0.1:47822 user@host

# Second client terminal with HECUE_KEY and HECUE_TOKEN set
hecue sync http://127.0.0.1:47822 --watch
```

The relay speaks HTTP. Keep it on loopback. For HTTPS, use a reverse proxy with a trusted certificate, an 8 MiB or larger request limit, rate limits and access controls. Run `hecue sync https://hecue.example.org --watch` with your domain. Exclude credentials, proof headers and request bodies from logs. The client rejects remote cleartext HTTP, URL credentials, query strings, fragments and redirects.

### Optional relay cleanup

Deletion markers sync with ordinary credentials. To also remove obsolete ciphertext from the relay, generate a third secret with `hecue keygen`. Set `HECUE_PURGE_TOKEN` on the relay and at least one trusted client. Both relay tokens require 16–256 URL-safe letters, digits, underscores or hyphens. Keep all three secrets distinct. Restart the relay and sync again from that client.

An older relay or a missing cleanup secret can leave `purgePending` above zero. A mismatched cleanup secret causes HTTP 403 during cleanup. Correct it and retry. A deletion may already have propagated.

## 3. Check the result

Search for an imported phrase on the receiving device with `hecue search "phrase"`. Check the dashboard or `hecue status` on both machines.

- `sync.state` reports `never`, `syncing`, `ok` or `error`. Check `lastAttempt`, `lastSuccess` and `error` when troubleshooting. Successful `sent` and `received` counts include deletion markers.
- `pending` counts local messages awaiting confirmation from the exchange. `deletedPending` counts unconfirmed deletion markers. `purgePending` counts obsolete encrypted objects seen at the last successful sync.
- An **uploaded** message reached the exchange on this device. With a mirrored folder, wait for the drive to transfer files and run sync on the receiving device. Device names and message times describe the local archive. They cannot prove that a peer is online or has received anything.

Confirmations belong to the archive. After upgrading, existing messages may show as pending until the next successful sync.

## Delete history and set retention

In `hecue setup`, use the trash icon in a conversation to delete it. Open **Privacy & retention** for archive-wide cleanup. For a one-time CLI deletion, find a conversation and preview with `forget`, or preview inactive conversations with `prune`.

```sh
hecue search "phrase"
hecue forget ID
hecue prune --days 90
```

Replace `ID` with a conversation ID from search. Check the counts, then repeat the chosen command with `--confirm FINGERPRINT` using its returned fingerprint. Preview again if the selection changes.

Pruning selects whole conversations across all projects whose newest local message is older than the specified number of 24-hour days (1–36500). **Sync every device before enabling retention.** A device missing recent messages may consider a conversation inactive. Check its clock too.

Automatic retention is off by default. Enabling it applies the preview immediately. Hecue checks again at desktop or setup startup, hourly while open, during direct sync, before each folder or relay sync attempt and after a successful exchange. Quitting the app stops these checks. The rule stays local. Its deletions propagate when you sync. Disabling it leaves previous deletions in effect.

Sync the deleting device, wait for any drive transfer, then sync each peer. Hecue keeps an encrypted marker for every deleted message ID. Updated clients block that ID on reimport or replay. New messages and imports with different IDs can still appear. Shared folders remove obsolete objects after marker verification. Source transcripts, backups and drive version history remain. See [Security and data handling](../SECURITY.md).

## Folder and relay protocol limits

- Each pass lists `hecue-v1/*.hecue`, pulls unknown objects and publishes missing locally originated messages and all missing deletion markers. Received messages stay local. A failed pass can apply partial changes. Retry after fixing the cause.
- HKDF-SHA256 derives separate keys for HMAC-SHA256 object names and AES-256-GCM encryption. An envelope encodes a random 12-byte nonce, 16-byte tag and encrypted event JSON as base64url. The protocol version and object name are authenticated. If authentication fails, check the key and restore damaged objects from a trusted backup.
- The relay requires bearer authentication for `GET /v1/list`, `POST /v1/read`, `POST /v1/write` and optional `POST /v1/purge`. The client authenticates the encrypted marker before cleanup. A separate HMAC-SHA256 proof binds the original name, marker name and marker digest. The relay checks the proof and stored digest. Only clients can verify what the marker means.
- Allow up to 100,000 objects per exchange including retained markers, 4 MiB per serialized event and 128 objects per batch. Cleanup may require free space for markers. At the limit, resolve outstanding cleanup or start a fresh exchange with a new key and a carefully selected archive.
