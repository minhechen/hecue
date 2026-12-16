import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHook, parseTranscript } from '../src/capture.mjs';
import { openStore } from '../src/store.mjs';

const jsonl = (...rows) => rows.map(row => JSON.stringify(row)).join('\n');
const block = text => ({ type: 'text', text });
const timestamp = '2026-03-10T12:34:56.000Z';
const meta = { type: 'session_meta', payload: { id: 'thread-1' } };
const event = payload => ({ timestamp, type: 'event_msg', payload });
const item = data => event({ type: 'item_completed', item: data });
const raw = (role, text, phase) => ({
  type: 'response_item', payload: { type: 'message', role, phase, content: [block(text)] },
});

test('Codex reads new visible items, unwraps human replies, and omits model context', () => {
  const reply = '<send_user_message_question_reply>\n[{"answer":"A"},{"answer":"B"}]\n</send_user_message_question_reply>';
  const text = jsonl(
    meta,
    raw('user', 'injected environment'),
    raw('user', '为什么？'),
    item({ type: 'UserMessage', id: '1', content: [block('为什么？'), { type: 'image', data: 'IGNORE' }] }),
    item({ type: 'UserMessage', content: [block(reply)] }),
    raw('assistant', 'result', 'final_answer'),
    item({ type: 'Reasoning', content: [block('IGNORE')] }),
    item({ type: 'CommandExecution', text: 'IGNORE' }),
    item({ type: 'AgentMessage', phase: 'commentary', content: [block('IGNORE')] }),
    item({ type: 'AgentMessage', id: '2', phase: 'final_answer', content: [block('result')] }),
    event({ type: 'agent_message', message: 'result' }),
  );
  assert.deepEqual(parseTranscript('codex', text), [
    { session: 'thread-1', nativeId: '1', role: 'user', text: '为什么？', at: timestamp },
    { session: 'thread-1', nativeId: 'line-5', role: 'user', text: 'A\nB', at: timestamp },
    { session: 'thread-1', nativeId: '2', role: 'assistant', text: 'result', at: timestamp },
  ]);
});

test('Codex handles legacy and raw-only files, repeated prompts, and a partial write', () => {
  const legacy = jsonl(meta, event({ type: 'user_message', message: 'go' }),
    event({ type: 'agent_message', message: 'OK' }), raw('assistant', 'OK'),
    event({ type: 'user_message', message: 'go' }));
  const rows = parseTranscript('codex', '\uFEFF' + legacy + '\n{"payload":{');
  assert.deepEqual(rows.map(m => m.text), ['go', 'OK', 'go']);
  assert.notEqual(rows[0].nativeId, rows[2].nativeId);
  const rawOnly = jsonl(meta, raw('developer', 'IGNORE'), raw('user', '# AGENTS.md instructions'),
    raw('user', '<environment_context>IGNORE'), raw('user', '<send_user_message_question_reply>!'),
    raw('user', 'hello'), raw('assistant', 'hello again'));
  assert.deepEqual(parseTranscript('codex', rawOnly).map(m => m.text), ['hello', 'hello again']);
});

test('Codex omits nested subagent prompts and resumes at the next human session', () => {
  const child = { type: 'session_meta', payload: {
    id: 'child', source: { subagent: { thread_spawn: { parent_thread_id: 'thread-1' } } },
  } };
  const text = jsonl(child, raw('user', 'internal context'), event({ type: 'user_message', message: 'task' }),
    item({ type: 'AgentMessage', text: 'internal reply' }), meta, event({ type: 'user_message', message: 'hello' }));
  for (const watch of [true, false]) {
    assert.deepEqual(parseTranscript('codex', text, 'demo', { watch }).map(m => m.text), ['hello']);
  }
});

