import { expect, test } from "@playwright/test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser } from "playwright";
import { parseProject, type WebCheck } from "@hecue/contracts";
import { launchObserver } from "../tools/web/context.ts";
import { judgeWeb, observeWeb } from "../tools/project/browser.ts";

let browser: Browser;
test.beforeAll(async () => { browser = await launchObserver(); });
test.afterAll(async () => { await browser?.close(); });

async function play(html: string, actions: WebCheck["actions"], equals: string,
                    target: Pick<WebCheck["assertion"], "selector" | "property"> = { selector: "output", property: "text" }, controls = false) {
  const entry = "index.html";
  const check: WebCheck = {
    id: "notes", kind: "web", entry, width: 390, height: 844,
    expectation: "Show the result of this interaction on the notes page.",
    actions, assertion: { ...target, equals },
  };
  parseProject({ projectId: "notes", request: check.expectation, files: [entry], writable: [entry],
    share: [], checks: [check] });
  const root = mkdtempSync(join(tmpdir(), "hecue-interaction-"));
  try {
    writeFileSync(join(root, entry), "<!doctype html>" + html);
    const reading = await observeWeb(browser, check, root, [entry], join(root, "capture.png"),
      new AbortController().signal, undefined, undefined, "legacy", undefined, controls);
    expect(reading).toMatchObject({ errors: 0, blockedRequests: 0 });
    return { ...reading, passed: judgeWeb(check, reading) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("a delayed write is observed before reloading and the saved result is read independently", async () => {
  const page = `<input><button>Save</button><p>Ready</p><output></output>
    <script>
      const input = document.querySelector("input");
      document.querySelector("output").textContent = localStorage.note || "No record";
      document.querySelector("button").onclick = () => {
        setTimeout(() => {
          localStorage.note = input.value;
          document.querySelector("p").textContent = "Saved";
        }, 240);
      };
    </script>`;
  const steps: WebCheck["actions"] = [
    { action: "fill", selector: "input", value: "Book rail" },
    { action: "click", selector: "button" },
    { action: "waitForText", selector: "p", value: "Saved" },
    { action: "reload" },
  ];
  expect(await play(page, steps, "Book rail")).toMatchObject({ passed: true, completed: 4 });
  const noWrite = page.replace("localStorage.note = input.value;", "");
  expect(await play(noWrite, steps, "Book rail")).toMatchObject({ passed: false, completed: 4, actual: "No record" });
});

test("a covered or fleeting acknowledgement stops the journey before a misleading final result", async () => {
  const steps: WebCheck["actions"] = [
    { action: "waitForText", selector: "p", value: "Saved" }, { action: "reload" },
  ];
  for (const extra of [
    '<aside style="position:fixed;inset:0;background:white">Unable to save</aside>',
    '<script>requestAnimationFrame(() => document.querySelector("p").textContent = "Saving")</script>',
  ]) {
    expect(await play("<p>Saved</p><output>Done</output>" + extra, steps, "Done"))
      .toMatchObject({ passed: false, failure: "action", completed: 0, actual: null });
  }
});

test("an exact accessible button name selects the intended row and rejects an ambiguous scope", async () => {
  const page = `<main>
    <article><button onclick="show('First')">Edit</button></article>
    <article id="second"><button onclick="show('Details')">Edit details</button>
      <button aria-label="Edit" onclick="show('Second')">Pencil</button></article>
    </main><output>Ready</output>
    <script>function show(text) { document.querySelector("output").textContent = text; }</script>`;
  const edit = { action: "clickButton", selector: "#second", name: "Edit" } as const;
  expect(await play(page, [edit], "Second")).toMatchObject({ passed: true, completed: 1 });
  expect(await play(page, [{ ...edit, selector: "main" }], "First"))
    .toMatchObject({ passed: false, failure: "action", completed: 0 });
});

test("double click and keyboard input dispatch real browser interactions", async () => {
  const page = `<h2>Trip</h2><input hidden><button>Confirm</button><output>Ready</output>
    <script>
      const input = document.querySelector("input");
      const result = document.querySelector("output");
      const button = document.querySelector("button");
      const events = [];
      document.querySelector("h2").ondblclick = () => { input.hidden = false; };
      input.onkeydown = event => { if (event.isTrusted) events.push(event.key); };
      button.onfocus = () => events.push("Focus");
      button.onclick = () => { result.textContent = events.join(" / ") + " / " + input.value; };
    </script>`;
  const steps: WebCheck["actions"] = [
    { action: "doubleClick", selector: "h2" },
    { action: "fill", selector: "input", value: "Train" },
    { action: "press", selector: "input", key: "Enter" },
    { action: "press", selector: "input", key: "Escape" },
    { action: "press", selector: "input", key: "Tab" },
    { action: "press", selector: "button", key: "Space" },
  ];
  const expected = "Enter / Escape / Tab / Focus / Train";
  expect(await play(page, steps, expected)).toMatchObject({ passed: true, completed: steps.length });
  expect(await play(page, [{ action: "click", selector: "h2" }, ...steps.slice(1)], expected))
    .toMatchObject({ passed: false, failure: "action", completed: 1 });
});

test("a key intended for an unavailable field cannot activate the previously focused field", async () => {
  const steps: WebCheck["actions"] = [
    { action: "fill", selector: "#first", value: "Not submitted" },
    { action: "press", selector: "#second", key: "Enter" },
  ];
  for (const unavailable of ["hidden", "disabled"]) {
    const page = `<input id="first"><input id="second" ${unavailable}><output>Ready</output>
      <script>
        document.querySelector("#first").onkeydown = () => {
          document.querySelector("output").textContent = "Submitted";
        };
      </script>`;
    expect(await play(page, steps, "Submitted")).toMatchObject({ passed: false, failure: "action", completed: 1 });
  }
});

test("checkbox readings follow live native state and cannot be satisfied by a label", async () => {
  const page = '<label><input type="checkbox" checked> Finished</label>';
  const target = { selector: "input", property: "checked" } as const;
  expect(await play(page, [], "true", target)).toMatchObject({ passed: true, actual: "true" });
  expect(await play(page, [{ action: "click", selector: "input" }], "false", target))
    .toMatchObject({ passed: true, actual: "false" });
  expect(await play('<input value="true">', [], "true", target))
    .toMatchObject({ passed: false, failure: "assertion", actual: null });
});

test("focus follows Tab to the next input and leaves the previous input", async () => {
  const page = '<input id="title"><input id="body">';
  const steps: WebCheck["actions"] = [{ action: "press", selector: "#title", key: "Tab" }];
  for (const [selector, expected] of [["#title", "false"], ["#body", "true"]] as const) {
    expect(await play(page, steps, expected, { selector, property: "focused" }))
      .toMatchObject({ passed: true, actual: expected });
  }
});

test("horizontal fit accounts for both clipped content and page overflow", async () => {
  const target = { selector: "article", property: "fits" } as const;
  const normal = "<article>Book tickets</article>";
  const clipped = '<article style="width:100px;overflow:hidden"><p style="width:220px">Book tickets</p></article>';
  const overflowing = normal + '<aside style="width:800px">Other notes</aside>';
  expect(await play(normal, [], "true", target)).toMatchObject({ passed: true, actual: "true" });
  for (const page of [clipped, overflowing]) {
    expect(await play(page, [], "false", target)).toMatchObject({ passed: true, actual: "false" });
  }
});

test("a single-line input can scroll its own long value without overflowing the screen", async () => {
  const target = { selector: "input", property: "fits" } as const;
  const steps: WebCheck["actions"] = [{ action: "fill", selector: "input", value: "Train tickets ".repeat(24) }];
  expect(await play('<input type="text" style="width:720px">', steps, "false", target))
    .toMatchObject({ passed: true, actual: "false" });
  expect(await play('<input type="text" style="width:220px">', steps, "true", target))
    .toMatchObject({ passed: true, actual: "true" });
});

test("a transparent navigation layer leaves the count readable but an opaque layer obscures it", async () => {
  const page = `<footer style="position:relative;line-height:32px">
    <span id="count"><strong>2</strong> items left</span>
    <nav style="position:absolute;inset:0;text-align:right;background:transparent"><a href="#all">All</a></nav>
  </footer>`;
  const target = { selector: "#count", property: "text" } as const;
  expect(await play(page.replace("background:transparent", "background:white"), [], "2 items left", target))
    .toMatchObject({ passed: false, failure: "assertion", actual: null });
  expect(await play(page, [], "2 items left", target))
    .toMatchObject({ passed: true, actual: "2 items left" });
});

test("a stable acknowledgement below the fold can be reached by ordinary scrolling", async () => {
  const page = '<main style="height:1200px"></main><p>Saved</p><output>Available</output>';
  expect(await play(page, [{ action: "waitForText", selector: "p", value: "Saved" }], "Available"))
    .toMatchObject({ passed: true, completed: 1 });
});

test("touch target measurements include spacing, dimensions, wrapping and an empty scope", async () => {
  const target = { selector: "main", property: "touchTargets" } as const;
  const page = `<style>main {display:flex;gap:8px} button {width:44px;height:44px}</style>
    <main><button>Edit</button><button>Del</button><button hidden>Cancel</button></main>`;
  for (const html of [page, page.replace("gap:", "flex-direction:column;gap:")]) {
    expect(await play(html, [], "true", target)).toMatchObject({ passed: true, actual: "true" });
  }
  for (const html of [page.replace("8px", "7px"), page.replace("height:44px", "height:43px")]) {
    expect(await play(html, [], "false", target)).toMatchObject({ passed: true, actual: "false" });
  }
  expect(await play("<main>Empty<button hidden>Add</button></main>", [], "true", target))
    .toMatchObject({ passed: false, failure: "assertion", actual: null });
});

test("nested scroll containers can reveal a saved message below their own fold", async () => {
  const page = '<div style="height:96px;overflow:auto"><div style="height:240px"></div><output>Saved</output></div>';
  expect(await play(page, [], "Saved")).toMatchObject({ passed: true, actual: "Saved" });
});

test("clipped messages cannot be revealed by scrolling a non-scrollable ancestor", async () => {
  for (const overflow of ["hidden", "clip"]) {
    const page = `<div style="height:96px;overflow:${overflow}"><div style="height:1000px"></div><output>Saved</output></div>`;
    expect.soft(await play(page, [], "Saved"), overflow).toMatchObject({ passed: false, failure: "assertion" });
  }
});

test("covered and clipped buttons do not qualify as usable touch targets", async () => {
  const target = { selector: "main", property: "touchTargets" } as const;
  const button = '<button style="width:52px;height:48px">Save</button>';
  const covered = `<main>${button}</main><aside style="position:fixed;inset:0;background:white"></aside>`;
  const clipped = `<main style="overflow:hidden;height:14px">${button}</main>`;
  for (const page of [covered, clipped]) {
    expect.soft(await play(page, [], "true", target), page).toMatchObject({ passed: false });
  }
});

test("zero-alpha text cannot confirm the saved state", async () => {
  expect(await play('<output style="color:transparent">Saved</output>', [], "Saved"))
    .toMatchObject({ passed: false, failure: "assertion" });
});

test("a pointer-transparent opaque overlay still hides the message", async () => {
  const page = '<output>Saved</output><aside style="position:fixed;inset:0;background:white;pointer-events:none"></aside>';
  expect(await play(page, [], "Saved")).toMatchObject({ passed: false, failure: "assertion" });
});

test("a partially covered text run cannot confirm a hidden order number", async () => {
  const page = `<output style="font:16px monospace">Order number 9501893</output>
    <aside style="position:fixed;inset:0 0 0 58px;background:white"></aside>`;
  expect(await play(page, [], "Order number 9501893")).toMatchObject({ passed: false, failure: "assertion" });
});

test("a native button wait requires one visible match with both the accessible name and rendered text", async () => {
  const wait = [{ action: "waitForText" as const, selector: "button", value: "Recover" }];
  const sample = (extra: string, controls: boolean) =>
    play("<button>Save</button><button hidden>Cancel</button>" + extra + "<output>Ready</output>",
      wait, "Ready", undefined, controls);
  expect((await sample("<button>Recover</button>", true)).passed).toBe(true);
  for (const invalid of ["<button>Recover</button><button>Recover</button>",
    '<button aria-label="Recover">Something else</button>', '<button aria-label="Other">Recover</button>']) {
    expect((await sample(invalid, true)).passed).toBe(false);
  }
  expect((await sample("<button>Recover</button>", false)).passed).toBe(false);
});

test("a requested action can be ready after the application hides its empty collection", async () => {
  const target = { selector: "body", property: "buttonReady" } as const;
  const read = (content: string) => play("<main hidden><ul></ul></main>" + content, [], "Recover", target);
  const ready = await read('<button>Save</button><button onclick="throw Error()">Recover</button>');
  expect(ready.passed).toBe(true);
  expect(ready.actual).toBe("Recover");
  const disabled = await read('<button disabled>Recover</button>');
  expect(disabled).toMatchObject({ actual: "Recover", buttonDisabled: true, failure: null, passed: false });
  for (const invalid of ['<button aria-disabled="true">Recover</button>', '<button hidden>Recover</button>',
    '<button aria-label="Recover">Forget</button>', '<button>Recover</button><button>Recover</button>',
    '<button style="opacity:0">Recover</button>', '<span>Recover</span>']) {
    expect((await read(invalid)).passed).toBe(false);
  }
});

test("select uses a unique available native value, dispatches change and survives reload", async () => {
  const select = [{ action: "select", selector: "#movie", value: "12" }] as const;
  const page = (options: string, attrs = "") =>
    '<select id="movie" ' + attrs + '><option value="10">12</option>' + options + '</select>' +
    '<output>12</output><script>movie.onchange=()=>localStorage.setItem("movie",movie.value);' +
    'movie.value=localStorage.getItem("movie")||"10";document.querySelector("output").textContent=movie.value</script>';
  const valid = '<option value="12">Other movie</option>';
  expect((await play(page(valid), [...select, { action: "reload" }], "12")).passed).toBe(true);
  expect((await play(page(valid), [...select], "12", { selector: "#movie", property: "value" })).passed).toBe(true);
  for (const html of [page(""), page(valid + valid), page(valid, "multiple"), page(valid, "inert"),
    page('<option hidden value="12">Unavailable</option>'),
    page('<optgroup style="display:none">' + valid + '</optgroup>'),
    page('<option aria-disabled="true" value="12">Unavailable</option>'),
    page('<option style="visibility:hidden" value="12">Unavailable</option>'), page('<optgroup disabled>' + valid + '</optgroup>')]) {
    expect((await play(html, [...select], "10")).passed).toBe(false);
  }
});

test("an unavailable choice can resist a physical pointer without making ordinary clicks pass", async () => {
  const action = { action: "probeClick", selector: "#taken" } as const;
  const page = (attrs: string) => '<output>8</output><button id="taken" ' + attrs +
    ' onclick="document.querySelector(\'output\').textContent=16">Booked</button>';
  expect((await play(page("disabled"), [action], "8")).passed).toBe(true);
  expect((await play(page("disabled"), [{ ...action, action: "click" }], "8")).passed).toBe(false);
  expect((await play(page('aria-disabled="true"'), [action], "8")).passed).toBe(false);
  expect((await play(page(""), [action], "8")).actual).toBe("16");
  for (const html of [page('style="opacity:0"'), page("disabled") + '<div style="position:fixed;inset:0"></div>']) {
    expect((await play(html, [action], "8")).passed).toBe(false);
  }
});
