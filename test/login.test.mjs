import assert from 'node:assert/strict';
import test from 'node:test';
import { attachStartup, loginSettings } from '../desktop/login.mjs';

test('Mac login is opt-in, uses system launch information and rechecks external changes', () => {
  const writes = [];
  const os = { openAtLogin: false, wasOpenedAtLogin: false };
  const startup = loginSettings({
    setLoginItemSettings(options) {
      writes.push(options);
      os.openAtLogin = options.openAtLogin;
    },
    getLoginItemSettings() { return os; },
  }, { platform: 'darwin', argv: ['--hecue-login'] });
  assert.equal(startup().enabled, false);
  assert.equal(writes.length, 0);
  assert.equal(startup(true).enabled, true);
  assert.equal(startup().launched, false);
  os.wasOpenedAtLogin = true;
  assert.equal(startup().launched, true);
  os.status = 'requires-approval';
  assert.deepEqual(startup(), { pending: true, enabled: false, launched: false, issue: 'approval' });
  os.status = 'enabled';
  assert.equal(startup().enabled, true);
  assert.equal(startup(false).launched, false);
  assert.deepEqual(writes, [{ openAtLogin: true }, { openAtLogin: false }]);
});

test('Windows login tracks the app in this profile even if Task Manager disables it', () => {
  const path = 'C:\\My Apps\\Hecue.exe';
  const argv = [];
  const reads = [], writes = [];
  const other = { name: 'Hecue', scope: 'machine', enabled: true };
  const launchItems = [other, { name: 'unrelated', scope: 'user', enabled: true }];
  const startup = loginSettings({
    setLoginItemSettings(options) {
      writes.push(options);
      if (options.openAtLogin) launchItems.push({ name: options.name, scope: 'user', enabled: true });
      else launchItems.pop();
    },
    getLoginItemSettings(options) {
      reads.push(options);
      return { launchItems, executableWillLaunchAtLogin: true };
    },
  }, { platform: 'win32', path, argv });
  assert.equal(startup().enabled, false);
  assert.equal(startup(true).enabled, true);
  assert.equal(startup().launched, false);
  argv.push('--hecue-login');
  assert.equal(startup().launched, true);
  launchItems.at(-1).enabled = false;
  assert.equal(startup().enabled, false);
  assert.equal(startup(false).enabled, false);
  const options = { path, args: ['--hecue-login'] };
  for (const read of reads) assert.deepEqual(read, options);
  assert.deepEqual(writes, [true, false].map(openAtLogin => ({ ...options, name: 'Hecue', openAtLogin })));
});

test('silent or thrown errors never report an unverified login setting', () => {
  const driver = {
    setLoginItemSettings() {},
    getLoginItemSettings() { return { openAtLogin: false }; },
  };
  const startup = loginSettings(driver, { platform: 'darwin' });
  assert.equal(startup(true).issue, 'failed');
  driver.setLoginItemSettings = () => { throw new Error('private error'); };
  assert.equal(startup(true).issue, 'failed');
  driver.getLoginItemSettings = driver.setLoginItemSettings;
  assert.deepEqual(startup(), { issue: 'unavailable' });
  assert.deepEqual(loginSettings(driver, { platform: 'linux' })(true), { issue: 'unavailable' });
});

test('only the visible dashboard main frame can write a boolean login preference', () => {
  const page = 'http://127.0.0.1:4567/';
  let url = page, visible = false, handle;
  const mainFrame = {};
  const webContents = {
    mainFrame, getURL: () => url,
    ipc: { handle(channel, callback) {
      assert.equal(channel, 'hecue:startup');
      handle = callback;
    } },
  };
  const calls = [];
  attachStartup({ webContents, isVisible: () => visible }, page, wanted => calls.push(wanted));
  const event = { senderFrame: mainFrame };
  handle(event);
  handle(event, true);
  visible = true;
  handle({ senderFrame: {} }, true);
  handle(event, { openAtLogin: true });
  url = page + 'demo';
  handle(event, true);
  url = page;
  handle(event, true);
  handle(event, false);
  assert.deepEqual(calls, [undefined, true, false]);
});
