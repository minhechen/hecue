// The OS owns this per-computer choice. Nothing is stored in the shared archive.
export function loginSettings(app, { platform = process.platform, path = process.execPath, argv = process.argv } = {}) {
  const mac = platform === 'darwin';
  const flag = '--hecue-login';
  const options = mac ? {} : { path, args: [flag] };
  return function update(wanted) {
    if (platform !== 'win32' && !mac) return { issue: 'unavailable' };
    let failed = false;
    if (typeof wanted === 'boolean') {
      try {
        app.setLoginItemSettings({ ...options, ...(!mac && { name: 'Hecue' }), openAtLogin: wanted });
      } catch {
        failed = true;
      }
    }
    try {
      // Verify each write. A registration may silently fail or require approval.
      const current = app.getLoginItemSettings(options);
      // Windows can have several entries for one executable. Check our own
      // user entry, including whether Task Manager has disabled it.
      const item = !mac && current.launchItems.find(row => row.scope === 'user' && row.name === 'Hecue');
      const pending = mac && current.status === 'requires-approval';
      const enabled = mac ? current.openAtLogin && !pending : Boolean(item?.enabled);
      const launched = enabled && (mac ? current.wasOpenedAtLogin : argv.includes(flag));
      const mismatch = typeof wanted === 'boolean' && wanted !== (enabled || pending);
      const issue = failed || mismatch ? 'failed' : pending ? 'approval' : null;
      return { enabled, launched, pending, issue };
    } catch {
      return { issue: 'unavailable' };
    }
  };
}

export function attachStartup(win, page, update) {
  const contents = win.webContents;
  contents.ipc.handle('hecue:startup', (event, wanted) => {
    if (event.senderFrame !== contents.mainFrame || contents.getURL() !== page ||
        (wanted !== undefined && (typeof wanted !== 'boolean' || !win.isVisible()))) {
      return { issue: 'unavailable' };
    }
    return update(wanted);
  });
}
