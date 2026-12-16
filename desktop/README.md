# Hecue desktop

Download the ZIP for your computer from [GitHub Releases](https://github.com/minhechen/hecue/releases). The app includes Electron, Node.js and SQLite. You can start without installing developer tools or opening a terminal.

| Computer | Release asset for 0.3.0 | Open |
| --- | --- | --- |
| Mac with Apple silicon | `Hecue-0.3.0-mac-arm64.zip` | Unzip, move **Hecue.app** to Applications and open it. |
| Mac with Intel | `Hecue-0.3.0-mac-x64.zip` | Unzip, move **Hecue.app** to Applications and open it. |
| Windows x64 | `Hecue-0.3.0-win-x64.zip` | Choose **Extract All**, then run **Hecue.exe** inside the extracted folder. Keep the files together. |

**Signing and verification.** The Mac app has a local ad hoc signature. It has no Apple Developer ID signature or notarization. The Windows executable has no Authenticode signature. Gatekeeper or SmartScreen may warn or block launch. Compare the ZIP's SHA-256 digest with `SHA256SUMS` on the same release before opening it. If your organization requires publisher signatures, follow its software approval process.

## First use

Choose a recent conversation, preview it, then approve the import. You can also explore the sample chats in a separate local window. To sync, open Hecue on both computers, start pairing on one, and scan the QR code or select its screenshot on the other. Check that both screens show the same verification digits before confirming. Pairing shares the Hecue archives and deletions in both directions. Keep both apps open for live sync.

The desktop app uses the same archive as the CLI at `~/.hecue/history.sqlite` (or under `HECUE_HOME` if set). Keep that directory private. It can contain conversation text and the identity used to reconnect to the paired device. Closing the main window stops this app's capture, pairing and retention checks.

Each launch serves the dashboard on a random port on `127.0.0.1`. The renderer runs in a sandbox with a memory-only browser session. It can request video for QR scanning. The app denies microphone access. The two documentation links and the project link open their fixed GitHub pages in your system browser. Direct sync uses a separate TLS connection to the paired computer on the local network.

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

The native smoke test launches the packaged app in a hidden window with a temporary home. It previews and imports a synthetic Codex transcript, checks search, decodes a generated QR screenshot and verifies a TLS sync with a second store over loopback. It does not access your camera, clipboard, personal chat history or paired devices.

Release ZIPs and unpacked builds appear under `desktop/dist/`. Their version comes from the root `package.json`. A Mac can also cross-package the Windows ZIP with `npm run build --prefix desktop -- --platform win32 --arch x64`. Use a Windows runner to test that executable.