test('Codex watch waits for visible events even if a poll splits a turn', () => {
  const read = text => parseTranscript('codex', text, 'demo', { watch: true });
  let text = jsonl(meta, raw('user', 'injected context'), raw('user', 'hello'));
  assert.deepEqual(read(text), []);
  text += '\n' + jsonl(item({ type: 'UserMessage', id: 'prompt', content: [block('hello')] }),
    raw('assistant', 'hi', 'final_answer'));
  const first = read(text);
  assert.deepEqual(first.map(m => m.text), ['hello']);
  text += '\n' + jsonl(event({ type: 'agent_message', message: 'hi' }));
  assert.deepEqual(read(text).map(m => m.text), ['hello', 'hi']);
  assert.deepEqual(read(text)[0], first[0]);
});

test('Codex pairs visible copies once, keeping repeated prompts and answers across turns', () => {
  const prompt = event({ type: 'user_message', message: 'go' });
  const reply = event({ type: 'agent_message', message: 'OK' });
  const file = jsonl(meta, item({ type: 'UserMessage', id: 'p', text: 'go' }), prompt,
    reply, raw('assistant', 'OK'), item({ type: 'AgentMessage', id: 'a', text: 'OK' }),
    prompt, reply);
  for (const watch of [false, true]) {
    const rows = parseTranscript('codex', file, 'demo', { watch });
    assert.deepEqual(rows.map(row => row.text), ['go', 'OK', 'go', 'OK']);
    assert.deepEqual(rows.map(row => row.nativeId), ['p', 'a', 'line-7', 'line-8']);
    assert.equal(rows[1].legacyNativeId, 'line-4');
  }
});

test('Codex never pairs across a new session, another speaker or a turn boundary', () => {
  const first = event({ type: 'user_message', message: 'go' });
  const second = item({ type: 'UserMessage', text: 'go' });
  for (const boundary of [meta, event({ type: 'agent_message', message: 'OK' }), raw('assistant', 'OK'),
    event({ type: 'task_started' }), { type: 'turn_context', payload: {} }]) {
    for (const watch of [false, true]) {
      const rows = parseTranscript('codex', jsonl(meta, first, boundary, second), 'demo', { watch });
      assert.equal(rows.filter(row => row.role === 'user').length, 2);
    }
  }
  const file = jsonl(meta, event({ ...first.payload, turn_id: 'one' }), event({ ...second.payload, turn_id: 'two' }));
  assert.equal(parseTranscript('codex', file).length, 2);
});

test('Codex watch split between visible records preserves local, synced and one-shot identities', t => {
  const opts = { source: 'codex', project: 'Demo' };
  const db = openStore(), mirror = openStore(), batch = openStore();
  t.after(() => { db.close(); mirror.close(); batch.close(); });
  const prefix = jsonl(meta, event({ type: 'user_message', message: 'go' }));
  const file = prefix + '\n' + jsonl(item({ type: 'UserMessage', id: 'p', text: 'go' }));
  const watch = text => parseTranscript('codex', text, 'demo', { watch: true });
  assert.equal(db.add(watch(prefix), opts), 1);
  const original = db.outbound();
  mirror.insert(original[0]);
  const complete = parseTranscript('codex', file);
  assert.equal(complete[0].nativeId, 'p');
  assert.equal(batch.add(complete, opts), 1);
  assert.ok(!Object.hasOwn(batch.outbound()[0], 'legacyNativeId'));
  for (const store of [db, mirror, batch]) {
    assert.equal(store.add(watch(file), opts), 0);
    assert.equal(store.add(complete, opts), 0);
    assert.equal(store.status().messages, 1);
  }
  assert.deepEqual(db.outbound(), original);
  assert.deepEqual(mirror.outbound(), []);
});

