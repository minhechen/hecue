# Hecue desktop

Download a ZIP from [GitHub Releases](https://github.com/minhechen/hecue/releases). The app includes Electron, Node.js and SQLite. You can start without installing developer tools or opening a terminal.

| Computer | Filename ending | Open |
| --- | --- | --- |
| Mac with Apple silicon | `-mac-arm64.zip` | Unzip, move **Hecue.app** to Applications and open it. |
| Mac with Intel | `-mac-x64.zip` | Unzip, move **Hecue.app** to Applications and open it. |
| Windows x64 | `-win-x64.zip` | Choose **Extract All**, then run **Hecue.exe** inside the extracted folder. Keep the files together. |

Read the signing status on the release page. Gatekeeper or SmartScreen may warn or block launch, particularly for an ad hoc Mac build or an unsigned Windows executable. Compare the ZIP's SHA-256 digest with `SHA256SUMS` on the same release before opening it. If your organization requires publisher signatures, follow its software approval process.

## First use

1. Open Hecue on both computers. On the first, preview a recent conversation and approve the import.
2. On the first computer, choose **Connect a computer**. Select **Same network** on a trusted LAN or **Different networks** to choose a bridge, then display a code.
3. From the other computer’s welcome screen, choose **Scan or enter a code**. Scan the QR, choose a screenshot or type the code. Select the same bridge if prompted. Confirm on both computers only if all six digits match.
4. Watch the sync status on the receiving computer. It shows the last sync, pending changes or sent and received counts. Click **New message** or **View last received message** to open the conversation at that line.

Across networks, keep both computers online. We recommend **Your own bridge** so you control the quota. [Review the template](https://github.com/minhechen/hecue/tree/main/bridge), [deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/minhechen/hecue/tree/main/bridge) and paste the same Workers hostname on both computers.

In the official 0.3.3 app, you can also choose **Free Hecue bridge** on both computers without entering an address. Sync may pause if the shared daily quota runs out. Hecue never switches bridges automatically.

Pairing shares both archives and deletions. Keep both apps running for live sync. Internet pairing lets the bridge see IP addresses, connection times and traffic sizes. Conversation contents are encrypted end to end.

### Start a new chat with the latest discussion

For example, after a Codex conversation reaches your second computer, you can use it as background in a new Claude Code chat.

1. Open the destination client once to create its settings directory. Keep Hecue in a permanent location.
2. In Hecue Desktop, open **Auto-restore**, choose the project label and destination client, keep **Received only** checked and select **Preview**.
3. Click **Choose folder and enable**. Select your exact working directory. Check the folder and client settings file before approving the startup hook.
4. Restart the client, approve the hook if prompted and open a new chat in that folder. Subdirectories and multi-root workspaces do not match. Cursor can receive the excerpt after the first prompt.

Auto-restore is optional. Each new chat can receive up to six messages from the latest matching conversation in the past seven days, including messages that arrive after your preview. The model provider may receive this text. A shared label can cover several repositories. Use a dedicated label for private work.

Choose **Auto-restore → Disable** before moving or uninstalling Hecue. A custom `HECUE_HOME` requires manual hook setup. See [Auto-restore setup, permissions and troubleshooting](../docs/restore.md).

### Sync when the computers are online at different times

If you already mirror a private folder with OneDrive, iCloud Drive or another service, choose **Use a synced folder** instead of pairing directly.

1. On one computer choose **Create a folder exchange**, select the folder and confirm. Choose **Copy setup key**. Send the key privately to your second computer.
2. Wait for your drive to finish syncing. On the second computer copy the key, choose **Paste key and choose folder** and select the matching folder containing `hecue-v1`.

Setup keys expire after 24 hours. Treat them like passwords even after use because drive backups may retain invitations. Hecue protects the local key with your operating system's key store and encrypts messages and deletions before writing to the folder. Each device uploads chats it imports or captures. Stopping folder sync on one device leaves the shared files and other devices alone. See [sync and privacy](../docs/sync.md) for details.

### Keep syncing after you sign in

Enable **Start Hecue at login** on each computer under **Sync** or **Paired computer**. This is off by default. When enabled, the app starts in the background after login. Closing the window keeps sync and any enabled capture running. Open the menu bar icon on Mac or the notification area icon on Windows to show the window or quit. Turn the setting off to restore quit on close. macOS may ask you to approve Hecue in System Settings → General → Login Items. If you move the extracted app on Windows, enable startup again from its new location.

The desktop app uses the same archive as the CLI at `~/.hecue/history.sqlite` (or under `HECUE_HOME` if set). Keep that directory private. It can contain conversation text and the identity used to reconnect to the paired device. Login startup is unavailable with a custom `HECUE_HOME`.

Each launch serves the dashboard on a random port on `127.0.0.1`. The renderer runs in a sandbox with a memory-only browser session. It can request video for QR scanning. The app denies microphone access. The app opens approved GitHub guides and the Cloudflare deployment link in your system browser.

## Build and test

Run the following commands from the repository root with Node.js 24 and npm. The locked development dependencies live under `desktop/`. The build downloads the pinned Electron runtime and uses the checksums in its npm package.

```sh
npm ci --prefix desktop --ignore-scripts
```

| CI runner | Build command | Native smoke test |
| --- | --- | --- |
| macOS arm64 | `npm run build --prefix desktop -- --arch arm64` | `npm run smoke --prefix desktop` |
| macOS arm64 or x64 | `npm run build --prefix desktop -- --arch x64` | Run `npm run smoke --prefix desktop` on x64 only. |
| Windows x64 | `npm run build --prefix desktop -- --arch x64` | `npm run smoke --prefix desktop` |

The native smoke test launches the packaged app in a hidden window with a temporary home. It previews and imports a synthetic Codex transcript, checks search, decodes a generated QR screenshot and verifies a TLS sync with a second store over loopback. It uses a fake login item. It does not change startup preferences or access your camera, personal chat history or paired devices.

Release ZIPs and unpacked builds appear under `desktop/dist/`. Their version comes from the root `package.json`. A Mac can also cross-package the Windows ZIP with `npm run build --prefix desktop -- --platform win32 --arch x64`. Use a Windows runner to test that executable.

## Signing a release

Unsigned Windows and ad hoc Mac preview builds are the defaults. Each platform can enable publisher signing independently. Protect release tags and restrict who can change workflows and repository variables. Configure signing **before** pushing the tag. If configured verification fails, the workflow stops. No signing credentials belong in the checkout, logs, shell history or release assets.

### Mac · local signing and Apple notarization

1. Install Xcode and the team's [Developer ID Application](https://developer.apple.com/developer-id/) identity on a trusted Mac. Save [notarytool credentials](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow) in Keychain. Keep the private key on this Mac.
2. Set the **repository variable** `HECUE_MAC_TEAM` to the ten-character team ID in GitHub Actions. This requires both locally notarized ZIPs on the draft for every release tag. Leave it unset for previews.
3. From a clean, reviewed release commit already pushed to GitHub, run the commands below with your own team ID and Keychain profile. The build enables hardened runtime, signs the nested code, submits a temporary ZIP to Apple and staples the accepted ticket before creating the final ZIP.

```sh
export HECUE_MAC_TEAM=EXAMPLE123
export HECUE_NOTARY_PROFILE=hecue-notary
npm ci --prefix desktop --ignore-scripts
npm run build --prefix desktop -- --arch arm64
npm run build --prefix desktop -- --arch x64
npm run smoke --prefix desktop
```

You can instead set `HECUE_NOTARY_KEY` to an absolute path outside the repository and `HECUE_NOTARY_KEY_ID` to the App Store Connect API key ID. Set `HECUE_NOTARY_ISSUER` to the issuer UUID for a team key. Omit it for an individual key. Unset `HECUE_NOTARY_PROFILE` for API keys.

4. Review both signed packages, then attach only those ZIPs to a new draft. Keep the draft private. A maintainer can run these commands with [GitHub CLI](https://cli.github.com/manual/gh_release_create) from the same commit.

```sh
version=$(node -p "require('./package.json').version")
gh release create "v$version" --draft --target "$(git rev-parse HEAD)" \
  --title "Hecue v$version" --notes-file docs/release.md \
  "desktop/dist/Hecue-$version-mac-arm64.zip" "desktop/dist/Hecue-$version-mac-x64.zip"
```

5. Push the matching release tag only when ready to publish. CI verifies the signature against the expected Developer ID team, bundle ID, version, architecture, stapled ticket and Gatekeeper. It also compares each packaged `app.asar` with a fresh build of the tag. It checks all six draft asset digests before publishing. A failed draft with extra assets needs review before retrying.

### Windows · Microsoft Artifact Signing

Use an [Azure Artifact Signing](https://github.com/Azure/artifact-signing-action) public-trust certificate profile. Create the GitHub environment `windows-signing`, restrict deployment to reviewed release tags and require maintainer approval. Configure [OpenID Connect](https://github.com/Azure/login#login-with-openid-connect-oidc-recommended) with a federated identity scoped to this repository's `windows-signing` environment. Grant only the Artifact Signing Certificate Profile Signer role on the intended profile.

Set all seven **repository variables** in GitHub Actions.

| Variable | Value |
| --- | --- |
| `HECUE_WINDOWS_PUBLISHER` | Exact expected subject string as returned by `SignerCertificate.Subject` in PowerShell |
| `HECUE_AZURE_CLIENT_ID` | Federated application ID |
| `HECUE_AZURE_TENANT_ID` | Azure tenant ID |
| `HECUE_AZURE_SUBSCRIPTION_ID` | Subscription ID |
| `HECUE_AZURE_ENDPOINT` | Regional signing endpoint, for example `https://eus.codesigning.azure.net/` |
| `HECUE_AZURE_ACCOUNT` | Signing account name |
| `HECUE_AZURE_PROFILE` | Public-trust certificate profile name |

The signing job signs `Hecue.exe` with SHA-256 and an RFC 3161 timestamp. A fresh extraction must have a valid Authenticode signature, a timestamp certificate and the configured publisher. The ZIP checksum covers the other runtime files. No Azure client secret or Windows certificate file is stored in GitHub.
