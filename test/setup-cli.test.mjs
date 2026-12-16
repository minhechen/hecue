import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));

async function setupLink(stdout) {
  // Keep the private link out of diagnostics, including assertion failures.
  for await (const line of createInterface({ input: stdout })) {
    const match = line.match(/http:\/\/127\.0\.0\.1:\d+\/#[\w-]{43}(?=\s|$)/);
    if (match) return new URL(match[0]);
  }
  throw new Error('Setup stopped before printing a local link');
}

test('setup --no-open takes a fresh home from discovery to first search without init', async t => {
  const home = mkdtempSync(join(tmpdir(), 'hecue-first-run-'));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  const env = {
    HOME: home, USERPROFILE: home, HECUE_HOME: join(home, 'archive'),
    TEMP: home, TMP: home, TMPDIR: home,
  };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  // Verify the child sees the isolated home before allowing discovery.
  const actual = execFileSync(process.execPath, ['-p', 'require("node:os").homedir()'], {
    env, cwd: home, encoding: 'utf8',
  });
  assert.equal(actual.trim(), home);
  const folder = join(home, '.codex', 'sessions', '2026', '12', '16');
  mkdirSync(folder, { recursive: true });
  const transcript = [
    { type: 'session_meta', payload: { id: 'first-run-session' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'Where are the bookmarks?' } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'Check the sidebar.' } },
  ];
  writeFileSync(join(folder, 'rollout-first-run.jsonl'), transcript.map(r => JSON.stringify(r)).join('\n'));

  const start = performance.now();
  const child = spawn(process.execPath, [cli, 'setup', '--no-open'], {
    env, cwd: home, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 30000, killSignal: 'SIGKILL',
  });
  const closed = new Promise(resolve => child.once('close', resolve));
  try {
    await once(child, 'spawn');
    const { origin, hash } = await setupLink(child.stdout);
    async function api(route, body) {
      const response = await fetch(origin + '/api/' + route, {
        method: body ? 'POST' : 'GET',
        headers: { Origin: origin, 'X-Hecue-Token': hash.slice(1), 'Content-Type': 'application/json' },
        body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      assert.equal(response.status, 200, route);
      return response.json();
    }
    const { sources } = await api('setup');
    const files = sources.find(s => s.source === 'codex').files;
    assert.equal(files.length, 1);
    const selection = { id: files[0].id, project: 'Reader' };
    const preview = await api('setup/preview', selection);
    assert.equal(preview.messages, 2);
    assert.match(preview.sample, /bookmarks/);
    const status = await api('status');
    assert.equal(status.messages, 0);
    assert.ok(status.device);
    const result = await api('setup/import', { ...selection, previewId: preview.previewId });
    assert.equal(result.imported, 2);
    const found = await api('sessions?q=bookmarks+sidebar&match=thread');
    assert.equal(found.total, 1);
    assert.equal(found.sessions[0].id, result.sessionId);
    assert.equal(found.sessions[0].device, status.device);
    assert.equal(found.sessions[0].project, selection.project);
    t.diagnostic('CLI launch to first search with two synthetic messages took ' +
      Math.round(performance.now() - start) + ' ms');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
});
