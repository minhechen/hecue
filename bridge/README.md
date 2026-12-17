# Hecue Internet bridge

Connect two computers running [Hecue](https://github.com/minhechen/hecue) on different networks. Both apps make outbound connections and must be online together. This Cloudflare Worker forwards encrypted traffic without storing an archive or queuing messages. Internet pairing requires Hecue 0.3.1 or later.

## Host a bridge

We recommend running your own bridge so you control its configuration and quota. The Worker uses a SQLite-backed Durable Object class compatible with Workers Free. Check the [Workers plan](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/pricing/) on your account. Free capacity is limited and paid accounts can incur charges.

**[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/minhechen/hecue/tree/main/bridge)**

1. Sign in to Cloudflare, choose your account and follow the prompts to create a repository from this folder. Review the Worker name and bindings. Use an unused name and a rate limit namespace ID unique to your account. No Hecue credentials or chat exports are required.
2. Open the deployed URL with `/health` appended. A healthy Worker returns `{"ok":true}`. Copy the hostname alone, such as `hecue-bridge.example.workers.dev`.
3. In Hecue, choose **Connect a computer** → **Different networks** → **Your own bridge**. Paste the hostname and show a code. On the other computer scan or type the code, select **Your own bridge** and paste the same hostname.
4. Compare all six digits on both screens before accepting. Try a sample conversation first. A health check alone cannot verify the WebSocket path.

If your build offers **Free Hecue bridge**, you can choose it on both computers to skip deployment. Its shared daily quota can run out. Hecue never switches bridges automatically. To change services, disconnect on both computers and pair again.

## Deploy from a terminal

From the directory containing `wrangler.jsonc`, review the configuration and deploy to an account you control.

```sh
npx --yes wrangler@4.174.0 login
npx --yes wrangler@4.174.0 deploy
```

## Test with synthetic messages

To run the Worker locally, run this command in the template directory.

```sh
npx --yes wrangler@4.174.0 dev --local --ip 127.0.0.1 --port 8787
```

The deployment template contains only the Worker. From a **complete Hecue checkout** with Internet pairing support, run the following commands with Node.js 24. The verification script uses two in-memory archives and tests pairing, search, reconnect and deletion. Replace the local origin with your own `wss://YOUR-WORKER.YOUR-ACCOUNT.workers.dev` to test a live deployment.

```sh
node --test test/bridge.test.mjs test/internet.test.mjs
node scripts/verify-bridge.mjs ws://127.0.0.1:8787
```

For a custom domain, set `HECUE_BRIDGE=wss://bridge.example.org` when launching both clients. Omit paths, queries and credentials. This pins the service and removes the choice of other bridges. Distributors may offer an optional shared service by setting `hecueBridge` in Hecue's root `package.json` to a verified `wss://…workers.dev` origin before building.

## Protocol and privacy

- The public interface accepts a WebSocket upgrade at `/v1/<64 lowercase hex characters>/<host|join>`. Clients connect from the Hecue process. Browser-originated connections are rejected. The room identifier is a routing value. TLS inside the WebSocket, comparison on first use and peer certificate pins protect the archive. See [Security](https://github.com/minhechen/hecue/blob/main/SECURITY.md).
- A room accepts one socket per role in either order. Both receive the text `ready` when matched. Each direction carries binary messages of 1 to 65,536 bytes. The runtime answers `ping` with `pong` using [WebSocket hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). A drop, invalid message or rate violation ends the link. A new connection always needs a new TLS handshake.
- The Worker writes no application logs, uses no database operations and disables Workers observability in the checked-in config. Socket attachments hold pairing state and rate counters for the live connection only. The network provider and operator can observe IPs, room names, roles, timing, traffic sizes and ciphertext. Repeated room names can link reconnects. Do not enable access logs, tracing or live tails for private traffic.
- A self-hosted endpoint is still public. [Connection rate limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) are approximate, per IP per Cloudflare location, with 60 upgrade attempts per minute. Each direction can burst to 32 MiB and replenishes at 8 MiB/s, charging at least 8 KiB per binary message. Rate limits reduce abuse but cannot prevent quota exhaustion. Monitor aggregate usage and restrict access or disable the Worker if necessary.
