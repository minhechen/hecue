import { expect, test } from "@playwright/test";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProject } from "../tools/project/plan.ts";
import { dispatch } from "../tools/runtime/dispatch.ts";
import { append, load } from "../tools/runtime/journal.ts";
import { perform } from "../tools/runtime/run.ts";

test("a corrected project handoff can run immediately after a rejected copy without consuming a repair", async () => {
  test.skip(process.platform !== "darwin", "Native module isolation requires macOS");
  const home = mkdtempSync(join(tmpdir(), "hecue-handoff-"));
  try {
    const root = join(home, "sum");
    const entry = "lib/sum.cjs";
    function project(name: string, op: string) {
      const dir = join(home, name);
      mkdirSync(join(dir, "lib"), { recursive: true });
      writeFileSync(join(dir, entry), "module.exports = (a, b) => a " + op + " b;");
      chmodSync(join(dir, entry), 0o644);
      writeFileSync(join(dir, "note.txt"), "Keep this file.");
      return dir;
    }
    const original = project("original", "-");
    const proposal = project("proposal", "+");
    const plan = await createProject(home, "sum", original, {
      projectId: "numbers", request: "Add two numbers.", files: [entry, "note.txt"], writable: [entry], share: [],
      checks: [{ id: "add", kind: "module", entry, exportName: "default", arguments: "[3,4]", result: "7",
        expectation: "Return the sum." }],
    });
    const granted = await append(root, plan, { type: "approved", grant: "local", expires: Date.now() + 120000 });
    const baseline = await perform(root, granted);
    const repair = () => dispatch(root, baseline, ["--action", "repair", "--run", "--proposal", proposal]);
    await expect(dispatch(root, baseline, ["--run", "--proposal", original])).rejects.toThrow(/no change/);
    const file = join(proposal, entry);
    chmodSync(file, 0o600);
    await expect(repair()).rejects.toThrow(/lib\/sum\.cjs.*0644.*0600/);
    expect(lstatSync(file).mode & 0o777).toBe(0o600);
    chmodSync(file, 0o644);
    const extra = join(proposal, "lib/extra.cjs");
    writeFileSync(extra, "unexpected");
    await expect(repair()).rejects.toThrow(/lib\/extra\.cjs/);
    rmSync(extra);
    const note = join(proposal, "note.txt");
    writeFileSync(note, "edited");
    await expect(perform(root, baseline, { kind: "handoff", directory: proposal })).rejects.toThrow(/note\.txt/);
    rmSync(note);
    await expect(repair()).rejects.toThrow(/note\.txt/);
    symlinkSync(join(original, "note.txt"), note);
    await expect(repair()).rejects.toThrow(/link/);
    rmSync(note);
    writeFileSync(note, "Keep this file.");
    expect(await load(root)).toEqual(baseline);
    const result = await repair();
    expect(result.attempts.map(a => a.kind)).toEqual(["candidate"]);
    expect(result.outcome.status).toBe("passed");
    expect(result.outcome.improved).toEqual(["add"]);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
