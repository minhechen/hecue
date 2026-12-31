import { expect, test } from "@playwright/test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NodeCheck } from "@hecue/contracts";
import { manifest } from "../tools/host/workspace.ts";
import { judgeNode, observeNode } from "../tools/project/node.ts";

test("offline Node cases run a nested entry with literal arguments and read-only imports", async () => {
  test.skip(process.platform !== "darwin", "Native project isolation requires macOS");
  const root = mkdtempSync(join(tmpdir(), "hecue-node-cli-"));
  try {
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "format.mjs"), "export const format = text => text.toUpperCase()");
    writeFileSync(join(root, "bin", "format.mjs"), `
      import { readFileSync } from "node:fs";
      import { format } from "../format.mjs";
      if (process.permission.has("fs.write", process.cwd()) || process.permission.has("child") ||
          process.permission.has("worker")) throw Error("Unexpected permission");
      const input = readFileSync(0, "utf8");
      if (!input) { console.error("No input"); process.exitCode = 2; }
      else console.log(process.argv[2], format(input));
    `);
    const digest = manifest(root);
    const check: NodeCheck = {
      kind: "node", id: "format", expectation: "Uppercase text after a prefix.",
      entry: "bin/format.mjs", args: ["--prefix $HOME *"], stdin: "café",
      stdout: "--prefix $HOME * CAFÉ\n", stderr: "", exitCode: 0,
    };
    const signal = new AbortController().signal;
    const observation = await observeNode(check, root, signal, digest);
    expect(observation).toEqual({ stdout: check.stdout, stderr: "", exitCode: 0 });
    expect(judgeNode(check, observation)).toBe(true);
    const missing = { ...check, stdin: "", stdout: "", stderr: "No input\n", exitCode: 2 };
    const failure = await observeNode(missing, root, signal, digest);
    expect(judgeNode(check, failure)).toBe(false);
    expect(judgeNode(missing, failure)).toBe(true);
    expect(manifest(root)).toBe(digest);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
