import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifest } from "../tools/host/workspace.ts";
import { judgeModule, observeModule } from "../tools/project/node.ts";

const entry = "sum.cjs";
const visible = { id: "sum", kind: "module" as const, entry, exportName: "default",
  expectation: "Return the sum.", arguments: "[2,3]", result: "5" };
const probes = [
  { id: "signed", arguments: "[-3,5]", result: "2" },
  { id: "identity", arguments: "[9,0]", result: "9" },
];

// The independent checks receive only the opaque folder and frozen cases.
async function observe(packet: string, seal: string) {
  expect(readdirSync(packet)).toEqual([entry]);
  const build = manifest(packet), checks = [];
  for (const probe of probes) {
    const check = { ...visible, ...probe };
    const reading = await observeModule(check, packet, AbortSignal.timeout(7000), build);
    checks.push({ id: check.id, pass: judgeModule(check, reading) });
  }
  return { build, seal, checks };
}

test("offline delivery must reproduce before blinded scoring can distinguish a real fix from a constant", async () => {
  test.setTimeout(120_000);
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  const dir = mkdtempSync(join(tmpdir(), "hecue-blind-delivery-"));
  const original = join(dir, "original"), spec = join(dir, "spec.json");
  const goal = join(dir, "goal.txt"), rubric = join(dir, "rubric.json");
  const request = "Add the two numbers.";
  function execute(...args: string[]) {
    return spawnSync(process.execPath, ["tools/cli.ts", ...args], { encoding: "utf8", timeout: 25_000,
      env: { ...process.env, HECUE_HOME: join(dir, "tasks") } });
  }
  function run(...args: string[]) {
    const result = execute(...args);
    expect(result.status, result.error?.message ?? result.stderr).toBe(0);
    return JSON.parse(result.stdout);
  }
  function prepare(root: string, expression: string) {
    mkdirSync(root);
    writeFileSync(join(root, entry), "module.exports = (a, b) => " + expression + ";\n");
  }
  try {
    prepare(original, "a - b");
    writeFileSync(goal, request + "\n");
    writeFileSync(rubric, JSON.stringify(probes));
    writeFileSync(spec, JSON.stringify({ projectId: "math", request, files: [entry], writable: [entry],
      share: [], checks: [visible] }));
    for (const [task, expression, status, passed] of [
      ["correct", "a + b", "passed", 2], ["constant", "5", "rejected", 0],
    ] as const) {
      const study = join(dir, task), delivery = join(dir, task + "-delivery"), proposal = join(dir, task + "-patch");
      const sealed = run("blind", "seal", study, original, goal, rubric, "2", "--approve");
      prepare(proposal, expression);
      run("project", task, original, spec);
      run("approve", task);
      run("dispatch", task, "--run", "--proposal", proposal);
      const receipt = run("deliver", task, delivery, "--approve");
      expect(receipt).toMatchObject({ status: "passed", modelCalls: 0, buildId: manifest(proposal) });
      const pack = ["blind", "pack", study, delivery, "--approve"];
      if (task === "correct") {
        const file = join(delivery, "receipt.json"), bytes = readFileSync(file);
        const modified = JSON.parse(bytes.toString("utf8"));
        modified.results[0].fresh[0].outcome = modified.results.at(-1).fresh[0].outcome;
        expect(modified.results).not.toEqual(receipt.results);
        writeFileSync(file, JSON.stringify(modified));
        expect(execute(...pack).stderr).toContain("Replay build drift");
        writeFileSync(file, bytes);
        const observed = join(delivery, "reproduced", "evidence-0", "sum.json"), prior = readFileSync(observed);
        writeFileSync(observed, "{}");
        expect(execute(...pack).stderr).toContain("Replay evidence changed");
        writeFileSync(observed, prior);
      }
      const packed = run(...pack);
      expect(packed).toEqual({ packetIds: expect.any(Array), total: 2, seal: sealed.seal, releaseApproved: false });
      expect(new Set(packed.packetIds).size).toBe(2);
      for (const [index, id] of packed.packetIds.entries()) {
        const score = await observe(join(study, "packets", id), packed.seal);
        const path = join(study, "scores", id + ".json");
        if (index === 1) {
          score.checks.reverse();
          writeFileSync(path, JSON.stringify({ ...score, checks: [score.checks[0], { id: "unrelated", pass: true }] }));
          expect(execute("blind", "lock", study).stderr).toContain("Different checks");
        }
        writeFileSync(path, JSON.stringify(score));
      }
      const locked = run("blind", "lock", study);
      expect(locked).toEqual({ locked: true, packets: 2, commitment: expect.any(String), releaseApproved: false });
      expect(run("blind", "report", study)).toMatchObject({
        status, seal: sealed.seal, commitment: locked.commitment, humanAcceptance: "pending", releaseApproved: false,
        baseline: { build: manifest(original), passed: 1, total: 2, accepted: false },
        revised: { build: receipt.buildId, passed, total: 2, accepted: status === "passed" },
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
