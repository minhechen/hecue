# Sync your history between devices

Try `hecue demo-sync` first. It sends invented messages between two temporary archives on this computer, checks MCP search and removes the demo files. From a checkout, replace `hecue` with `node src/cli.mjs`.

## Pair on a local network

Download [Hecue Desktop](https://github.com/minhechen/hecue/releases/latest) on two personal computers. Extract both ZIP files, open the apps and connect both computers to the same trusted network. The local browser UI from `hecue setup` also supports pairing.

1. Preview and import one conversation, or turn on **Auto-capture** and write a new message in a supported client. The other computer can start with an empty archive.
2. On the first computer select **Connect a computer → Show a code**. On the second choose **Connect a computer → Scan or enter a code**. Scan the QR, choose a cropped screenshot, or type the 12 characters. The invitation lasts five minutes.
3. Check the six digits on **both** computers. If they differ or you did not initiate the connection, cancel. If they match and you trust both computers with all archived projects and deletion rights, confirm on both screens.
4. Check **Paired computer** for the last successful exchange. Search the other archive for your message. Changes sync automatically while the two apps can reach each other. One archive supports one direct peer.

Closing Hecue pauses direct sync. Reopening both ends resumes it using saved device certificates. To stop, choose **Disconnect and forget** on both computers. Already received messages remain. Forgetting a device does not erase its copy.

If connection fails, check that both apps can access the LAN and the network permits connections between devices. Guest Wi-Fi, a VPN, a changed address or a firewall may prevent pairing. Try showing a new code on the other computer. If already paired, forget on both ends first. Direct mode selects a private IPv4 interface and uses a dynamic TCP port. Each paired archive can hold up to 100,000 combined message IDs and deletion markers for direct sync.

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

Automatic retention is off by default. Enabling it applies the preview immediately. Hecue checks again at desktop or setup startup, hourly while open, during direct sync, before each folder or relay sync attempt and after a successful exchange. There is no background scheduler. The rule stays local. Its deletions propagate when you sync. Disabling it leaves previous deletions in effect.

Sync the deleting device, wait for any drive transfer, then sync each peer. Hecue keeps an encrypted marker for every deleted message ID. Updated clients block that ID on reimport or replay. New messages and imports with different IDs can still appear. Shared folders remove obsolete objects after marker verification. Source transcripts, backups and drive version history remain. See [Security and data handling](../SECURITY.md).

## Folder and relay protocol limits

- Each pass lists `hecue-v1/*.hecue`, pulls unknown objects and publishes missing locally originated messages and all missing deletion markers. Received messages stay local. A failed pass can apply partial changes. Retry after fixing the cause.
- HKDF-SHA256 derives separate keys for HMAC-SHA256 object names and AES-256-GCM encryption. An envelope encodes a random 12-byte nonce, 16-byte tag and encrypted event JSON as base64url. The protocol version and object name are authenticated. If authentication fails, check the key and restore damaged objects from a trusted backup.
- The relay requires bearer authentication for `GET /v1/list`, `POST /v1/read`, `POST /v1/write` and optional `POST /v1/purge`. The client authenticates the encrypted marker before cleanup. A separate HMAC-SHA256 proof binds the original name, marker name and marker digest. The relay checks the proof and stored digest. Only clients can verify what the marker means.
- Allow up to 100,000 objects per exchange including retained markers, 4 MiB per serialized event and 128 objects per batch. Cleanup may require free space for markers. At the limit, resolve outstanding cleanup or start a fresh exchange with a new key and a carefully selected archive.
