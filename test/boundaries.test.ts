import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkBoundaries } from '../tools/boundaries.ts';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'hecue-imports-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(file: string, content: string) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  for (const name of ['kernel', 'contracts']) {
    write(`packages/${name}/package.json`, JSON.stringify({ name: `@hecue/${name}`, exports: './src/index.ts' }));
  }
  write('packages/contracts/src/index.ts', 'export type Task = { id: string }');
  write('packages/kernel/src/index.ts', "import type { Task } from '@hecue/contracts'");
  return { root, write };
}

test('A01/A02 allow contracts as types, but reject an indirect provider or driver', t => {
  const { root, write } = fixture(t);
  write('packages/kernel/src/index.ts', "export * from './action.ts'");
  write('packages/kernel/src/action.ts', "import type { Task } from '@hecue/contracts'");
  assert.deepEqual(checkBoundaries(root), []);
  for (const [source, target] of [
    ["import { client } from 'model-client'", 'model-client'],
    ["export * from 'node:sqlite'", 'node:sqlite'],
    ["const load = () => import('browser-driver')", 'browser-driver'],
    ["const load = () => import(provider)", 'computed'],
    ["import { schema } from '@hecue/contracts'", '@hecue/contracts'],
    ["import { type Task } from '@hecue/contracts'", '@hecue/contracts'],
  ] as const) {
    write('packages/kernel/src/action.ts', source);
    const errors = checkBoundaries(root).join('\n');
    assert.match(errors, /A01.*A02.*kernel\/src\/index\.ts.*action\.ts/);
    assert.ok(errors.includes(target), errors);
  }
});

test('A09 reports a cycle through workspace imports, type edges and re-exports', t => {
  const { root, write } = fixture(t);
  write('packages/contracts/src/index.ts', "export * from './shared.ts'");
  write('packages/contracts/src/shared.ts', "export type Link = import('@hecue/kernel').Item");
  assert.match(checkBoundaries(root).join('\n'), /A09.*kernel.*contracts.*shared\.ts.*kernel/);
});

test('A12 rejects a dependency on a scenario, even through a relative path', t => {
  const { root, write } = fixture(t);
  write('examples/journey.ts', 'export const check = true');
  write('packages/kernel/src/index.ts', "import '../../../examples/journey.ts'");
  assert.match(checkBoundaries(root).join('\n'), /A12.*examples\/journey\.ts/);
});

test('N01 accepts a generic name and flags a reserved alias in a public example', t => {
  const { root, write } = fixture(t);
  const rules = ['ember-lens-424', 'apt'];
  write('examples/adapter.md', 'Use a storage adapter.');
  assert.deepEqual(checkBoundaries(root, rules), []);
  write('examples/adapter.md', 'Use a storage adapter.\nTry hecueEmberLens424.');
  assert.match(checkBoundaries(root, rules).join('\n'), /N01.*examples\/adapter\.md:2/);
  write('packages/other/package.json', '{"name":"@hecue/kernel"}');
  assert.match(checkBoundaries(root).join('\n'), /N01.*@hecue\/kernel/);
});

test('N02 distinguishes brand prose from documented selectors, labels, paths and variables', t => {
  const { root, write } = fixture(t);
  const valid = [
    '# Hecue', 'Use Hecue. Choose `hecue` or `hecue:plan` from the list. From Hecue.',
    'Use `@hecue`, `/hecue`, `$hecue` or `$hecue:verify`. See [Hecue](https://example.com/hecue).',
    'Run `hecue --help`. See `@hecue/contracts`, `hecue/sdk`, `.hecue` and `HECUE_HOME`.',
    '```sh', 'cd hecue', 'hecue actions', '```',
  ];
  write('README.md', valid.join('\n'));
  assert.deepEqual(checkBoundaries(root), []);
  for (const [i, wrong] of ['Use hecue to verify.', 'Open `@Hecue`.', 'Try `$hecue:Plan`.',
    'Type `/HECUE`.', 'Select `Hecue`.', 'Choose `Hecue:plan`.', 'Set `hecue_HOME`.'].entries()) {
    write('docs/new.md', [...valid, wrong].join('\n'));
    const errors = checkBoundaries(root);
    assert.equal(errors.length, 1, 'case ' + i);
    assert.ok(errors[0]!.includes('N02') && errors[0]!.endsWith('docs/new.md:' + (valid.length + 1)));
  }
});

test('the CLI distinguishes a skipped name check from a private-list check', t => {
  const { root, write } = fixture(t);
  const tool = fileURLToPath(new URL('../tools/boundaries.ts', import.meta.url));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [tool, ...args], { cwd: root, encoding: 'utf8' });
  const baseline = run();
  assert.equal(baseline.status, 0, baseline.stderr);
  assert.match(baseline.stdout, /reserved names not checked/);
  write('.local/names.txt', '# Private identifiers\nember-lens-424\n');
  const clean = run('--reserved', '.local/names.txt');
  assert.equal(clean.status, 0, clean.stderr);
  write('README.md', 'Run the hecue-ember_lens424 command.');
  const violation = run('--reserved', '.local/names.txt');
  assert.equal(violation.status, 1);
  assert.match(violation.stderr, /N01.*README\.md:1/);
});
