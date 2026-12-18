## Start a new Claude Code chat with the Codex discussion from your other computer

[Mac · Apple silicon](https://github.com/minhechen/hecue/releases/download/v0.3.2/Hecue-0.3.2-mac-arm64.zip) · [Mac · Intel](https://github.com/minhechen/hecue/releases/download/v0.3.2/Hecue-0.3.2-mac-x64.zip) · [Windows · x64](https://github.com/minhechen/hecue/releases/download/v0.3.2/Hecue-0.3.2-win-x64.zip)

1. Import a chat on your first computer and choose **Connect a computer**. On an empty second computer, scan the code directly from the welcome screen. Compare the six digits and confirm on both devices.
2. Check the connection, last exchange and transfer counts in the conversation list. Jump straight to the latest received message.
3. On the second computer, open **Auto-restore**, pick the project label and destination client and preview the excerpt. Choose the workspace folder, confirm the change to the client settings and restart the client. Approve the hook if prompted and start a new chat in that exact folder.

**Auto-restore is optional and off by default.** A startup hook can pass up to six recent messages from one conversation in the last seven days to Codex, Claude Code or Cursor. Cursor can receive context after your first prompt. Your model provider may receive the excerpts. All chats under the same project label are in scope, so use a distinct label for each private project. [Try the example or remove a rule](https://github.com/minhechen/hecue/blob/v0.3.2/docs/restore.md).

## Pick your connection

- **Same network** works on a trusted LAN, including offline. Existing local pairings stay local.
- **Different networks** syncs while both computers are online and reconnects after you switch Wi-Fi. Hecue never switches bridges automatically.
  - **Your own bridge** (recommended) uses your own quota. [Review the template](https://github.com/minhechen/hecue/tree/main/bridge), [deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/minhechen/hecue/tree/main/bridge) and paste the same Workers hostname on both computers.
  - **Free Hecue bridge** is included in the official 0.3.2 downloads. Select it on both computers to connect without entering an address. Sync may pause if the shared daily quota runs out.
- **Use a synced folder** works even if the computers are online at different times. Choose a private folder already mirrored by your drive app. Copy the setup key privately to the second computer and join the same folder. Uploads cover local imports and captures. Deletions sync both ways.

For live pairing, scan the QR or enter the code on the second computer. Select the same bridge if prompted. Check all six digits on both screens before accepting. Both archives and deletions sync while the apps run.

**Start Hecue at login** is off by default. Enable it on each computer under **Sync** to keep sync and enabled auto-capture running after closing the window. Quit from the menu bar or system tray to stop.

Check the signing status below and compare your ZIP with SHA256SUMS. Gatekeeper or SmartScreen may block builds without a trusted signature.

[Desktop guide](https://github.com/minhechen/hecue/blob/v0.3.2/desktop/README.md) · [Pairing and sync](https://github.com/minhechen/hecue/blob/v0.3.2/docs/sync.md) · [Privacy](https://github.com/minhechen/hecue/blob/v0.3.2/SECURITY.md) · [Try the sample viewer](https://minhechen.github.io/hecue/demo/?lang=en)

Prefer the CLI? Run `npx --yes github:minhechen/hecue#v0.3.2 setup` with Node.js 24 and Git. The offline HTML viewer contains only sample chats.
