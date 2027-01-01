# Prepare a Hecue release locally

For maintainers. To install a verified archive, see [installation and recovery](installation.md). These steps do not create a Git tag, publish to a registry or authorize a release.

## Qualify one build

Use the repository root on Apple silicon macOS. Install the locked dependencies and matching Chromium with Node.js 24 as described in [the contributor guide](../CONTRIBUTING.md). Keep the checkout, toolchain and generated `dist` directory unchanged until verification finishes. Use fresh directories outside the source inputs.

```sh
mkdir -p .local
npm run qualify -- .local/qualified
npm run release:local -- prepare .local/qualified .local/distribution
npm run release:local -- verify .local/qualified .local/distribution
```

When using a private reserved-name list, append `--reserved /absolute/path/to/list.txt` to **all three** commands. An omitted list does not count as a private naming review. Keep the qualification directory, logs, reports and list private.

Preparation rechecks the candidate fingerprint against the exact archive, source files, generated package, environment and ordered evidence. It copies the tested archive without repacking. The new directory contains exactly three files.

| File | Purpose |
| --- | --- |
| `hecue-0.0.1.tgz` | Installable npm archive. The package stays private to prevent registry publication. |
| `manifest.json` | Source fingerprint and commit when available, lockfile digest, archive and member hashes, report protocol, tested runtime and pinned experimental Codex CLI. |
| `SHA256SUMS` | Portable checksums for the archive and manifest. |

**Preview only.** A missing Git checkout, uncommitted changes or unmapped input produces `source.kind` of `preview` and a null commit. Keep this directory for local testing only. For a clean commit, use a new destination. You can reuse the qualification if the verified inputs, outputs, environment and evidence still match. A change to a guide bundled in the archive changes the candidate.

## Review the handoff

Use the printed SHA-256 digest of `SHA256SUMS` as the independent reference in a trusted release record. A checksum file alone cannot establish who supplied the files. Run the [installation and rollback checks](installation.md) on the selected archive. After any transfer, compare the directory with the private qualification using `verify`. A missing, extra, linked or modified member must stop the handoff.

Before publication, confirm that the reviewed commit matches the proposed tag, the checks passed on that commit and the independent acceptance decision covers this exact build. Record release approval separately. Only the owner may authorize publication. Share only the three reviewed files with the commit and checksum reference. Never attach the private qualification directory.

If a defect affects acceptance or user data, pause distribution of the affected artifact. Preserve the evidence and identify affected builds by digest. Restore a known working installation with its matching task history. Keep newer records separate for reconciliation. Issue a new reviewed build and retain the identity of the withdrawn one.
