// Exercise the real CLI with two disposable local databases and a shared folder.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = mkdtempSync(join(tmpdir(), 'ai-context-hub-'));
const entry = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const key = execFileSync(process.execPath, [entry, 'keygen'], {encoding:'utf8'}).trim();
const shared = join(root, 'encrypted');
function run(device, args, input = '') {
  return execFileSync(process.execPath, [entry, ...args, '--home', join(root, device)], {
    encoding: 'utf8', input, env: { ...process.env, AI_CONTEXT_HUB_KEY: key }
  }).trim();
}
function exchange(from, to) {
  for (const device of [from, to]) console.log(device, run(device, ['sync', shared]));
}
function read(device) {
  const request = [
    { id:1, method:'initialize', params:{ protocolVersion:'2025-11-25', capabilities:{}, clientInfo:{ name:'sample', version:'1' } } },
    { method:'notifications/initialized' },
    { id:2, method:'tools/call', params:{ name:'search_history', arguments:{query:'offline'} } }
  ].map(event => JSON.stringify({ jsonrpc:'2.0', ...event })).join('\n');
  const output = run(device, ['mcp', '--project', 'Orbit'], request + '\n');
  const result = JSON.parse(output.split('\n').at(-1)).result;
  const { sessions } = JSON.parse(result.content[0].text);
  return sessions.map(s => s.device + ' · ' + s.source + ' · ' + s.snippet);
}
try {
  for (const device of ['Laptop','Desktop']) run(device, ['init','--device',device]);
  console.log('\n1. Send a prompt on the laptop. The desktop can find it before the answer arrives.');
  const session = {session_id:'example', turn_id:'turn-1'};
  run('Laptop', ['hook','codex','--project','Orbit'], JSON.stringify({
    ...session, hook_event_name:'UserPromptSubmit', prompt:'How should we search offline?'
  }));
  exchange('Laptop','Desktop');
  const matches = read('Desktop');
  assert.equal(matches.length,1);
  console.log(matches[0]);
  console.log('\n2. The answer arrives. Another tool on the desktop contributes a follow-up.');
  run('Laptop', ['hook','codex','--project','Orbit'], JSON.stringify({
    ...session, hook_event_name:'Stop', last_assistant_message:'Store an offline index on each device.'
  }));
  run('Desktop', ['hook','cursor','--project','Orbit'], JSON.stringify({
    conversation_id:'second', generation_id:'1', hook_event_name:'beforeSubmitPrompt',
    prompt:'Can offline search handle Chinese text?'
  }));
  exchange('Desktop','Laptop');
  console.log('Desktop', run('Desktop',['sync',shared]));
  const results = read('Laptop');
  assert.equal(results.length, 2);
  assert.deepEqual(results, read('Desktop'));
  console.log(results.join('\n'));
  console.log('\nBoth devices agree. The temporary stores and exchange will now be removed.');
} finally {
  rmSync(root, {recursive:true,force:true});
}
