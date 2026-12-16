// Sandboxed preload on the private dashboard only. The page receives no Node
// or IPC API. Only a real click on one of these controls can request a change.
const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  const mac = process.platform === 'darwin';
  const messages = {
    label: ['Start Hecue at login', '登录系统时自动启动 Hecue'],
    hint: mac
      ? ['Keep sync and auto-capture running after you close the window. Quit from the menu bar to stop.', '开启后，关闭窗口仍会继续同步和自动收集。可从菜单栏退出 Hecue 来停止。']
      : ['Keep sync and auto-capture running after you close the window. Quit from the system tray to stop.', '开启后，关闭窗口仍会继续同步和自动收集。可从系统托盘退出 Hecue 来停止。'],
    approval: ['Approve Hecue in System Settings → General → Login Items, or uncheck to cancel.', '请在系统设置 → 通用 → 登录项中允许 Hecue 启动，或取消勾选以撤回请求。'],
    failed: mac
      ? ['Couldn’t change startup. Open Hecue from Applications and check Login Items in System Settings.', '无法更改启动设置。请从“应用程序”中打开 Hecue，并检查系统设置中的登录项。']
      : ['Couldn’t change startup. Check Hecue in Windows Settings → Apps → Startup.', '无法更改启动设置。请在 Windows 设置 → 应用 → 启动中检查 Hecue。'],
    unavailable: ['Couldn’t read startup settings. Check your system settings.', '无法读取启动设置，请检查系统设置。'],
    tray: ['The background menu is unavailable. Keep this window open to sync.', '后台菜单不可用，请保持窗口打开以继续同步。'],
  };
  const controls = [];
  let state = {}, busy = false;
  function render() {
    const lang = document.documentElement.lang.startsWith('zh') ? 1 : 0;
    for (const { input, text, hint } of controls) {
      input.checked = Boolean(state.enabled || state.pending);
      input.indeterminate = state.issue === 'unavailable';
      input.disabled = busy || input.indeterminate;
      text.textContent = messages.label[lang];
      hint.textContent = messages[state.issue || 'hint'][lang];
      hint.className = state.issue ? 'issue' : 'hint';
    }
  }
  async function update(wanted) {
    if (busy) return;
    busy = true;
    render();
    try {
      state = await ipcRenderer.invoke('hecue:startup', wanted);
    } catch {
      state = { issue: 'unavailable' };
    } finally {
      busy = false;
      render();
    }
  }

  for (const id of ['finish-pair', 'sync-guide']) {
    const anchor = document.getElementById(id);
    const label = document.createElement('label');
    label.className = 'choice';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.autocomplete = 'off';
    input.className = 'start-at-login';
    const text = document.createElement('span');
    const hint = document.createElement('p');
    hint.id = id + '-startup-hint';
    hint.setAttribute('role', 'status');
    input.setAttribute('aria-describedby', hint.id);
    input.addEventListener('click', event => {
      if (!event.isTrusted || busy || input.indeterminate || !input.checkVisibility()) {
        event.preventDefault();
        return;
      }
      update(input.checked);
    });
    label.append(input, text);
    anchor.before(label, hint);
    controls.push({ input, text, hint });
  }
  new MutationObserver(render).observe(document.documentElement, { attributeFilter: ['lang'] });
  window.addEventListener('focus', () => update());
  update();
});
