// Only the packaged desktop preload can open a native folder chooser or
// install a rule. The same preview also works in the local setup browser.
export function showRestore({$,t,request,notice,projects,preferred}) {
  const panel = $('#restore-panel');
  if (panel.open) return;
  const project = $('#restore-project');
  const tool = $('#restore-tool');
  const remote = $('#restore-remote');
  const preview = $('#preview-restore');
  const content = $('#restore-text');
  const result = $('#restore-result');
  const config = $('#restore-config');
  const info = $('#restore-info');
  const copy = $('#copy-restore');
  const cli = $('#restore-cli');
  const labels = projects.filter(name => name.trim());
  project.replaceChildren(...labels.map(name => new Option(name,name)));
  if (labels.includes(preferred)) project.value = preferred;
  $('#restore-options').hidden = !labels.length;
  $('#restore-empty').hidden = !!labels.length;
  remote.checked = true;
  let revision = 0;
  function reset() {
    revision++;
    result.hidden = true;
    preview.disabled = cli.open = false;
    content.textContent = info.textContent = config.textContent = $('#restore-status').textContent = '';
    copy.onclick = null;
    $('#restore-cursor').hidden = tool.value !== 'cursor';
  }
  project.onchange = tool.onchange = remote.onchange = panel.onclose = reset;
  reset();
  preview.onclick = async () => {
    reset();
    const current = revision;
    preview.disabled = true;
    try {
      const {hook,context} = await request('restore/preview',{
        project:project.value,source:tool.value,remoteOnly:remote.checked,
      });
      if (revision !== current || !panel.open) return;
      if (!context) {
        info.textContent = t('restoreMissing');
        return;
      }
      content.textContent = context.messages.map(item =>
        [context.source,item.device,new Date(item.at).toLocaleString(),item.role].join(' · ') +
        '\n' + item.text).join('\n\n');
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(context.text); notice(t('copied')); }
        catch { notice(t('copyError')); }
      };
      $('#restore-path').textContent = hook.file;
      config.textContent = JSON.stringify(hook.config,null,2);
      cli.open = $('#enable-restore').hidden;
      result.hidden = false;
      content.scrollTop = 0;
    } catch {
      if (revision === current) info.textContent = t('unavailable');
    } finally {
      if (revision === current) preview.disabled = false;
    }
  };
  panel.showModal();
}
