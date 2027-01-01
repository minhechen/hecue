# Install and maintain Hecue 0.0.1

Use a dedicated, private directory per build. Keep the executable and its task history together. Even two candidates with the same version can have different code. Use the archive digest to distinguish them.

These examples use a POSIX shell on macOS, Node.js 24, npm and `shasum`. They work without a model, login or Chromium. npm may fetch the pinned runtime dependencies. With those dependencies cached, set `npm_config_offline=true` and export it before installing. Check free space for both installs, a backup and a complete working copy of the task history.

## Prepare a build

Get `hecue-0.0.1.tgz`, `manifest.json` and `SHA256SUMS` in one directory. Obtain the SHA-256 of **SHA256SUMS itself** from a trusted release record. A digest taken from the same unverified download cannot establish trust. Stop if any check fails. Use absolute paths. The destination must be new and outside the project and any existing installation.

Define these helpers in the current shell. The installer verifies staged files before invoking npm. The second helper always uses the task directory for the chosen installation.

```sh
stage_verified_build() (
  umask 077
  source_dir=$1
  destination=$2
  trusted=$3
  shift 3
  case "$source_dir" in /*) ;; *) exit 1 ;; esac
  case "$destination" in /*) ;; *) exit 1 ;; esac
  test "$(node -p 'process.versions.node.split(".")[0]')" = 24 || exit 1
  mkdir "$destination" && cd "$destination" || exit 1
  cp "$source_dir/hecue-0.0.1.tgz" "$source_dir/manifest.json" "$source_dir/SHA256SUMS" . || exit 1
  test "$(shasum -a 256 SHA256SUMS)" = "$trusted  SHA256SUMS" || exit 1
  shasum -a 256 -c SHA256SUMS || exit 1
  shasum -a 256 hecue-0.0.1.tgz manifest.json | cmp - SHA256SUMS || exit 1
  printf '%s\n' '{"private":true}' > package.json || exit 1
  npm install --ignore-scripts --no-audit --no-fund ./hecue-0.0.1.tgz "$@" || exit 1
  test "$(./node_modules/.bin/hecue --version)" = 0.0.1 || exit 1
)

run_installed_build() (
  build=$1
  shift
  case "$build" in /*) ;; *) exit 1 ;; esac
  HECUE_HOME="$build/tasks" "$build/node_modules/.bin/hecue" "$@"
)
```

Use a fresh directory for each attempt, including after a failed install. Replace the example paths and digest. Offline operators with an empty npm cache can append the absolute paths of trusted local Playwright, playwright-core, esbuild and matching esbuild platform archives after the digest.

```sh
first="$HOME/hecue-a"
stage_verified_build "$HOME/Downloads/hecue-a" "$first" 'TRUSTED_CHECKSUM_DIGEST_A'
```

Only after the installer exits successfully, run the following commands. The result should be a pending task with four checks and no measured builds. `active` selects a build in this shell only.

```sh
active=$first
run_installed_build "$active" plan poster my-task
run_installed_build "$active" show my-task
```

## Upgrade without replacing the current build

Finish any running work on its original version. Stop other clients, resolve interrupted operations, settle pending usage and revoke outstanding grants. Keep the old installation available. Copying an active database or resuming work under two installations can duplicate writes or charges. The example below assumes a quiescent task home with no links. If you previously used a different `HECUE_HOME`, back up that entire directory and use the old executable with that path for the initial replay.

Install the next candidate in a **fresh** directory. For a future version, use the helper and filenames for that release.

```sh
candidate="$HOME/hecue-b"
stage_verified_build "$HOME/Downloads/hecue-b" "$candidate" 'TRUSTED_CHECKSUM_DIGEST_B'
```

After installation succeeds, back up the entire task home, including inputs, observations, attachments and SQLite sidecars. Keep the backup private. The `migrate` command by itself copies only one journal. These two builds use compatible storage. Check the release notes before switching between versions that require migration.

```sh
(
  set -eu
  umask 077
  test -x "$candidate/node_modules/.bin/hecue"
  test -d "$active/tasks"
  mkdir "$HOME/hecue-a-backup"
  cp -Rp "$active/tasks" "$HOME/hecue-a-backup/tasks"
  mkdir "$candidate/tasks"
  cp -Rp "$HOME/hecue-a-backup/tasks/." "$candidate/tasks/"
  run_installed_build "$active" replay my-task > "$HOME/hecue-a-backup/before.json"
  run_installed_build "$candidate" replay my-task > "$HOME/hecue-a-backup/after.json"
  cmp "$HOME/hecue-a-backup/before.json" "$HOME/hecue-a-backup/after.json"
)
```

Repeat the replay comparison for every task you intend to carry forward. Require matching digests, decisions, inputs and available evidence. Check for missing files, unaccounted usage and expired permissions. If the comparison differs, keep the original active and investigate before proceeding. A new report format may need manual review.

Select the checked copy and create a separate task. Confirm the new task is pending.

```sh
active=$candidate
run_installed_build "$active" plan settings after-upgrade
run_installed_build "$active" show after-upgrade
```

## Roll back

Stop work on the newer installation. Preserve its task directory for reconciliation, including usage and revoked permissions. Never resume from an older account ledger without reconciling later effects. Use the old binary with its matching original state. The later task remains in the newer directory.

```sh
active=$first
run_installed_build "$active" replay my-task
run_installed_build "$candidate" show after-upgrade
```

If the old task directory is unavailable, restore the complete backup into a fresh location with the original binary. Retain both histories. Keep consent withdrawals and memory revocations effective after restoration.

## Uninstall one build

Close clients and disconnect any plugin source or skill link that points into this build. Keep customized files. When using personal appearance settings, review their location with `run_installed_build "$candidate" appearance` first. Client settings, personal preferences and browser caches are separate from the npm package.

```sh
(
  set -eu
  test -n "$candidate"
  test -f "$candidate/manifest.json"
  test -x "$candidate/node_modules/.bin/hecue"
  npm uninstall --prefix "$candidate" --ignore-scripts --no-audit --no-fund hecue
)
```

Use the original directory instead to remove that build. Confirm the selected `node_modules/.bin/hecue` is gone. npm leaves the task history, downloaded files and backups available for review. Handle any later deletion under your project's retention policy.
