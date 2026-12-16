import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';

export const bundleId = 'io.github.minhechen.hecue';

// Only an entirely unconfigured build may produce the ad hoc preview.
export function macSigning(env) {
  if (!Object.keys(env).some(name => /^HECUE_(MAC|NOTARY)_/.test(name))) return null;
  const {
    HECUE_MAC_TEAM: team, HECUE_MAC_DRAFT: draft, HECUE_NOTARY_PROFILE: profile,
    HECUE_NOTARY_KEY: key, HECUE_NOTARY_KEY_ID: id, HECUE_NOTARY_ISSUER: issuer,
  } = env;
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Set HECUE_MAC_TEAM to your ten-character Apple team ID.');
  if (draft !== undefined) {
    if (!draft || [profile, key, id, issuer].some(value => value !== undefined)) {
      throw new Error('Supply only the team ID and draft ZIP path for verification.');
    }
    return { team, draft };
  }
  if (profile !== undefined) {
    if (!profile.trim() || /^-|[\r\n]/.test(profile) || [key, id, issuer].some(value => value !== undefined)) {
      throw new Error('Choose a notarytool Keychain profile or API key.');
    }
    return { team, auth: ['--keychain-profile', profile] };
  }
  if (!key || !isAbsolute(key) || !id || !/^[A-Za-z0-9]+$/.test(id) ||
      (issuer !== undefined && !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(issuer))) {
    throw new Error('Configure HECUE_NOTARY_PROFILE or an App Store Connect key path, key ID and optional issuer.');
  }
  return { team, auth: ['--key', key, '--key-id', id, ...(issuer ? ['--issuer', issuer] : [])] };
}

export function developerIdentity(list, team) {
  const matches = new Set();
  for (const line of list.split('\n')) {
    const match = line.match(/\) ([0-9A-F]{40}) "Developer ID Application: .+ \(([A-Z0-9]{10})\)"\s*$/);
    if (match && match[2] === team) matches.add(match[1]);
  }
  if (matches.size !== 1) throw new Error('Expected one valid Developer ID Application identity for the configured team.');
  return [...matches][0];
}

// Do not echo notarytool arguments, Keychain details or inherited child-process errors.
function run(command, ...args) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe', timeout: 35 * 60_000 }).trim();
  } catch {
    throw new Error(command + ' ' + args[0] + ' failed during macOS signing or verification.');
  }
}

export function verifyMac(app, { team, arch, version }, execute = run) {
  const contents = join(app, 'Contents');
  const binary = join(contents, 'MacOS', 'Hecue');
  const plist = join(contents, 'Info.plist');
  const expected = arch === 'x64' ? 'x86_64' : 'arm64';
  if (execute('lipo', '-archs', binary) !== expected ||
      execute('plutil', '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', plist) !== version) {
    throw new Error('Unexpected macOS architecture or version.');
  }
  execute('codesign', '--verify', '--deep', '--strict', app);
  const requirement = 'anchor apple generic and identifier "' + bundleId + '" and ' +
    'certificate 1[field.1.2.840.113635.100.6.2.6] exists and ' +
    'certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "' + team + '"';
  execute('codesign', '--verify', '-R=' + requirement, app);
  execute('xcrun', 'stapler', 'validate', app);
  execute('spctl', '--assess', '--type', 'execute', app);
}

export function notarize(app, temp, auth, execute = run) {
  const upload = join(temp, 'for-notary.zip');
  execute('ditto', '-c', '-k', '--keepParent', app, upload);
  const response = execute('xcrun', 'notarytool', 'submit', upload, ...auth,
    '--output-format', 'json', '--wait', '--timeout', '30m');
  let result;
  try { result = JSON.parse(response); } catch { throw new Error('Invalid notarization response.'); }
  if (result?.status !== 'Accepted') throw new Error('Apple did not accept this build. Check notarytool history and log.');
  execute('xcrun', 'stapler', 'staple', app);
}

export async function finishMac({ app, temp, signing, arch, version }) {
  if (!signing) {
    console.log('macOS preview with an ad hoc signature.');
    run('codesign', '--force', '--deep', '--sign', '-', '--timestamp=none', app);
    run('codesign', '--verify', '--deep', '--strict', app);
    return;
  }
  const { team, draft, auth } = signing;
  if (draft) {
    // Verify the locally notarized ZIP against the exact app.asar rebuilt from the tag.
    const dir = join(temp, 'draft');
    run('ditto', '-x', '-k', draft, dir);
    const candidate = join(dir, 'Hecue.app');
    const asar = file => readFileSync(join(file, 'Contents', 'Resources', 'app.asar'));
    if (readdirSync(dir).length !== 1 || !lstatSync(candidate).isDirectory()) {
      throw new Error('Expected just Hecue.app in the Mac archive.');
    }
    verifyMac(candidate, { team, arch, version });
    if (!asar(candidate).equals(asar(app))) throw new Error('Draft app.asar differs from the tagged sources.');
    // Keep smoke tests on the verified bundle, never the ad hoc build.
    renameSync(app, join(temp, 'reference.app'));
    renameSync(candidate, app);
    return;
  }
  const identity = developerIdentity(run('security', 'find-identity', '-v', '-p', 'codesigning'), team);
  const { sign } = await import('@electron/osx-sign');
  await sign({
    app, identity, platform: 'darwin', strictVerify: true, preEmbedProvisioningProfile: false,
    preAutoEntitlements: false,
    optionsForFile: () => ({ hardenedRuntime: true, entitlements: join(import.meta.dirname, 'entitlements.plist') }),
  });
  console.log('Waiting for Apple notarization…');
  notarize(app, temp, auth);
  verifyMac(app, { team, arch, version });
}
