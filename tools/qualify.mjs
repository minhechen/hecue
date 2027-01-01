// Local qualification only. Keep the private archive and the evidence together.
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs, stripVTControlCharacters } from "node:util";
import { qualificationFiles, snapshotInputs } from "./candidate.mjs";

const { positionals, values } = parseArgs({ allowPositionals: true, options: { reserved: { type: "string" } } });
if (positionals.length !== 1 || !positionals[0]?.trim() || values.reserved === "") {
  throw new Error("Usage: npm run qualify -- NEW_DIRECTORY [--reserved FILE]");
}
if (process.platform !== "darwin" || process.arch !== "arm64" || !process.versions.node.startsWith("24.")) {
  throw new Error("Local qualification requires Node 24 on Apple silicon for the process isolation checks.");
}
const requested = resolve(positionals[0]);
const output = join(realpathSync(dirname(requested)), basename(requested));
const flags = values.reserved ? ["--reserved", realpathSync(values.reserved)] : [];
const inputs = snapshotInputs();
const version = readFileSync("VERSION", "utf8").trim();
const env = { ...process.env, npm_config_offline: "true", npm_config_update_notifier: "false" };
delete env.HECUE_HOME;
delete env.HECUE_LLAMA_HOME;
mkdirSync(output, { mode: 0o700 });
function run(log, command, ...args) {
  const file = join(output, log + ".log");
  console.log("Running", log, "·", file);
  const fd = openSync(file, "wx", 0o600);
  try {
    const result = spawnSync(command, args, { env, stdio: ["ignore", fd, fd] });
    if (result.status !== 0 || result.error) throw new Error("Check failed. Inspect " + file);
  } finally {
    closeSync(fd);
  }
  return stripVTControlCharacters(readFileSync(file, "utf8"));
}
// Require the pinned runners to account for every test before sealing the logs.
const checks = run("checks", "npm", "run", "check");
const count = checks.match(/^ℹ tests (\d+)$/m)?.[1];
if (!Number(count) || count !== checks.match(/^ℹ pass (\d+)$/m)?.[1] ||
    !["fail", "skipped", "cancelled", "todo"].every(key => checks.includes("ℹ " + key + " 0\n"))) {
  throw new Error("Incomplete Node checks. Inspect checks.log");
}
const web = run("browser", "npm", "run", "test:web", "--", "--workers=2");
const cases = web.match(/^Running (\d+) tests? using /m)?.[1];
if (!Number(cases) || cases !== web.match(/^\s*(\d+) passed \(/m)?.[1]) {
  throw new Error("Incomplete browser checks. Inspect browser.log");
}
run("self", "npm", "run", "test:self", "--", join(output, "self"));
run("package", "npm", "run", "test:package");
if (flags.length) run("names", process.execPath, "tools/boundaries.ts", ...flags);
run("archive", "npm", "pack", "./dist", "--offline", "--ignore-scripts", "--pack-destination", output);
if (!isDeepStrictEqual(snapshotInputs(), inputs)) throw new Error("Project changed during qualification. Rerun on stable sources.");
const files = [join(output, "candidate.json"), join(output, "hecue-" + version + ".tgz"),
  ...qualificationFiles(output, values.reserved)];
for (const action of ["create", "verify"]) {
  const result = spawnSync(process.execPath, ["tools/candidate.mjs", action, ...files, ...flags], { env, stdio: "inherit" });
  if (result.status !== 0 || result.error) throw new Error("Candidate " + action + " failed.");
}
console.log("Local checks complete. No publication or release approval.");
