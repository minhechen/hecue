import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export const pinnedVersion = "0.180.0-alpha.5.1";
export const binary = "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex";
export const launcher = "/usr/bin/sandbox-exec";
const requirement = 'anchor apple generic and identifier "codex" and certificate leaf[subject.OU] = "2DC432GLL2"';

function quote(path: string) {
  if (!path.startsWith("/") || /[\x00-\x1f]/.test(path)) throw new Error("Invalid isolation path");
  return JSON.stringify(path);
}

// Keep the disposable client state separate from its empty job directory. Only
// the signed native client can use its existing login, without copying its contents.
export function isolated(cwd: string, executable: string, online = false, resources: readonly string[] = []) {
  if (process.platform !== "darwin") throw new Error("Managed execution requires macOS");
  const work = realpathSync(cwd);
  const host = realpathSync(executable);
  const native = host === binary;
  const login = join(userInfo().homedir, ".codex", "auth.json");
  const profile = native ? mkdtempSync(join(work, "client-")) : work;
  const job = native ? mkdtempSync(join(work, "request-")) : work;
  if (native) symlinkSync(login, join(profile, "auth.json"));
  const policy = `(version 1)
    (allow default)
    (deny file-read* file-write* process-exec process-fork network* mach-register)
    (allow file-read-metadata)
    (allow file-read* (literal "/"))
    (allow file-read*
      (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share")
      (subpath "/private/etc/ssl") (subpath "/private/var/db/timezone")
      (literal "/private/etc/hosts") (literal "/private/etc/resolv.conf")
      (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/null")
      ${resources.map(file => "(literal " + quote(file) + ")").join(" ")}
      (literal ${quote(host)}) ${native ? "(literal " + quote(login) + ")" : ""})
    (allow file-read* file-write* (subpath ${quote(job)}) (subpath ${quote(profile)}))
    (allow file-write-data (literal "/dev/null"))
    (allow process-exec (literal ${quote(host)}))
    ${online ? '(allow network-outbound (literal "/private/var/run/mDNSResponder") (remote tcp "*:443"))' : ''}`;
  const env = { HOME: profile, TMPDIR: job, CODEX_HOME: profile, PATH: "/usr/bin:/bin",
    LANG: "en_US.UTF-8", RUST_LOG: "error", NO_COLOR: "1" };
  return { file: launcher, args: ["-p", policy, host], cwd: job, env };
}

export function checkSignature() {
  if (process.platform !== "darwin") throw new Error("Managed execution requires macOS");
  const signature = spawnSync("/usr/bin/codesign", ["--verify", "-R=" + requirement, binary], {
    timeout: 10000, env: { PATH: "/usr/bin:/bin" }, encoding: "utf8",
  });
  if (signature.status !== 0) throw new Error("Install the supported, signed Codex desktop CLI on macOS");
}

// Test both positive and negative controls outside the task tree. No user files are probed.
export function checkIsolation(cwd: string, offline = false) {
  const canary = mkdtempSync(join(tmpdir(), "hecue-check-"));
  try {
    const path = join(canary, "outside.txt");
    writeFileSync(path, "synthetic");
    const options = isolated(cwd, process.execPath, !offline);
    const check = spawnSync(launcher, [...options.args, "-e", `
      const fs = require('node:fs');
      const cp = require('node:child_process');
      fs.readdirSync("/");
      fs.writeFileSync("inside", "ok");
      if (fs.readFileSync("inside","utf8") !== "ok") process.exit(2);
      fs.unlinkSync("inside");
      for (const op of [() => fs.readdirSync(require('node:path').dirname(process.argv[1])),
          () => fs.readFileSync(process.argv[1]), () => fs.writeFileSync(process.argv[1],"bad")]) {
        try { op(); process.exit(3); } catch (e) { if(!["EPERM","EACCES"].includes(e.code)) process.exit(4); }
      }
      const child = cp.spawnSync("/usr/bin/true", []);
      if (!child.error || !["EPERM","EACCES"].includes(child.error.code)) process.exit(5);
      if (process.argv[2] === "offline") {
        const server = require("node:net").createServer();
        server.once("error", err => {
          if (!["EPERM", "EACCES"].includes(err.code)) process.exit(6);
          console.log("isolated");
        });
        server.listen(0, "127.0.0.1", () => process.exit(7));
      } else console.log("isolated");
    `, path, offline ? "offline" : "client"], { cwd, env: options.env, timeout: 5000, encoding: "utf8" });
    if (check.status !== 0 || check.stdout.trim() !== "isolated") {
      throw new Error("OS isolation self-test failed (" + (check.status ?? check.signal) + ")");
    }
  } finally { rmSync(canary, { recursive: true, force: true }); }
}
