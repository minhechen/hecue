import { expect, test } from "@playwright/test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { experience } from "../tools/experience-study.ts";
import { sha } from "../tools/runtime/evidence.ts";

test("a blinded rehearsal pins two Web preflights, binds the downloaded bytes and cannot establish participant success", async () => {
  test.setTimeout(120_000);
  const tmp = mkdtempSync(join(tmpdir(), "hecue-first-use-"));
  try {
    const original = join(tmp, "before"), revised = join(tmp, "after"), study = join(tmp, "study");
    const config = join(tmp, "protocol.json"), form = join(tmp, "session.json");
    const correct = join(tmp, "ledger.csv"), wrong = join(tmp, "partial.csv");
    writeFileSync(correct, "Item,Amount\nTea,2\n");
    writeFileSync(wrong, "Item,Amount\n");
    for (const source of [original, revised]) {
      mkdirSync(source);
      writeFileSync(join(source, "index.html"), '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<button id="save" style="width:180px;height:64px">' + (source === original ? "Save" : "Save ledger") + '</button>' +
        '<p id="status">Ready</p><script>document.querySelector("#save").onclick=()=>{const a=document.createElement("a");' +
        'a.download="ledger.csv";a.href="data:text/csv,Item%2CAmount%0ATea%2C2%0A";a.click();' +
        'document.querySelector("#status").textContent="Saved";}</script>');
    }
    const template = await experience(["template"]);
    const start = ["start", study, config, original, revised, "--approve"];
    const run = (verb: string, ...args: string[]) => experience([verb, study, ...args]);
    writeFileSync(config, JSON.stringify({ ...template, mode: "participant" }));
    await expect(experience(start)).rejects.toThrow(/calibration/);
    writeFileSync(config, JSON.stringify({ ...template, prompt: "Choose an available option.", checks: [{
      id: "target", kind: "web", entry: "index.html", expectation: "The inactive button should stay unavailable.",
      actions: [{ action: "probeClick", selector: "#save" }], assertion: { selector: "#status", property: "text", equals: "Ready" },
    }] }));
    await expect(experience(start)).rejects.toThrow(/ordinary first-use journey/);
    writeFileSync(config, JSON.stringify(template));
    await expect(experience(start.slice(0, -1))).rejects.toThrow(/approve/);
    const same = join(tmp, "mode-only");
    mkdirSync(same);
    writeFileSync(join(same, "index.html"), readFileSync(join(original, "index.html")));
    chmodSync(join(same, "index.html"), 0o755);
    await expect(experience(["start", join(tmp, "bad-pair"), config, original, same, "--approve"]))
      .rejects.toThrow(/identical content/);
    expect(await experience(start)).toMatchObject({ mode: "rehearsal", preflight: "passed", decision: "pending", assigned: 0 });
    await expect(run("assign", sha("one"), "--consent")).rejects.toThrow(/Simulate/);
    const first = await run("assign", sha("one"), "--simulate");
    expect(first).toEqual(await run("form"));
    expect(first).toMatchObject({ slot: 1, fileRequired: true, viewport: { width: 390, height: 844 } });
    expect(first).not.toHaveProperty("buildId");
    const filled = { ...first, firstAction: "target", wrongSelections: 0, elapsedMs: 13000,
      assisted: false, stop: "declared", verification: "correct", proof: sha("redacted") };
    writeFileSync(form, JSON.stringify(filled));
    await expect(run("record", form)).rejects.toThrow(/output file/);
    expect(await run("record", form, wrong)).toMatchObject({ valid: 1, decision: "pending" });
    await expect(run("record", form, correct)).rejects.toThrow(/open/);
    await expect(run("assign", sha("one"), "--simulate")).rejects.toThrow(/fresh/);
    await expect(run("design")).rejects.toThrow(/ten/);
    const second = await run("assign", sha("two"), "--simulate");
    const checkpoint = join(study, "checkpoint.json");
    const previous = readFileSync(checkpoint);
    writeFileSync(form, JSON.stringify({ ...filled, ...second, firstAction: "target", wrongSelections: 0,
      elapsedMs: 12000, assisted: false, stop: "declared", verification: "correct", proof: sha("another") }));
    expect(await run("record", form, correct)).toMatchObject({ valid: 2, decision: "pending" });
    const latest = readFileSync(checkpoint);
    const last = join(study, "records", "4.json");
    const lastRecord = readFileSync(last);
    expect(JSON.parse(latest.toString())).toEqual({ count: 4, head: JSON.parse(lastRecord.toString()).head });
    rmSync(last);
    await expect(run("form")).rejects.toThrow(/checkpoint/);
    await expect(run("record", form, wrong)).rejects.toThrow(/checkpoint/);
    await expect(run("report")).rejects.toThrow(/checkpoint/);
    writeFileSync(last, lastRecord);
    // A stale checkpoint, an altered head and an interrupted replacement each block replay.
    writeFileSync(checkpoint, previous);
    await expect(run("assign", sha("three"), "--simulate")).rejects.toThrow(/checkpoint/);
    writeFileSync(checkpoint, JSON.stringify({ count: 4, head: sha("incorrect") }));
    await expect(run("report")).rejects.toThrow(/checkpoint/);
    writeFileSync(checkpoint, latest);
    writeFileSync(join(study, "checkpoint.next"), latest);
    await expect(run("report")).rejects.toThrow(/checkpoint/);
    rmSync(join(study, "checkpoint.next"));
    expect(await run("report")).toMatchObject({ valid: 2, decision: "pending" });
    const event = join(study, "records", "2.json");
    const bytes = readFileSync(event);
    const changed = JSON.parse(bytes.toString());
    changed.event.saved = sha(readFileSync(correct));
    writeFileSync(event, JSON.stringify(changed));
    await expect(run("report")).rejects.toThrow(/inconsistent/);
    writeFileSync(event, bytes);
    const home = join(study, "packets");
    const packet = readdirSync(home)[0]!;
    const metadata = join(home, packet, "input", ".git");
    writeFileSync(metadata, "Unexpected metadata");
    await expect(run("report")).rejects.toThrow(/changed/);
    rmSync(metadata);
    writeFileSync(join(home, packet, "input", "index.html"), "changed");
    await expect(run("report")).rejects.toThrow(/preflight|changed/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
