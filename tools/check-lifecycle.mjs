// Exercise the documented commands against two installs in a disposable user account.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const digest = file => createHash("sha256").update(readFileSync(file)).digest("hex");
const tarball = "hecue-0.0.1.tgz";

// Package tests use generated checksums. The release check takes the independently
// supplied digest and real release files without changing their contents.
function fixture(source, folder) {
  mkdirSync(folder);
  copyFileSync(source, join(folder, tarball));
  writeFileSync(join(folder, "manifest.json"), JSON.stringify({ fixture: true, archive: digest(source) }));
  const sums = join(folder, "SHA256SUMS");
  writeFileSync(sums, [tarball, "manifest.json"].map(name => digest(join(folder, name)) + "  " + name + "\n").join(""));
  return digest(sums);
}

export function checkLifecycle({ previous, archive, release, trusted, dependencies }) {
  const root = mkdtempSync(join(tmpdir(), "hecue lifecycle "));
  const home = join(root, "home");
  const old = join(home, "hecue-a");
  const next = join(home, "hecue-b");
  const downloads = join(home, "Downloads");
  const a = join(downloads, "hecue-a");
  const b = join(downloads, "hecue-b");
  const env = {
    HOME: home, PATH: process.env.PATH, TMPDIR: root, XDG_CONFIG_HOME: join(home, ".config"),
    npm_config_offline: "true", npm_config_cache: join(root, "cache"), npm_config_update_notifier: "false",
  };
  const run = (exe, args) => execFileSync(exe, args, {
    cwd: home, env, encoding: "utf8", timeout: 60000, stdio: "pipe",
  });
  const npmPack = path => {
    const [result] = JSON.parse(run("npm", ["pack", resolve(path), "--ignore-scripts", "--json", "--pack-destination", root]));
    return join(root, result.filename);
  };
  try {
    mkdirSync(downloads, { recursive: true });
    const profile = join(home, ".config/client/settings.json");
    mkdirSync(join(home, ".config/client"), { recursive: true });
    writeFileSync(profile, '{"retain":true}');
    // CI needs no previous distribution. Give a copy of this build a distinct
    // executable digest while preserving the same version and interface.
    const generatedPrevious = !previous;
    if (generatedPrevious) {
      const prior = join(root, "prior");
      cpSync("dist", prior, { recursive: true });
      appendFileSync(join(prior, "cli.mjs"), "\n// Previous build fixture\n");
      previous = npmPack(prior);
    } else {
      const prior = JSON.parse(readFileSync(join(dirname(previous), "candidate.json"), "utf8"));
      assert.equal(prior.archiveSha256, digest(previous), "Prior archive differs from its qualification receipt");
    }
    const trustedA = fixture(previous, a);
    if (release) {
      mkdirSync(b);
      for (const f of [tarball, "manifest.json", "SHA256SUMS"]) copyFileSync(join(release, f), join(b, f));
    } else {
      trusted = fixture(archive, b);
    }
    const offline = dependencies ?? ["playwright", "playwright-core", "esbuild",
      "@esbuild/" + process.platform + "-" + process.arch].map(dep => npmPack(join("node_modules", dep)));
    const guide = readFileSync("docs/installation.md", "utf8");
    const steps = [...guide.matchAll(/```sh\n([\s\S]*?)\n```/g)].map(match => match[1]);
    assert.equal(steps.length, 8);
    const [functions, install, start, prepare, copy, upgrade, rollback, uninstall] = steps;
    const shell = script => run("/bin/sh", ["-eu", "-c", functions + "\n" + script, "lifecycle", ...offline]);
    const setup = (code, id, checksum) => {
      assert.match(checksum, /^[a-f0-9]{64}$/);
      return shell(code.replace("TRUSTED_CHECKSUM_DIGEST_" + id, checksum) + ' "$@"');
    };
    const before = 'first="$HOME/hecue-a"\ncandidate="$HOME/hecue-b"\nactive=$first\n';
    const replay = (slot, task) => JSON.parse(shell(before + 'run_installed_build "$' + slot + '" replay ' + task));
    const executable = slot => join(slot, "node_modules/hecue/cli.mjs");
    const cli = slot => join(slot, "node_modules/.bin/hecue");
    setup(install, "A", trustedA);
    shell(before + start);
    const original = replay("first", "my-task");
    assert.equal(original.status, "pending");
    assert.equal(original.builds.length, 0);
    const originalInput = join("tasks", "my-task", "input", "index.html");
    const input = digest(join(old, originalInput));
    const oldCode = digest(executable(old));
    const oldJournal = digest(join(old, "tasks/my-task/state.sqlite"));

    // Both failures must stop before package installation. The shell keeps its
    // last selected executable and a pre-existing destination stays untouched.
    const rejected = prepare.replace("hecue-b\"", "bad-checksum\"");
    assert.throws(() => setup(rejected, "B", "0".repeat(64)));
    assert.ok(!existsSync(join(home, "bad-checksum", "node_modules")));
    appendFileSync(join(b, tarball), "damaged");
    assert.throws(() => setup(prepare.replace("hecue-b\"", "damaged\""), "B", trusted));
    assert.ok(!existsSync(join(home, "damaged", "node_modules")));
    copyFileSync(release ? join(release, tarball) : archive, join(b, tarball));
    assert.throws(() => setup(install, "A", trustedA));
    assert.equal(digest(executable(old)), oldCode);
    assert.deepEqual(replay("first", "my-task"), original);

    setup(prepare, "B", trusted);
    assert.notEqual(digest(executable(next)), oldCode);
    shell(before + copy);
    assert.throws(() => shell(before + copy));
    assert.equal(digest(join(next, originalInput)), input);
    assert.equal(digest(join(home, "hecue-a-backup", originalInput)), input);
    assert.equal(replay("candidate", "my-task").digest, original.digest);
    shell(before + upgrade);
    const later = replay("candidate", "after-upgrade");
    assert.equal(later.status, "pending");
    assert.ok(!existsSync(join(old, "tasks/after-upgrade")));
    shell(before + 'active=$candidate\n' + rollback);
    assert.deepEqual(replay("first", "my-task"), original);
    assert.deepEqual(replay("candidate", "after-upgrade"), later);
    assert.equal(digest(join(old, "tasks/my-task/state.sqlite")), oldJournal);
    const laterJournal = join(next, "tasks/after-upgrade/state.sqlite");
    const saved = digest(laterJournal);
    assert.throws(() => shell('candidate=""\n' + uninstall));
    shell(before + uninstall);
    assert.equal(lstatSync(cli(next), { throwIfNoEntry: false }), undefined);
    assert.ok(!existsSync(executable(next)));
    assert.equal(digest(laterJournal), saved);
    assert.equal(digest(join(next, originalInput)), input);
    assert.equal(readFileSync(profile, "utf8"), '{"retain":true}');
    assert.deepEqual(replay("first", "my-task"), original);
    console.log(JSON.stringify({
      lifecycle: "passed", oldArchive: digest(join(a, tarball)), newArchive: digest(join(b, tarball)),
      previous: replay("first", "my-task").digest, preservedAfterUpgrade: later.digest,
      generatedPrevious, rejected: ["checksum", "corrupt archive", "occupied install", "occupied backup", "empty uninstall path"],
      rollback: "matched", uninstall: "kept both histories and client settings", modelCalls: 0,
    }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , previous, release, trusted] = process.argv;
  assert.ok(previous && release && trusted && process.argv.length === 5,
    "Usage: node tools/check-lifecycle.mjs PREVIOUS_QUALIFIED_ARCHIVE RELEASE_DIRECTORY TRUSTED_SHA256SUMS_DIGEST");
  checkLifecycle({ previous, release, trusted });
}
