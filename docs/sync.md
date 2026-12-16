# Sync your history between devices

Choose a **shared directory** if you already use a private drive. Choose a **relay** if you have an always-on computer or a server. Both let your devices sync at different times. Each device keeps its own searchable local database.

Commands assume the installed CLI. From a checkout, replace `ai-context-hub` with `node src/cli.mjs`.

## 1. Prepare the clients

1. Check the history you’ve imported or captured. Sync includes **every locally originated event in the current store**. Start with a test store and invented messages.
2. Run `ai-context-hub keygen` **once**. Save the output to a password manager and share it privately with the other device. Losing the key means losing access to the encrypted copies.
3. Set `AI_CONTEXT_HUB_KEY` to that same value on each client. It must be the unpadded base64url encoding of 32 random bytes. Keep it outside the exchange directory, project files, shell history and relay.

In Bash you can paste the saved key at a hidden prompt.

```bash
read -rs -p 'Sync key: ' AI_CONTEXT_HUB_KEY
echo
export AI_CONTEXT_HUB_KEY
```

## 2a. Use a shared directory

Pick an empty folder already mirrored by your private drive service or mounted from a trusted file server. Use a separate folder for each key. Never put your actual SQLite database or a tool’s configuration directory in the shared folder.

```sh
# Machine A, using the local path to your shared folder
ai-context-hub sync "$HOME/PrivateDrive/Hub"

# Machine B, after the drive has downloaded the encrypted files
ai-context-hub sync "$HOME/PrivateDrive/Hub"
```

Choose the real path on each machine. Creating two same-named local folders alone does not transfer files. For cloud drives, enable offline access to avoid placeholder files.

Run the command again to exchange new messages, or leave `ai-context-hub sync "$HOME/PrivateDrive/Hub" --watch` running on both machines. Initial delivery and subsequent latency depend on the drive.

## 2b. Run your own relay

Use a second `ai-context-hub keygen` to create a separate bearer token. Load this as `AI_CONTEXT_HUB_TOKEN` on the server and on both clients using a secret manager or the same hidden prompt technique. The server needs only this token and a writable directory. **Keep the encryption key off the relay.**

```sh
# On the server, with AI_CONTEXT_HUB_TOKEN set
ai-context-hub relay --dir "$HOME/hub-relay" --host 127.0.0.1 --port 47822
```

The relay speaks HTTP. Keep it on loopback. For remote devices, use an SSH tunnel or an HTTPS reverse proxy with a trusted certificate, an 8 MiB request body limit or higher, access controls and rate limits. Do not log the Authorization header or request bodies.

```sh
# Example SSH tunnel from a client. Replace user@host with your own SSH destination.
ssh -N -L 127.0.0.1:47822:127.0.0.1:47822 user@host
```

In a second terminal with both client secrets set, choose one of these commands.

```sh
# Through the local SSH tunnel
ai-context-hub sync http://127.0.0.1:47822 --watch

# Or through your own HTTPS reverse proxy
ai-context-hub sync https://hub.example.org --watch
```

The client rejects cleartext HTTP outside loopback, URL credentials, query strings, fragments and redirects. Anyone with the relay token can read encrypted objects or fill disk space. Use a dedicated directory with a quota and keep the token private. A relay is a single trust group with no individual device accounts.

## 3. Check the result

Look for the synthetic conversation in search on the other device. Run sync a second time with no new messages. Both counts should be zero. The originating device can go offline after a successful upload. If using a drive, wait for the drive itself to finish uploading.

## Protocol and limits

- Both transports store immutable envelopes in `ai-context-hub-v1/*.ach`. The relay supports `GET /v1/list`, `POST /v1/read` and `POST /v1/write` behind bearer authentication. Requests carry names or batches of name/ciphertext pairs.
- HKDF-SHA256 derives separate keys for opaque names (HMAC-SHA256 of the event ID) and AES-256-GCM encryption. Each envelope contains a random 12-byte nonce, a 16-byte tag and encrypted event JSON in a single base64url string. The protocol version and object name are authenticated. The provider can still observe file counts, sizes and timing.
- Every pass lists the exchange, pulls unknown objects and publishes missing local events. Already known objects are skipped. The receive store deduplicates by event ID. Failed runs may have applied a prefix of a batch and can be retried. Another pass picks up concurrent changes.
- A wrong key or damaged download stops sync. Check the key on both devices and restore damaged objects from a trusted backup. A malicious storage provider can withhold or replay objects. Anyone with the shared key can manufacture valid events. Treat retrieved messages as untrusted reference text.
- The local search database contains readable text. Use OS permissions and device encryption. Giving an AI tool access to retrieved text can also send that text to the tool’s model provider.
- Up to 100,000 objects per exchange, 4 MiB per serialized event and 128 objects per transfer batch. A full list is fetched on every pass. Keep one exchange per group of devices. Imported records do not automatically propagate to a second exchange.
- History is append-only. Local deletion does not revoke copies and missing objects may be uploaded again. To retire a key or remove data everywhere, stop every sync process, clear all affected stores and backups, and start a fresh exchange with a new key and only the data you want to keep. Rotate the relay token separately.
