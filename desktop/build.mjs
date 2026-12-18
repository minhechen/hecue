import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { packager } from '@electron/packager';
import { flipFuses, FuseVersion, FuseV1Options as Fuse } from '@electron/fuses';
import { Resvg } from '@resvg/resvg-js';
import manifest from '../package.json' with { type: 'json' };
import tools from './package.json' with { type: 'json' };
import checksums from 'electron/checksums.json' with { type: 'json' };
import { bundleId, finishMac, macSigning } from './sign-mac.mjs';

const { values: { arch, platform } } = parseArgs({ options: {
  arch: { type: 'string', default: process.arch },
  platform: { type: 'string', default: process.platform },
} });
const mac = platform === 'darwin';
const signing = mac && macSigning(process.env);
const native = platform === process.platform;
if (!(mac && native && ['x64', 'arm64'].includes(arch)) &&
    !(platform === 'win32' && (native || process.platform === 'darwin') && arch === 'x64')) {
  throw new Error('Build on macOS for arm64 or x64, or on Windows for x64.');
}
const root = resolve(import.meta.dirname, '..');
const out = join(import.meta.dirname, 'dist');
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(join(out, 'stage-'));
const stage = join(temp, 'app');
const version = manifest.version;
const archive = join(out, ['Hecue', version, mac ? 'mac' : 'win', arch].join('-') + '.zip');

// Stage only the runtime. Never package a checkout, its local configuration or build dependencies.
function copyRuntime(dir) {
  mkdirSync(join(stage, dir), { recursive: true });
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) copyRuntime(file);
    if (entry.isFile() && (/\.(?:[cm]?js|css|html|svg)$/.test(file) || /license|notice/i.test(entry.name))) {
      copyFileSync(join(root, file), join(stage, file));
    }
  }
}

function makeIcon() {
  const svg = readFileSync(join(root, 'web', 'icon.svg'));
  const png = size => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(join(stage, 'desktop', 'tray.png'), png(64));
  if (mac) {
    const set = join(temp, 'Hecue.iconset');
    mkdirSync(set);
    for (const size of [16, 32, 128, 256, 512]) {
      const name = join(set, 'icon_' + size + 'x' + size);
      writeFileSync(name + '.png', png(size));
      writeFileSync(name + '@2x.png', png(2 * size));
    }
    const icon = join(temp, 'Hecue.icns');
    execFileSync('iconutil', ['-c', 'icns', set, '-o', icon]);
    return icon;
  }
  // A Windows ICO directory can point directly to PNGs at each display size.
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  const images = sizes.map((size, index) => {
    const image = png(size);
    const pos = 6 + index * 16;
    directory[pos] = directory[pos + 1] = size % 256;
    directory.writeUInt16LE(1, pos + 4);
    directory.writeUInt16LE(32, pos + 6);
    directory.writeUInt32LE(image.length, pos + 8);
    directory.writeUInt32LE(offset, pos + 12);
    offset += image.length;
    return image;
  });
  const icon = join(temp, 'Hecue.ico');
  writeFileSync(icon, Buffer.concat([directory, ...images]));
  return icon;
}

let step = 'staging';
try {
  copyRuntime('src');
  copyRuntime('web');
  for (const file of [
    'scripts/viewer.mjs', 'desktop/main.mjs', 'desktop/check.mjs', 'desktop/login.mjs',
    'desktop/startup.cjs', 'desktop/drive.mjs', 'desktop/drive-ui.cjs',
    'desktop/restore.mjs', 'desktop/restore-ui.cjs', 'LICENSE',
  ]) {
    mkdirSync(dirname(join(stage, file)), { recursive: true });
    copyFileSync(join(root, file), join(stage, file));
  }
  writeFileSync(join(stage, 'package.json'), JSON.stringify({
    ...manifest, productName: 'Hecue', main: 'desktop/main.mjs',
  }));
  step = 'icon generation';
  const icon = makeIcon();
  step = 'Electron packaging';
  const [dir] = await packager({
    name: 'Hecue', appBundleId: bundleId, appVersion: version,
    platform, arch, out, dir: stage, asar: true, prune: false, overwrite: true,
    electronVersion: tools.devDependencies.electron, download: { checksums },
    icon: mac ? undefined : icon, appCategoryType: 'public.app-category.developer-tools',
    win32metadata: { CompanyName: 'Hecue contributors' },
    extendInfo: {
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: 'Connect to a paired computer on your local network to sync Hecue chats.',
      NSCameraUsageDescription: 'Scan a pairing QR code to connect another device to Hecue.',
    },
  });
  const app = join(dir, mac ? 'Hecue.app' : 'Hecue.exe');
  step = 'Electron fuses';
  await flipFuses(app, {
    version: FuseVersion.V1,
    [Fuse.RunAsNode]: false,
    [Fuse.EnableNodeOptionsEnvironmentVariable]: false,
    [Fuse.EnableNodeCliInspectArguments]: false,
    [Fuse.OnlyLoadAppFromAsar]: true,
    [Fuse.EnableEmbeddedAsarIntegrityValidation]: true,
    [Fuse.GrantFileProtocolExtraPrivileges]: false,
  });
  if (mac) {
    step = 'Mac resources';
    const resources = join(app, 'Contents', 'Resources');
    copyFileSync(icon, join(resources, 'electron.icns'));
    // Packager leaves these beside the bundle. The macOS zip only contains the app.
    copyFileSync(join(dir, 'LICENSE'), join(resources, 'LICENSE.electron.txt'));
    copyFileSync(join(dir, 'LICENSES.chromium.html'), join(resources, 'LICENSES.chromium.html'));
    for (const permission of ['Microphone', 'AudioCapture', 'BluetoothAlways', 'BluetoothPeripheral']) {
      execFileSync('plutil', ['-remove', 'NS' + permission + 'UsageDescription', join(app, 'Contents', 'Info.plist')]);
    }
    step = 'Mac signing and verification';
    await finishMac({ app, temp, signing, arch, version });
    step = 'Mac ZIP';
    if (signing?.draft) copyFileSync(signing.draft, archive);
    else execFileSync('ditto', ['-c', '-k', '--keepParent', app, archive]);
  } else {
    // Git Bash may shadow the Windows ZIP-capable libarchive tar with GNU tar.
    step = 'Windows ZIP';
    const launcher = readFileSync(join(import.meta.dirname,'hecue-restore.cmd'),'utf8');
    writeFileSync(join(dir,'hecue-restore.cmd'),launcher.replace(/\r?\n/g,'\r\n'));
    const tar = native ? join(process.env.SystemRoot, 'System32', 'tar.exe') : '/usr/bin/tar';
    execFileSync(tar, ['-a', '-cf', archive, '-C', out, 'Hecue-win32-x64']);
  }
  console.log('Created ' + archive);
} catch (error) {
  if (process.env.GITHUB_ACTIONS) {
    const code = /^[A-Z0-9_]+$/.test(error.code) ? ' (' + error.code + ')' : '';
    console.error('::error::Desktop build failed at ' + step + code);
  }
  throw error;
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
