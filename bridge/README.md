# Hecue Internet bridge

This optional Cloudflare Worker connects two Hecue clients over outbound WebSockets. Both computers need to be online for changes to travel. The bridge has no archive, offline queue or access to the clients’ TLS private keys. The [folder and storage relay](../docs/sync.md) support exchanges at different times.

## Run locally

From the repository root, use Node.js 22.19+ to run the tests and Wrangler locally. The unit tests need no Cloudflare account or dependencies.

```sh
node --test test/bridge.test.mjs test/internet.test.mjs
cd bridge
npx --yes wrangler@4.174.0 dev --local --ip 127.0.0.1 --port 8787
```

Check `http://127.0.0.1:8787/health` for `{"ok":true}`. From a second terminal at the repo root run `node bridge/verify.mjs ws://127.0.0.1:8787` for a synthetic round trip and reconnect with two in-memory archives. For a manual trial, launch two independent Hecue setup processes with distinct empty `HECUE_HOME` directories and set `HECUE_BRIDGE=ws://127.0.0.1:8787` in each. Select **Different networks**. Compare all six digits on both screens before accepting, then try importing a synthetic transcript. Stop both processes and the local Worker after testing.

## Host a bridge

Use a Cloudflare account where you can create a Worker and a Durable Object namespace. Check your plan and current [usage limits](https://developers.cloudflare.com/durable-objects/platform/pricing/) before deployment. The configuration supports Workers Free using a SQLite-backed Durable Object class. A free account can run out of daily quota. A paid account can incur charges.

From this directory, review `wrangler.jsonc`. Pick an unused Worker name and a rate limit namespace ID unique to your account. Deploy only to an account you control.

```sh
npx --yes wrangler@4.174.0 login
npx --yes wrangler@4.174.0 deploy
```

Run `node verify.mjs wss://YOUR-WORKER.YOUR-ACCOUNT.workers.dev` with your own deployment address. On **both** clients choose **Different networks** or scan an Internet invitation and paste that hostname. For distributions, the maintainer can put the verified WSS origin in the root `package.json` field `hecueBridge` before building. This eliminates address entry. For a custom domain or a local override, set the origin when launching both clients, for example `HECUE_BRIDGE=wss://hecue-bridge.example.workers.dev`. Omit any path, query or credentials. Check the health endpoint over HTTPS and test a complete pairing before distributing a build. A health check alone cannot verify the WebSocket path.

## Protocol and privacy

- The public interface accepts an upgrade at `/v1/<64 lowercase hex characters>/<host|join>`. The room identifier is a routing value. TLS inside the WebSocket, comparison on first use and peer certificate pins protect the archive. See [Security](../SECURITY.md).
- A room accepts one socket per role in either order. Both receive the text `ready` when matched. Each direction carries binary messages of 1 to 65,536 bytes. The runtime answers `ping` with `pong` using [WebSocket hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). A drop, invalid message or rate violation ends the link. A new connection always needs a new TLS handshake.
- The Worker writes no application logs, uses no database operations and disables Workers observability in the checked-in config. Socket attachments hold pairing state and rate counters for the live connection only. The network provider and operator can observe IPs, room names, roles, timing, traffic sizes and ciphertext. Repeated room names can link reconnects. Do not enable access logs, tracing or live tails for private traffic.
- The endpoint is public. [Connection rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) are approximate, per IP per Cloudflare location, with 60 upgrade attempts per minute. Each direction can burst to 32 MiB and replenishes at 8 MiB/s, charging at least 8 KiB per binary message. Rate limits reduce abuse but cannot prevent quota exhaustion. Monitor aggregate usage and restrict access or disable the Worker if necessary.
