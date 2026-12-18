// Isolated preload. Only native confirmation can persist a rule. No command,
// executable or path can be supplied by the dashboard.
const { ipcRenderer } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  const dialog = document.getElementById('restore-panel');
  const enable = document.getElementById('enable-restore');
  if (!dialog || !enable) return;
  const text = (en, zh) => document.documentElement.lang.startsWith('zh') ? zh : en;
  const note = document.getElementById('restore-status');
  const list = document.getElementById('restore-rules');
  let busy = false;
  async function change(action, id) {
    if (busy || !dialog.open) return;
    busy = true;
    enable.disabled = true;
    let result;
    try {
      result = await ipcRenderer.invoke('hecue:restore', {
        action, id, zh:document.documentElement.lang.startsWith('zh'),
        source:document.getElementById('restore-tool').value,
        project:document.getElementById('restore-project').value,
        remoteOnly:document.getElementById('restore-remote').checked,
      });
    } catch {}
    busy = false;
    if (!dialog.open) return;
    enable.disabled = false;
    const labels = {
      client:text('Open this AI client once to create its settings folder.','请先打开该 AI 工具，创建它的设置目录。'),
      move:text('Move Hecue to a permanent location first.','请先将 Hecue 移到固定的应用目录。'),
      conflict:text('The hook was edited. Review the settings before retrying.','钩子配置已更改，请先检查原有配置。'),
      enabled:text('Enabled. Restart the AI client, approve its hook if prompted and start a new chat.',
        '已开启。请重启 AI 工具，按提示审核钩子，然后新建对话。'),
      cleanup:text('Disabled. Remove the leftover Hecue hook from the client settings.',
        '已禁用。请从工具设置中移除残留的 Hecue 钩子。'),
    };
    const issue = result ? result.issue : 'settings';
    note.textContent = issue ? labels[issue] || text('Check the client settings file. No new rule was enabled.',
      '请检查工具配置文件。未启用新规则。') : '';
    list.replaceChildren();
    for (const rule of result?.rules || []) {
      const row = document.createElement('div');
      row.className = 'flow-row';
      const name = document.createElement('span');
      name.textContent = [rule.project, {codex:'Codex',claude:'Claude Code',cursor:'Cursor'}[rule.source],
        rule.remoteOnly ? text('Received only','仅接收') : text('All devices','所有设备'),rule.folder].join(' · ');
      const remove = document.createElement('button');
      remove.className = 'quiet';
      remove.textContent = text('Disable','关闭');
      remove.onclick = event => { if (event.isTrusted && remove.checkVisibility()) change('disable',rule.id); };
      row.append(name,remove);
      list.append(row);
    }
  }
  enable.hidden = false;
  enable.addEventListener('click', event => {
    if (event.isTrusted && enable.checkVisibility()) change('enable');
  });
  new MutationObserver(() => {
    if (dialog.open) change('list');
    else list.replaceChildren();
  }).observe(dialog,{attributes:true,attributeFilter:['open']});
});