test('Claude Code reads mixed text blocks and ignores tool calls, sidechains and metadata', () => {
  const base = { sessionId: 'c1', type: 'user', message: { role: 'user', content: 'hello' } };
  const result = parseTranscript('claude', jsonl(
    { ...base, uuid: 'abc', timestamp },
    { ...base, isSidechain: true }, { ...base, isMeta: true }, { ...base, isCompactSummary: true },
    { ...base, message: { content: [{ type: 'tool_result', content: [block('IGNORE')] }] } },
    { ...base, type: 'assistant', message: { role: 'assistant', content: [
      { type: 'thinking', text: 'IGNORE' }, block('one'), { type: 'tool_use', input: 'IGNORE' }, block('two'),
    ] } },
  ));
  assert.deepEqual(result, [
    { session: 'c1', nativeId: 'abc', role: 'user', text: 'hello', at: timestamp },
    { session: 'c1', nativeId: 'line-6', role: 'assistant', text: 'one\ntwo' },
  ]);
});

test('Cursor JSONL isolates the query, drops unrelated roles and uses the file identity', () => {
  const result = parseTranscript('cursor', jsonl(
    { role: 'user', message: { content: [block('<files>ignore</files>'), block('<user_query>\n你好\n</user_query>')] } },
    { role: 'tool', content: 'IGNORE' },
    { role: 'assistant', type: 'thinking', content: 'IGNORE' },
    { role: 'assistant', message: { type: 'tool_use', content: 'IGNORE' } },
    { role: 'assistant', message: { content: [block('world')] } },
  ), 'conversation-1');
  assert.deepEqual(result.map(m => [m.session, m.text]), [['conversation-1', '你好'], ['conversation-1', 'world']]);
});

test('Cursor Markdown keeps code fences and horizontal rules inside answers', () => {
  const code = '```text\n---\n**User**\n```\n---\nend';
  const text = '# Title\n\n_Exported on 01/01/2026 from Cursor_\n---\n\n**User**\n\n问\n\n---\n\n**Cursor**\n\n' + code;
  const result = parseTranscript('cursor', text);
  assert.deepEqual(result.map(m => m.text), ['问', code]);
  assert.deepEqual(parseTranscript('cursor', text), result);
});

for (const source of ['codex', 'claude', 'cursor']) {
  test(source + ' captures only expected prompt/answer fields and requires a conversation ID', () => {
    const cursor = source === 'cursor';
    const meta = cursor ? { conversation_id: 's', generation_id: 'g' }
      : { session_id: 's', [source === 'claude' ? 'prompt_id' : 'turn_id']: 'g' };
    const user = { hook_event_name: cursor ? 'beforeSubmitPrompt' : 'UserPromptSubmit', prompt: '  hello' };
    const reply = { hook_event_name: cursor ? 'afterAgentResponse' : 'Stop',
      [cursor ? 'text' : 'last_assistant_message']: 'yes', timestamp };
    assert.deepEqual(parseHook(source, { ...meta, ...user, attachments: ['IGNORE'] }),
      [{ session: 's', role: 'user', text: '  hello', nativeId: 'g' }]);
    assert.deepEqual(parseHook(source, { ...meta, ...reply }),
      [{ session: 's', role: 'assistant', text: 'yes', nativeId: 'g', at: timestamp }]);
    assert.deepEqual(parseHook(source, { ...meta, ...reply, hook_event_name: 'afterAgentThought' }), []);
    assert.deepEqual(parseHook(source, user), []);
    assert.deepEqual(parseHook(source, { ...meta, ...user, prompt: { text: 'IGNORE' } }), []);
  });
}

test('unsupported sources fail without echoing transcript content', () => {
  assert.throws(() => parseTranscript('other', 'IGNORE'), /Expected source/);
  assert.throws(() => parseHook('other', {}), /Expected source/);
});

test('desktop Codex assistant blocks with capitalized Text survive watch mode', () => {
  const text = jsonl(meta, item({type:'AgentMessage', id:'answer', phase:'final_answer',
    content:[{type:'Text',text:'This is the response.'}]}), raw('assistant','This is the response.','final_answer'));
  for (const watch of [true,false]) {
    const rows = parseTranscript('codex',text,'sample',{watch});
    assert.equal(rows.length,1);
    assert.equal(rows[0].nativeId,'answer');
    assert.equal(rows[0].text,'This is the response.');
  }
});
