import {
  app, BrowserWindow, clipboard, dialog, Menu, nativeImage, safeStorage, session, shell, systemPreferences, Tray,
} from 'electron';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openStore, openRestoreReader } from '../src/store.mjs';
import { readHook, readHookFd } from '../src/restore-command.mjs';
import { attachRestore, sessionResponse } from './restore.mjs';
import { createDashboard } from '../src/server.mjs';
import { attachStartup, loginSettings } from './login.mjs';
import { attachDrive, createDrive } from './drive.mjs';

const smoke = process.argv.includes('--hecue-smoke');
const restoreFlag = process.argv.find(arg => arg.startsWith('--hecue-restore='));
const canInstall = app.isPackaged && !smoke && !process.env.HECUE_HOME;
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
  'https://github.com/minhechen/hecue/blob/main/docs/restore.md',
  'https://deploy.workers.cloudflare.com/?url=https://github.com/minhechen/hecue/tree/main/bridge',
]);
let main, demo, server, store, timer, tray, drive;
let requested = false;
let reveal = () => { requested = true; };

function createTray() {
  const zh = app.getLocale().startsWith('zh');
  const image = nativeImage.createFromPath(join(import.meta.dirname, 'tray.png'));
  if (image.isEmpty()) throw new Error('Missing tray icon');
  if (smoke) return { destroy() {} };
  const menu = Menu.buildFromTemplate([
    { label: zh ? '打开 Hecue' : 'Open Hecue', click: reveal },
    { type: 'separator' },
    { label: zh ? '退出 Hecue' : 'Quit Hecue', click: () => app.quit() },
  ]);
  const icon = new Tray(image.resize({ width: mac ? 18 : 24 }));
  icon.setToolTip('Hecue');
  icon.setContextMenu(menu);
  if (!mac) icon.on('click', reveal);
  return icon;
}

function windowFor(origin, samples = false, startup) {
  // No persistent cookies, session storage, cached API data or setup links.
  const isolated = session.fromPartition(samples ? 'samples' : 'dashboard', { cache: false });
  const win = new BrowserWindow({
    title: 'Hecue', width: 1160, height: 800, minWidth: 390, minHeight: 500,
    backgroundColor: '#f6f8f8', autoHideMenuBar: true, show: false,
    webPreferences: {
      ...(startup && { preload: join(import.meta.dirname, 'startup.cjs') }),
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
  const preventDownload = event => event.preventDefault();
  isolated.on('will-download', preventDownload);
  win.once('closed', () => isolated.off('will-download', preventDownload));
  isolated.webRequest.onBeforeRequest(({ url, resourceType }, done) => {
    const image = resourceType === 'image' && (url.startsWith('data:image/') || url.startsWith('blob:' + origin + '/'));
    done({ cancel: !url.startsWith(origin + '/') && !image });
  });
  const contents = win.webContents;
  if (startup) attachStartup(win, page, startup);
  if (!samples) attachDrive(win, page, drive, { dialog, clipboard });
  if (!samples && canInstall) attachRestore(win,page,store,home,dialog);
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
    token, home, customHome: Boolean(custom), pairing: smoke ? test.pairing : undefined,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  drive = createDrive(store, smoke ? null : safeStorage);
  session.fromPartition('dashboard', { cache: false }).registerPreloadScript({
    type: 'frame', filePath: join(import.meta.dirname, 'drive-ui.cjs'),
  });
  if (canInstall) session.fromPartition('dashboard').registerPreloadScript({
    type:'frame',filePath:join(import.meta.dirname,'restore-ui.cjs'),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { label: app.getLocale().startsWith('zh') ? '显示' : 'View',
      submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
    { role: 'windowMenu' },
  ]));
  // A login item cannot depend on a shell's HECUE_HOME. Only offer the
  // option for the default archive in packaged builds.
  const settings = !custom && app.isPackaged && loginSettings(test ? test.login : app);
  function startup(wanted) {
    const state = settings(wanted);
    if (!state.enabled && tray) {
      tray.destroy();
      tray = null;
    }
    if (state.enabled && !tray) {
      try {
        tray = createTray();
      } catch {
        // Never leave an invisible app without a visible way to quit.
        state.issue = 'tray';
      }
    }
    return state;
  }
  // The dashboard server owns sync and capture. In the background there is
  // no renderer, camera, or open transcript window.
  async function open() {
    if (main) {
      if (main.isMinimized()) main.restore();
      main.focus();
      return;
    }
    main = windowFor(origin, false, settings && startup);
    main.on('closed', () => {
      main = null;
      demo?.close();
      if (tray) startup();
    });
    await main.loadURL(origin + '/#' + token);
    return main;
  }
  reveal = () => open().catch(fail);
  if (!smoke) app.on('activate', reveal);
  if (!settings || !startup().launched || !tray || requested) await open();
  if (test) {
    await test.check(main, store, home, startup, open);
    app.quit();
  }
}

function fail() {
  if (!smoke) dialog.showErrorBox('Hecue', app.getLocale().startsWith('zh')
    ? '无法打开本地档案。请检查用户目录是否可写，并重新启动 Hecue。'
    : 'Could not open your local archive. Check that your home folder is writable and restart Hecue.');
  app.exit(1);
}

// Run independently of an open dashboard. No renderer, network, incoming
// paths, arbitrary CLI commands or database writes are needed here.
async function restoreOnStart() {
  if (mac) app.setActivationPolicy('prohibited');
  let reader, output;
  let stage = 'input';
  try {
    const payload = process.platform === 'win32' ? readHookFd(0) : await readHook();
    stage = 'profile';
    if (!process.env.HECUE_HOME || smoke) {
      const root = smoke ? process.env.HECUE_HOME : join(home,'.hecue');
      stage = 'open';
      reader = openRestoreReader(join(root,'history.sqlite'));
      stage = 'selection';
      output = sessionResponse(reader,restoreFlag.slice('--hecue-restore='.length),payload);
    }
  } catch (error) {
    // Report only the phase and machine-readable code to the isolated
    // smoke harness. A normal hook never prints input or diagnostics.
    if (smoke && /^[A-Z_]{1,50}$/.test(error.code)) stage += '-' + error.code;
  }
  finally { reader?.close(); }
  if (smoke && !output) output = {smoke:stage};
  const line = Buffer.from(JSON.stringify(output || {}) + '\n');
  if (process.platform === 'win32') {
    // PowerShell can supply non-overlapped handles for both directions.
    // Flush the complete UTF-8 response before this GUI process exits.
    for (let offset = 0; offset < line.length;) {
      const written = writeSync(1,line,offset,line.length-offset);
      if (!written) break;
      offset += written;
    }
    app.exit(0);
  } else {
    process.stdout.write(line,() => app.exit(0));
  }
}

if (restoreFlag) {
  restoreOnStart().catch(() => app.exit(smoke ? 2 : 0));
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => reveal());
  app.on('window-all-closed', () => { if (!tray) app.quit(); });
  app.once('before-quit', event => {
    tray?.destroy();
    tray = null;
    clearInterval(timer);
    if (!server) return store?.close();
    // Stop pairing and capture via the dashboard's close handler before closing SQLite.
    event.preventDefault();
    const stopped = drive?.close();
    server.close(async () => {
      await stopped;
      store.close();
      app.exit(0);
    });
    server.closeAllConnections();
  });
  app.whenReady().then(start).catch(fail);
}
