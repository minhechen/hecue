// Drive the installed CLI with synthetic events and two disposable homes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const key = randomBytes(32).toString('base64url');
const root = mkdtempSync(join(tmpdir(), 'hecue-demo-'));
const shared = join(root, 'encrypted');

function run(device, args, input = '') {
  const home = join(root, device);
  const env = { HOME: home, USERPROFILE: home, TEMP: root, TMP: root, TMPDIR: root, HECUE_KEY: key };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  return execFileSync(process.execPath, [entry, ...args, '--home', home], {
    encoding: 'utf8', input, env, cwd: root, stdio: 'pipe', windowsHide: true,
  }).trim();
}

function read(device) {
  const request = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'sample', version: '1' } } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/call', params: { name: 'search_history', arguments: { query: 'offline' } } },
  ].map(event => JSON.stringify({ jsonrpc: '2.0', ...event })).join('\n');
  const output = run(device, ['mcp', '--project', 'Orbit'], request + '\n');
  const result = JSON.parse(output.split('\n').at(-1)).result;
  const { sessions } = JSON.parse(result.content[0].text);
  return sessions.map(({ device, source, snippet }) => {
    const client = { codex: 'Codex', cursor: 'Cursor' }[source];
    return device + ' · ' + client + ' · ' + snippet;
  });
}

try {
  console.log('Hecue demo · Two simulated devices, synthetic messages, encrypted local exchange');
  for (const device of ['Laptop', 'Desktop']) run(device, ['init', '--device', device]);
  const session = { session_id: 'example', turn_id: 'turn-1' };
  const prompt = 'How should we search offline?';
  run('Laptop', ['hook', 'codex', '--project', 'Orbit'], JSON.stringify({
    ...session, hook_event_name: 'UserPromptSubmit', prompt,
  }));
  for (const device of ['Laptop', 'Desktop']) run(device, ['sync', shared]);
  const matches = read('Desktop');
  assert.deepEqual(matches, ['Laptop · Codex · ' + prompt]);
  console.log('\n1. Desktop finds the laptop prompt before Codex replies.');
  console.log('Desktop · MCP search_history("offline")');
  console.log(matches[0]);

  run('Laptop', ['hook', 'codex', '--project', 'Orbit'], JSON.stringify({
    ...session, hook_event_name: 'Stop', last_assistant_message: 'Store an offline index on each device.',
  }));
  run('Desktop', ['hook', 'cursor', '--project', 'Orbit'], JSON.stringify({
    conversation_id: 'second', generation_id: '1', hook_event_name: 'beforeSubmitPrompt',
    prompt: 'Can offline search handle Chinese text?',
  }));
  for (const device of ['Desktop', 'Laptop', 'Desktop']) run(device, ['sync', shared]);
  const results = read('Laptop');
  assert.equal(results.length, 2);
  assert.deepEqual(results, read('Desktop'));
  console.log('\n2. The Codex reply and a Cursor follow-up sync both ways.');
  console.log('Laptop · MCP search_history("offline")');
  console.log(results.join('\n'));

  // Exercise the same startup protocol a client uses. No AI account,
  // existing hooks, network requests or model output are involved.
  const event = JSON.stringify({hook_event_name:'SessionStart',source:'startup',session_id:'fresh'});
  const startup = project => JSON.parse(run('Desktop',[
    'restore','claude','--project',project,'--remote-only',
  ],event));
  const context = startup('Orbit').hookSpecificOutput.additionalContext;
  assert.ok(context.includes(prompt));
  assert.match(context,/Store an offline index on each device\./);
  assert.doesNotMatch(context,/Chinese text/);
  assert.deepEqual(startup('Atlas'),{});
  console.log('\n3. Simulated Claude Code startup on Desktop · received only');
  console.log('Orbit · Codex prompt and reply included. Local Cursor follow-up excluded.');
  console.log('Atlas · No context returned.');
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
console.log('\nBoth devices agree. Temporary data removed.');
