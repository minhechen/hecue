(() => {
  "use strict";

  const copy = {
    demo: ["Interactive demo", "交互演示"],
    lang: ["中文", "English"],
    title: ["Did the fix work?", "这次真的修好了吗？"],
    subtitle: ["A coding agent changed the download button. Check what it actually saves.",
      "AI 改了下载按钮。看看用户最终拿到的文件是否正确。"],
    scenario: ["Scenario", "测试场景"],
    settings: ["01 · Lost settings", "01 · 设置丢失"],
    preview: ["02 · Wrong size", "02 · 尺寸不对"],
    winter: ["03 · Wrong poster", "03 · 海报拿错了"],
    duplicate: ["04 · Duplicate files", "04 · 重试时重复保存"],
    settingsHero: ["It says “Saved.” Did it stick?", "真的保存成功了吗？"],
    settingsLead: ["Your coding agent says it’s fixed. Hecue checks what survives a reload.",
      "AI 说保存功能修好了。Hecue 会模拟刷新和重新登录，核对实际保存的设置。"],
    settingsReadyTitle: ["Switch to daily emails", "把周报改为日报"],
    settingsReady: ["Daily should survive a new sign-in. A failed save should leave Weekly intact.",
      "保存成功后，重新登录仍应是日报。保存失败时，原来的周报设置应该保留。"],
    settingsTitle: ["The change disappeared", "刷新后，设置变回去了"],
    settingsFound: ["The app showed “Changes saved” but sent the old value. After signing in again, the digest was still weekly.",
      "页面提示“已保存”，实际发出的却是旧值。重新登录后，日报又变回了周报。"],
    settingsPassed: ["Daily survived a reload and a fresh sign-in. When the server rejected a save, the old schedule stayed intact.",
      "刷新、重新登录后仍是日报。模拟保存失败时，原来的周报设置也保留了下来。"],
    settingsFix: ["The save handler sent the previous setting. Send the option the visitor just selected.",
      "保存时误把旧设置发给了服务器。改成发送用户刚刚选中的值。"],
    reload: ["Reload", "刷新"],
    digest: ["Reading digest", "阅读摘要"],
    schedule: ["How often should we send your reading list?", "希望多久收到一次阅读摘要？"],
    weekly: ["Weekly", "周报"],
    daily: ["Daily", "日报"],
    save: ["Save changes", "保存设置"],
    sample: ["Sample account · No emails will be sent", "示例账户 · 不会发送邮件"],
    changesSaved: ["✓ Changes saved", "✓ 已保存"],
    saveRejected: ["Save failed. Try again.", "保存失败，请重试。"],
    reloaded: ["After reload", "刷新后"],
    signedIn: ["After sign-in", "重新登录后"],
    signed: ["Reload & sign in again", "刷新并重新登录"],
    refused: ["If saving fails", "保存失败时"],
    unchanged: ["Kept weekly", "保留周报"],
    saving: ["Checking the saved setting", "正在核对保存结果"],
    savingProgress: ["Selecting Daily, saving and reading the account again. Then testing a failed save separately.",
      "选择日报并保存，再读取账户设置。随后用独立的示例账户测试保存失败的情况。"],
    readEvidence: ["Select a check to see the request and saved values.", "点击检查项，查看请求和实际保存的值。"],
    selection: ["Selected", "用户选择"],
    persisted: ["Stored value", "实际保存"],
    control: ["Other account", "对照账户"],
    settingsHow: ["Try changing the schedule, saving and reloading the sample app. Select “Run checks” to switch a fresh sample account from weekly to daily and test a rejected save on a separate copy.",
      "你可以手动选择日报，保存后点击刷新。点击“运行检查”会在全新的示例账户上执行相同操作，并独立测试保存被拒绝的情况。"],
    simulated: ["The demo simulates the server, reload and sign-in in browser memory. The full Hecue example runs the app in Chromium and opens a fresh browser session.",
      "网页在浏览器内存中模拟服务器、刷新和登录。完整 Hecue 示例会在 Chromium 中运行应用并打开新的浏览器会话。"],
    settingsSource: ["See the full settings test", "查看完整设置测试"],
    archive: ["Print archive", "海报档案馆"],
    zoom: ["View the reference poster", "放大查看原始海报"],
    showFile: ["Enlarge the saved poster", "放大查看实际文件"],
    savedPoster: ["Retry result", "重试结果"],
    saveCopy: ["Save a copy", "保存一份"],
    winterPrint: ["Winter Exhibition", "冬季展览"],
    download: ["Download original", "下载原图"],
    started: ["Download started", "已发起下载"],
    verification: ["Hecue checks", "Hecue 验证"],
    reset: ["Reset", "重置"],
    readyTitle: ["Get the original poster", "下载原始海报"],
    ready: ["Save one 1600 × 2400 summer poster on a direct download or a retry.",
      "直接下载或失败后重试，都应该只保存一份 1600 × 2400 的夏季海报原图。"],
    previewTitle: ["Right name, wrong size", "文件名对了，尺寸却不对"],
    previewFound: ["The download saved a 320 × 480 preview. It looks like the original and has the same filename.",
      "两次拿到的都是 320 × 480 的预览图。它与原图看起来一样，文件名也相同。"],
    winterTitle: ["Right size, wrong poster", "尺寸对了，海报却拿错了"],
    winterFound: ["The name and dimensions match, but the file contains the winter poster instead of the summer print.",
      "文件名和尺寸都正确。比对文件内容后发现，实际下载的是冬季海报。"],
    duplicateTitle: ["The retry saved two copies", "重试时多存了一份"],
    duplicateFound: ["The first check passed. After a simulated 503 error, one retry created two identical files.",
      "直接下载没有问题。模拟服务器返回 503 错误后，重试一次却保存了两份相同的文件。"],
    passedTitle: ["Both checks passed", "两项检查都通过了"],
    passed: ["Both tests saved one original. Select a check to compare the files before and after.",
      "两次测试都只保存了一份与原图完全相同的文件。点击检查项可对比修复前后的文件。"],
    direct: ["Direct download", "直接下载"],
    retry: ["Retry after failure", "失败后重试"],
    idle: ["Not run", "未运行"],
    running: ["Checking…", "检查中…"],
    ok: ["Passed", "通过"],
    fail: ["Failed", "未通过"],
    wrong: ["Winter poster", "冬季海报"],
    double: ["2 files", "两份文件"],
    run: ["Run checks", "运行检查"],
    rerun: ["Apply fix & retest", "应用修复并复测"],
    next: ["Next scenario", "下一个场景"],
    first: ["Back to scenario 1", "返回场景 1"],
    fix: ["View fix", "查看修复"],
    apply: ["Testing sample fix…", "正在复测示例修复…"],
    checking: ["Checking the saved files", "正在核对保存的文件"],
    progress: ["Comparing the SVG data and simulating a failed request followed by a retry.",
      "正在比对 SVG 文件内容，并模拟一次请求失败后的重试。"],
    local: ["Runs in your browser. No installation or API key.", "在浏览器内运行，无需安装或 API 密钥。"],
    inspect: ["Select a check to inspect the files and requests.", "点击上方检查项，查看文件和请求记录。"],
    pending: ["Still pending · First-time use and visual review", "仍待人工确认 · 首次使用体验与视觉设计"],
    noSave: ["Checks use in-memory files. Only download links save to disk.", "检查在内存中完成。只有点击下载链接才会保存文件。"],
    about: ["How this demo works", "演示原理"],
    cli: ["Run the full example locally", "在本地运行完整示例"],
    close: ["Close", "关闭"],
    reference: ["Summer Exhibition", "夏季展览"],
    before: ["Before fix", "修复前"],
    after: ["After fix", "修复后"],
    saved: ["Files saved in memory", "保存在内存中的文件"],
    bytes: ["bytes", "字节"],
    match: ["Matches the original", "内容与原图一致"],
    different: ["Different from the original", "内容与原图不同"],
    expected: ["Expected", "预期"],
    actual: ["Received", "实际"],
    requests: ["Simulated requests", "模拟请求"],
    compare: ["Compare SHA-256 digests", "对比 SHA-256 摘要"],
    digestOff: ["SHA-256 is unavailable in this browser. The check compared the file bytes directly.",
      "当前浏览器无法计算 SHA-256。检查已直接逐字节比对文件。"],
    exampleFix: ["Sample fix", "示例修复"],
    previewFix: ["Request the full-size SVG when the visitor chooses Download original.",
      "点击“下载原图”时，请求原始 SVG 文件。"],
    winterFix: ["Use the selected poster’s path when requesting the original file.",
      "请求原图时使用访客所选海报对应的路径。"],
    duplicateFix: ["Save the result once. Remove the extra save call from the retry handler.",
      "重试成功后只保存一次，移除重试逻辑里多余的保存调用。"],
    fixNote: ["This demo switches to a predefined fix and reruns both checks. No model is called.",
      "演示会切换到预设的修复版本，重新运行两项检查。整个过程不调用模型。"],
    howTitle: ["What runs here", "浏览器实际做了什么"],
    how: ["This browser demo uses the SVGs from Hecue’s poster example. It simulates requests and creates files in memory. Your browser decodes each image, counts the files and compares their bytes with the original.",
      "网页使用 Hecue 海报示例中的 SVG，模拟请求并在内存中生成文件。浏览器会解码图片、统计文件数量，并将文件与原图逐字节比对。"],
    howRetry: ["The retry check starts with a simulated HTTP 503 failure. It makes one more request and expects exactly one correct file.",
      "重试检查先模拟一次 HTTP 503 错误，再请求一次，预期只得到一份正确的文件。"],
    humanTitle: ["What still needs a person", "还需要人工判断的部分"],
    human: ["Can a first-time visitor find the download unaided? Are the action and recovery states clear? Both questions stay open even when the automated checks pass.",
      "首次访问的人能否独立找到下载入口？按钮和失败后的提示是否清楚？即使自动检查通过，这两项仍需人工评估。"],
    full: ["The full Hecue CLI uses Chromium to exercise the actual page at desktop and mobile widths and records browser evidence.",
      "完整的 Hecue 命令行示例会用 Chromium 在桌面和手机宽度下操作真实页面，并记录浏览器证据。"],
    errorTitle: ["Check interrupted", "检查中断"],
    error: ["The checks could not finish. Reset the demo and try again.", "检查未完成，请重置演示后重试。"],
  };

  const $ = id => document.getElementById(id);
  const engine = window.posterDemo;
  const prefs = window.settingsDemo;
  const rows = [...$("checks").querySelectorAll("button")];
  const query = new URLSearchParams(location.search);
  const start = query.get("case");
  if ([...$("scenario").options].some(option => option.value === start)) $("scenario").value = start;
  let chinese = (query.get("lang") || navigator.language).toLowerCase().startsWith("zh");
  const t = key => copy[key][chinese ? 1 : 0];
  const dialog = $("evidence");
  const detail = $("detail");
  const referenceURL = URL.createObjectURL(engine.file("preview", true));
  let downloadURL, noticeTimer;
  let detailURLs = [];
  let generation = 0;

  // Each run owns its results. Starting over invalidates any pending image decodes.
  function initialState() {
    const service = prefs.account();
    return { scenario: $("scenario").value, before: [], after: [], busy: false, error: false,
      service, view: prefs.openView(service, false), note: "sample" };
  }
  let state = initialState();
  const settings = () => state.scenario === "settings";
  const checkName = i => (settings() ? ["signed", "refused"] : ["direct", "retry"])[i];
  const complete = () => state.after.length === 2 && state.after.every(check => check.pass);
  const lastScenario = () => $("scenario").selectedIndex === $("scenario").length - 1;
  const retryResult = () => (complete() ? state.after : state.before)[1];
  const printTitle = () => retryResult()?.requests.at(-1).path.includes("/winter/") ? "winterPrint" : "reference";

  function translate() {
    document.documentElement.lang = chinese ? "zh-CN" : "en";
    document.title = "Hecue · " + t("demo");
    for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
    for (const name of ["close", "scenario"]) $(name).setAttribute("aria-label", t(name));
    $("notice").textContent = t("started");
    render();
  }

  function updateDownload() {
    if (downloadURL) URL.revokeObjectURL(downloadURL);
    if (settings()) return;
    const result = retryResult();
    const file = result?.files[0];
    downloadURL = URL.createObjectURL(file?.blob ?? engine.file(state.scenario, false));
    $("download").href = downloadURL;
    $("print").src = file ? downloadURL : referenceURL;
    $("second").parentElement.hidden = !result || result.files.length < 2;
    if (result?.files.length > 1) $("second").src = downloadURL;
    $("notice").hidden = true;
  }

  function statusText(result) {
    if (settings()) return result.status === 503 && result.pass ? t("unchanged") : t(result.fresh);
    if (result.pass) return t("ok");
    if (result.files.length > 1) return t("double");
    const file = result.files[0];
    if (!file) return t("fail");
    if (file.width !== engine.expected.width || file.height !== engine.expected.height) return dimensions(file);
    return file.matches ? t("fail") : t("wrong");
  }

  function renderPoster() {
    const displayed = retryResult();
    $("archiveName").textContent = t(displayed ? "savedPoster" : "archive");
    $("download").querySelector("span").textContent = t(displayed ? "saveCopy" : "download");
    $("zoom").setAttribute("aria-label", t(displayed ? "showFile" : "zoom"));
    $("print").alt = t(printTitle());
    $("size").textContent = dimensions(displayed?.files[0] ?? engine.expected) +
      (displayed?.files.length > 1 ? " · " + t("double") : " px");
  }

  function showPreference(value, note) {
    $("frequency").querySelector('[value="' + value + '"]').checked = true;
    state.note = note;
    renderPreference();
  }

  function renderPreference() {
    for (const key of ["frequency", "reloadPref", "savePref"]) $(key).disabled = state.busy;
    const read = ["reloaded", "signedIn"].includes(state.note);
    $("saveNote").dataset.note = state.note;
    $("saveNote").textContent = t(state.note) + (read ? " · " + t(state.view.value) : "");
  }

  function render() {
    const { before, after, busy, error, scenario } = state;
    const fixed = complete();
    const measured = before.length === 2;
    const results = after.length || (busy && measured) ? after : before;
    const pref = settings();
    $("prefs").hidden = !pref;
    $("archive").hidden = pref;
    $("title").textContent = t(pref ? "settingsHero" : "title");
    $("subtitle").textContent = t(pref ? "settingsLead" : "subtitle");
    const source = document.querySelector("footer a");
    source.href = "https://github.com/minhechen/hecue" +
      (pref ? "/blob/main/browser/settings.spec.ts" : "#try-the-wrong-file-example");
    source.querySelector("span").textContent = t(pref ? "settingsSource" : "cli");
    if (pref) renderPreference();
    else renderPoster();
    const messages = pref ? {
      ready: ["settingsReadyTitle", "settingsReady", "local"],
      busy: ["saving", "savingProgress", "sample"],
      found: ["settingsTitle", "settingsFound", "readEvidence"],
      passed: ["passedTitle", "settingsPassed", "readEvidence"],
    } : {
      ready: ["readyTitle", "ready", "local"],
      busy: ["checking", "progress", "noSave"],
      found: [scenario + "Title", scenario + "Found", "inspect"],
      passed: ["passedTitle", "passed", "pending"],
    };
    const phase = busy ? "busy" : fixed ? "passed" : measured ? "found" : "ready";
    const [heading, summary, hint] = error ? ["errorTitle", "error", "local"] : messages[phase];
    $("verdict").textContent = t(heading);
    $("explanation").textContent = t(summary);
    $("hint").textContent = t(hint);
    for (const [i, row] of rows.entries()) {
      const result = results[i];
      const status = result ? (result.pass ? "pass" : "fail") : busy ? (i === results.length ? "running" : "idle") : "idle";
      row.dataset.status = status;
      row.disabled = !result || busy;
      row.querySelector("i use").setAttribute("href", status === "fail" ? "#cross" : "#check");
      row.querySelector(".status").textContent = result ? statusText(result) : t(status);
      row.querySelector("i + span").textContent = t(checkName(i));
      row.setAttribute("aria-label", [t(checkName(i)), result ? t(result.pass ? "ok" : "fail") : t(status),
        result && !result.pass ? statusText(result) : ""].filter(Boolean).join(" · "));
    }
    $("diff").hidden = !measured || busy;
    const action = busy ? (measured ? "apply" : "running") : fixed ? (lastScenario() ? "first" : "next") : measured ? "rerun" : "run";
    $("run").querySelector("span").textContent = t(action);
    $("run").querySelector("use").setAttribute("href", fixed ? "#arrow" : measured ? "#again" : "#start");
    $("run").setAttribute("aria-disabled", String(busy));
  }

  function reset() {
    generation++;
    state = initialState();
    if (settings()) showPreference(state.view.value, "sample");
    updateDownload();
    render();
  }

  const pause = ms => new Promise(resolve =>
    setTimeout(resolve, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms));

  async function checkSettings(id, fixed, target) {
    state.service = prefs.account();
    showPreference("daily", "sample");
    await pause(450);
    if (id !== generation) return;
    const saved = prefs.check(state.service, fixed, false);
    showPreference(saved.selected, saved.notice);
    await pause(800);
    if (id !== generation) return;
    state.view = prefs.openView(state.service, fixed);
    showPreference(saved.refreshed, "reloaded");
    target.push(saved);
    render();
    await pause(600);
    if (id !== generation) return;
    showPreference(saved.fresh, "signedIn");
    target.push(prefs.check(prefs.account(), fixed, true));
  }

  async function run() {
    if (state.busy) return;
    if (complete()) {
      $("scenario").selectedIndex = lastScenario() ? 0 : $("scenario").selectedIndex + 1;
      reset();
      $("scenario").focus({preventScroll:true});
      return;
    }
    const id = ++generation;
    const fixed = state.before.length === 2;
    const target = fixed ? state.after : state.before;
    state.busy = true;
    state.error = false;
    render();
    try {
      if (settings()) await checkSettings(id, fixed, target);
      else {
        for (const retry of [false, true]) {
          const [result] = await Promise.all([engine.check(state.scenario, fixed, retry), pause(440)]);
          if (id !== generation) return;
          target.push(result);
          if (!retry) render();
        }
      }
      if (id !== generation) return;
      if (fixed && !complete()) throw new Error("The preset repair failed verification.");
      updateDownload();
    } catch {
      if (id !== generation) return;
      target.length = 0;
      state.error = true;
    }
    state.busy = false;
    render();
  }

  function add(tag, text, parent = detail, className) {
    const node = document.createElement(tag);
    if (text !== null) node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  }

  function dimensions(file) {
    return file.width + " × " + file.height;
  }

  function clearDetail() {
    for (const url of detailURLs) URL.revokeObjectURL(url);
    detailURLs = [];
    detail.replaceChildren();
  }

  function openDetail(title) {
    clearDetail();
    $("detailTitle").textContent = t(title);
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function showCheck(index, after = complete()) {
    const result = (after ? state.after : state.before)[index];
    const focus = dialog.open;
    openDetail(checkName(index));
    if (complete()) {
      const tabs = add("div", null, detail, "compare");
      for (const fixed of [false, true]) {
        const button = add("button", t(fixed ? "after" : "before"), tabs);
        button.setAttribute("aria-pressed", String(fixed === after));
        button.onclick = () => showCheck(index, fixed);
        if (focus && fixed === after) button.focus();
      }
    }
    add("p", result.pass ? t("ok") : t("fail") + " · " + statusText(result),
      detail, result.pass ? "result" : "result fail");
    add("h3", t("requests"));
    if (settings()) {
      add("code", "PUT /digest/avery  →  " + result.status + "\n" + JSON.stringify(result.body));
      add("p", t(result.notice));
      const table = add("dl", null);
      for (const [label, value] of [["selection", result.selected], ["expected", result.expected],
        ["reloaded", result.refreshed], ["signedIn", result.fresh], ["persisted", result.stored], ["control", result.control]]) {
        add("dt", t(label), table);
        add("dd", value, table);
      }
      add("p", t("simulated"));
      return;
    }
    for (const req of result.requests) add("code", req.status + "  GET " + req.path);
    add("h3", t("saved") + " · " + result.files.length);
    add("p", t("expected") + " · 1 × poster.svg · " + dimensions(engine.expected));
    for (const file of result.files) {
      const url = URL.createObjectURL(file.blob);
      detailURLs.push(url);
      const proof = add("div", null, detail, "proof");
      const thumb = add("img", null, proof);
      thumb.alt = file.name;
      thumb.src = url;
      const info = add("div", null, proof);
      const link = add("a", file.name + " ↓", info);
      link.download = file.name;
      link.href = url;
      add("small", dimensions(file) + " · " + file.bytes + " " + t("bytes"), info);
      add("small", t(file.matches ? "match" : "different"), info);
      if (file.sha256) add("code", "SHA-256 " + file.sha256.slice(0, 12) + "…", info);
    }
    if (result.files[0]?.sha256) {
      const block = add("details", null);
      add("summary", t("compare"), block);
      add("p", t("expected"), block, "label");
      add("code", engine.expected.sha256, block);
      for (const file of result.files) {
        add("p", t("actual"), block, "label");
        add("code", file.sha256, block);
      }
    } else add("p", t("digestOff"));
  }

  function showFix() {
    const patches = {
      settings: ["body: JSON.stringify({ digest: saved })", "body: JSON.stringify({ digest: selected })"],
      preview: ['const downloadVariant = "preview";', 'const downloadVariant = "original";'],
      winter: ['const asset = "winter/ochre";', 'const asset = selected.dataset.asset;'],
      duplicate: ['download(file);\n- if (retry) download(file);', 'download(file);'],
    };
    const [before, after] = patches[state.scenario];
    openDetail("exampleFix");
    add("p", t(state.scenario + "Fix"));
    add("h3", "JavaScript");
    add("code", "- " + before, detail, "minus");
    add("code", "+ " + after, detail, "plus");
    add("h3", t("rerun"));
    add("p", t("fixNote"));
  }

  $("about").onclick = () => {
    openDetail("about");
    add("h3", t("howTitle"));
    if (settings()) {
      for (const key of ["settingsHow", "simulated", "fixNote"]) add("p", t(key));
    } else {
      for (const key of ["how", "howRetry", "noSave", "fixNote"]) add("p", t(key));
      add("h3", t("humanTitle"));
      add("p", t("human"));
      add("p", t("full"));
    }
    const link = add("a", t(settings() ? "settingsSource" : "cli") + " ↗", detail, "source");
    link.href = document.querySelector("footer a").href;
    link.target = "_blank";
    link.rel = "noopener";
  };
  $("frequency").onchange = () => {
    state.note = "sample";
    renderPreference();
  };
  $("savePref").onclick = () => {
    const selected = $("frequency").querySelector(":checked").value;
    state.note = state.view.save(selected).notice;
    renderPreference();
  };
  $("reloadPref").onclick = () => {
    state.view = prefs.openView(state.service, complete());
    showPreference(state.view.value, "reloaded");
  };
  $("zoom").onclick = () => {
    openDetail(printTitle());
    const image = add("img", null);
    image.src = $("print").src;
    image.alt = $("print").alt;
  };
  $("download").onclick = () => {
    clearTimeout(noticeTimer);
    $("notice").hidden = false;
    noticeTimer = setTimeout(() => { $("notice").hidden = true; }, 2000);
  };
  $("lang").onclick = () => {
    chinese = !chinese;
    translate();
  };
  $("scenario").onchange = reset;
  $("reset").onclick = reset;
  $("run").onclick = run;
  $("diff").onclick = showFix;
  for (const [index, row] of rows.entries()) row.onclick = () => showCheck(index);
  $("close").onclick = () => dialog.close();
  dialog.onclose = clearDetail;
  dialog.onclick = event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  };
  updateDownload();
  translate();
})();
