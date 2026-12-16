import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { developerIdentity, macSigning, notarize, verifyMac } from '../desktop/sign-mac.mjs';

const team = 'EXAMPLE123';
const settings = { HECUE_MAC_TEAM: team };
const profile = { HECUE_NOTARY_PROFILE: 'test' };
const key = join(tmpdir(), 'test.p8');
const id = 'ABCD123456';
const issuer = '00000000-0000-4000-8000-000000000000';
const api = { HECUE_NOTARY_KEY: key, HECUE_NOTARY_KEY_ID: id };

test('Mac previews require no signing configuration, partial or mixed credentials fail closed', () => {
  assert.equal(macSigning({ HOME: 'test' }), null);
  for (const env of [
    profile, api, settings, { ...settings, HECUE_NOTARY_PROFILE: '' },
    { ...settings, HECUE_MAC_DRAFT: '' }, { ...settings, ...profile, HECUE_MAC_DRAFT: 'draft' },
    { ...settings, ...profile, ...api }, { ...settings, ...api, HECUE_NOTARY_ISSUER: 'bad' },
    { ...settings, HECUE_NOTARY_KEY: key }, { ...settings, HECUE_NOTARY_KEY_ID: id },
    { ...profile, HECUE_MAC_TEAM: 'invalid' },
  ]) assert.throws(() => macSigning(env));
  assert.deepEqual(macSigning({ ...settings, ...profile }), { team, auth: ['--keychain-profile', 'test'] });
  assert.deepEqual(macSigning({ ...settings, ...api }), { team, auth: ['--key', key, '--key-id', id] });
  assert.deepEqual(macSigning({ ...settings, ...api, HECUE_NOTARY_ISSUER: issuer }),
    { team, auth: ['--key', key, '--key-id', id, '--issuer', issuer] });
  assert.deepEqual(macSigning({ ...settings, HECUE_MAC_DRAFT: 'draft.zip' }), { team, draft: 'draft.zip' });
});

test('only a unique valid Developer ID Application for this team can sign', () => {
  const fingerprint = 'A'.repeat(40);
  const valid = '  1) ' + fingerprint + ' "Developer ID Application: Example (' + team + ')"';
  const others = [
    valid.replace(team, 'OTHER12345'), valid.replace('Application', 'Installer'),
    valid.replace('Developer ID Application', 'Apple Development'), valid + ' (CSSMERR_TP_CERT_EXPIRED)',
  ].join('\n');
  assert.throws(() => developerIdentity(others, team));
  assert.equal(developerIdentity([valid, others, valid].join('\n'), team), fingerprint);
  assert.throws(() => developerIdentity(valid + '\n' + valid.replace(fingerprint, 'B'.repeat(40)), team));
});

test('notarization must complete before stapling and cannot silently produce a preview', () => {
  const app = 'Hecue.app';
  const calls = [];
  const auth = ['--keychain-profile', 'test'];
  for (const result of ['{}', 'invalid', '{"status":"Invalid"}', '{"status":"In Progress"}', '{"status":"Accepted"}']) {
    calls.length = 0;
    const submit = () => notarize(app, tmpdir(), auth, (...args) => {
      calls.push(args);
      return result;
    });
    if (result.includes('Accepted')) {
      submit();
      assert.deepEqual(calls[2], ['xcrun', 'stapler', 'staple', app]);
    } else {
      assert.throws(submit);
      assert.equal(calls.length, 2);
    }
    assert.deepEqual(calls[0].slice(0, 5), ['ditto', '-c', '-k', '--keepParent', app]);
    assert.deepEqual(calls[1].slice(0, 4), ['xcrun', 'notarytool', 'submit', calls[0][5]]);
    assert.ok(calls[1].includes('--wait'));
  }
});

test('signed Mac ZIPs must match architecture, release, publisher, notary ticket and Gatekeeper', () => {
  const params = { arch: 'x64', team, version: '1.2.3' };
  const checks = [];
  const run = (...args) => {
    checks.push(args.join(' '));
    if (args[0] === 'lipo') return 'x86_64';
    if (args[0] === 'plutil') return params.version;
  };
  verifyMac('Hecue.app', params, run);
  assert.match(checks[2], /codesign --verify --deep --strict/);
  assert.match(checks[3], /anchor apple generic and identifier "io\.github\.minhechen\.hecue"/);
  assert.ok(checks[3].includes('certificate leaf[subject.OU] = "' + team + '"'));
  assert.match(checks[4], /stapler validate/);
  assert.match(checks[5], /spctl --assess --type execute/);
  assert.throws(() => verifyMac('Hecue.app', { ...params, arch: 'arm64' }, run));
  assert.throws(() => verifyMac('Hecue.app', { ...params, version: '1.2.4' }, run));
  for (let fail = 0; fail < 6; fail++) {
    checks.length = 0;
    assert.throws(() => verifyMac('Hecue.app', params, (...args) => {
      if (checks.length === fail) throw new Error('failed verification');
      return run(...args);
    }), /failed verification/);
  }
});
