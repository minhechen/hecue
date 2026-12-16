import { app, BrowserWindow, dialog, Menu, session, shell, systemPreferences } from 'electron';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openStore } from '../src/store.mjs';
import { createDashboard } from '../src/server.mjs';

const smoke = process.argv.includes('--hecue-smoke');
const mac = process.platform === 'darwin';
const home = smoke ? mkdtempSync(join(tmpdir(), 'hecue-isolated-')) : homedir();
if (smoke) {
  app.setPath('userData', home);
  app.setPath('sessionData', home);
  if (mac) app.setActivationPolicy('prohibited');
}
const guides = new Set([
  'https://github.com/minhechen/hecue',
  'https://github.com/minhechen/hecue/blob/main/docs/capture.md',
  'https://github.com/minhechen/hecue/blob/main/docs/sync.md',
]);
let main, demo, server, store, timer;

function windowFor(origin, samples = false) {
  // No persistent cookies, session storage, cached API data or setup links.
  const isolated = session.fromPartition(samples ? 'samples' : 'dashboard', { cache: false });
  const win = new BrowserWindow({
    title: 'Hecue', width: 1160, height: 800, minWidth: 390, minHeight: 500,
    backgroundColor: '#f6f8f8', autoHideMenuBar: true, show: false,
    webPreferences: {
      session: isolated, contextIsolation: true, sandbox: true, nodeIntegration: false,
      webSecurity: true, webviewTag: false, devTools: false, spellcheck: false,
      backgroundThrottling: !smoke,
    },
  });
  const page = origin + (samples ? '/demo' : '/');
  const trusted = (contents, details) => contents === win.webContents &&
    details.isMainFrame && details.requestingUrl === page && contents.getURL() === page;
  isolated.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    trusted(contents, details) && [origin, origin + '/'].includes(requestingOrigin) &&
    (permission === 'clipboard-sanitized-write' ||
      (!samples && permission === 'media' && details.mediaType === 'video')));
  isolated.setPermissionRequestHandler((contents, permission, grant, details) => {
    if (!trusted(contents, details)) return grant(false);
    if (permission === 'clipboard-sanitized-write') return grant(true);
    if (samples || !win.isVisible() || permission !== 'media' || details.mediaTypes?.length !== 1 ||
        details.mediaTypes[0] !== 'video') return grant(false);
    if (!mac) return grant(true);
    systemPreferences.askForMediaAccess('camera').then(grant, () => grant(false));
  });
  isolated.on('will-download', event => event.preventDefault());
  isolated.webRequest.onBeforeRequest(({ url, resourceType }, done) => {
    const image = resourceType === 'image' && (url.startsWith('data:image/') || url.startsWith('blob:' + origin + '/'));
    done({ cancel: !url.startsWith(origin + '/') && !image });
  });
  const contents = win.webContents;
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-redirect', event => event.preventDefault());
  contents.on('will-attach-webview', event => event.preventDefault());
  contents.setWindowOpenHandler(({ url }) => {
    if (!samples && url === origin + '/demo') {
      if (!demo) {
        demo = windowFor(origin, true);
        demo.on('closed', () => { demo = null; });
        demo.loadURL(url).catch(() => demo?.close());
      } else {
        demo.focus();
      }
    } else if (!smoke && guides.has(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  if (!smoke) win.once('ready-to-show', () => win.show());
  return win;
}

async function start() {
  const test = smoke && await import('./check.mjs');
  if (test) test.prepare(home);
  const custom = !smoke && process.env.HECUE_HOME;
  const archive = resolve(custom || join(home, '.hecue'), 'history.sqlite');
  store = openStore(archive);
  store.applyRetention();
  timer = setInterval(() => {
    try { store.applyRetention(); } catch { console.error('Could not apply retention. Will retry.'); }
  }, 3600000).unref();
  const token = randomBytes(32).toString('base64url');
  server = createDashboard(store, {
    token, home, customHome: Boolean(custom), pairing: smoke ? { address: '127.0.0.1' } : undefined,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { label: app.getLocale().startsWith('zh') ? '显示' : 'View',
      submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
    { role: 'windowMenu' },
  ]));
  main = windowFor(origin);
  main.on('closed', () => { main = null; demo?.close(); });
  await main.loadURL(origin + '/#' + token);
  if (test) {
    await test.check(main, store, home);
    app.quit();
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (main?.isMinimized()) main.restore();
    main?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.once('before-quit', event => {
    clearInterval(timer);
    if (!server) return store?.close();
    // Stop pairing and capture via the dashboard's close handler before closing SQLite.
    event.preventDefault();
    server.close(() => {
      store.close();
      app.exit(0);
    });
    server.closeAllConnections();
  });
  app.whenReady().then(start).catch(() => {
    if (!smoke) dialog.showErrorBox('Hecue', app.getLocale().startsWith('zh')
      ? '无法打开本地档案。请检查用户目录是否可写，并重新启动 Hecue。'
      : 'Could not open your local archive. Check that your home folder is writable and restart Hecue.');
    app.exit(1);
  });
}
