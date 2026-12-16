import { createHash } from 'node:crypto';

// Each adapter whitelists visible text. Never serialize a whole hook, transcript
// row or arbitrary nested object: these often contain tool I/O or attachments.
function checkSource(source) {
  if (!['codex', 'claude', 'cursor'].includes(source)) {
    throw new TypeError('Expected source codex, claude or cursor');
  }
}

function id(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function message(session, role, text, timestamp, nativeId) {
  if (!id(session) || typeof text !== 'string' || !text.trim()) return [];
  const row = { session: id(session), role, text };
  if (id(nativeId)) row.nativeId = id(nativeId);
  if (typeof timestamp === 'number' || id(timestamp)) {
    const date = new Date(timestamp);
    if (Number.isFinite(date.getTime())) row.at = date.toISOString();
  }
  return [row];
}

export function parseHook(source, event) {
  checkSource(source);
  if (!event || typeof event !== 'object') return [];
  const kind = event.hook_event_name;
  const cursor = source === 'cursor';
  const session = cursor ? event.conversation_id ?? event.session_id : event.session_id;
  const turn = cursor ? event.generation_id : event.turn_id ?? event.prompt_id;

  if (kind === (cursor ? 'beforeSubmitPrompt' : 'UserPromptSubmit')) {
    return message(session, 'user', event.prompt, event.timestamp, turn);
  }
  if (kind === (cursor ? 'afterAgentResponse' : 'Stop')) {
    const answer = cursor ? event.text : event.last_assistant_message;
    return message(session, 'assistant', answer, event.timestamp, turn);
  }
  return [];
}

function blocks(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(b => ['text', 'Text', 'input_text', 'output_text'].includes(b?.type) && typeof b.text === 'string')
    .map(b => b.text).join('\n');
}

const setup = /^(?:# AGENTS\.md instructions\b|<(?:environment_context|permissions|turn_aborted|subagent_notification|INSTRUCTIONS|system-reminder|task-notification|local-command-[\w-]+|command-name)\b)/i;

function userText(text) {
  if (typeof text !== 'string' || setup.test(text.trimStart())) return '';
  if (!text.trimStart().startsWith('<send_user_message_question_reply>')) return text;
  const match = text.trim().match(/^<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>$/);
  if (!match) return '';
  try {
    const replies = JSON.parse(match[1]);
    return replies.map(r => r?.answer).filter(v => typeof v === 'string').join('\n');
  } catch {
    return '';
  }
}

function codex(lines, fallback, watch) {
  let session = fallback;
  let subagent = false;
  const out = [];
  const primary = new Set();
  let pending;
  for (const [line, row] of lines) {
    const p = row.payload;
    if (row.type === 'session_meta') {
      pending = undefined;
      session = id(p?.id) ?? fallback;
      // Spawned Codex threads can live alongside human-authored rollouts.
      // Their "user" turns can include private instructions from a parent.
      const source = p?.source;
      subagent = source === 'subagent' || source === 'sub_agent' ||
        Boolean(source && (Object.hasOwn(source, 'subagent') || Object.hasOwn(source, 'sub_agent')));
      continue;
    }
    if (subagent || !p) continue;
    if (row.type === 'turn_context' || (row.type === 'event_msg' &&
        ['task_started', 'task_complete', 'turn_aborted'].includes(p.type))) pending = undefined;
    let role, text, layer;
    let data = p;
    if (row.type === 'event_msg' && p.type === 'item_completed') {
      layer = 'item';
      data = p.item;
      if (data?.type === 'UserMessage' || data?.type === 'userMessage') role = 'user';
      else if (data?.type === 'AgentMessage' || data?.type === 'agentMessage') role = 'assistant';
      else continue;
      text = blocks(data.content) || data.text;
    } else if (row.type === 'event_msg' && ['user_message', 'agent_message'].includes(p.type)) {
      layer = 'legacy';
      role = p.type === 'user_message' ? 'user' : 'assistant';
      text = p.message;
    } else if (row.type === 'response_item' && p.type === 'message') {
      if (pending && ['user', 'assistant'].includes(p.role) && pending.result.role !== p.role) pending = undefined;
      // With a live file, a model input may precede its visible event by a
      // poll. Importing that incomplete turn would leave a permanent copy.
      if (watch) continue;
      layer = 'response';
      role = p.role;
      text = blocks(p.content);
    } else continue;

    if (!['user', 'assistant'].includes(role)) continue;
    if (role === 'assistant' && data.phase && !['final_answer', 'finalAnswer', 'FinalAnswer'].includes(data.phase)) continue;
    if (role === 'user') text = userText(text);
    const [result] = message(session, role, text, row.timestamp, id(data.id) ?? 'line-' + line);
    if (!result) continue;

    // Model input records are a fallback, not another visible turn.
    const stream = session + ':' + role;
    const entry = { layer, stream, result };
    if (layer !== 'response') {
      primary.add(stream);
      // Pair adjacent visible copies once. A later turn can repeat the exact
      // same prompt or answer, even in files that mix event formats.
      entry.turn = id(p.turn_id) ?? id(data.turn_id);
      if (pending && pending.layer !== layer && pending.stream === stream && pending.result.text === text &&
          (!pending.turn || !entry.turn || pending.turn === entry.turn)) {
        if (layer === 'item') {
          // A previous watch poll may have saved the legacy copy already.
          if (pending.result.nativeId !== result.nativeId) result.legacyNativeId = pending.result.nativeId;
          pending.result = result;
        }
        pending = undefined;
        continue;
      }
      pending = entry;
    }
    out.push(entry);
  }
  return out.filter(({ layer, stream }) => layer !== 'response' || !primary.has(stream))
    .map(entry => entry.result);
}

function chatRows(source, lines, fallback) {
  const out = [];
  for (const [line, row] of lines) {
    if (row.isMeta || row.isSidechain || row.isCompactSummary || row.toolUseResult || row.isApiErrorMessage) continue;
    const role = source === 'claude' ? row.type : row.role ?? row.message?.role;
    if (!['user', 'assistant'].includes(role)) continue;
    if (row.type && ![role, 'message'].includes(row.type)) continue;
    if (row.message?.type && row.message.type !== 'message') continue;
    if (row.message?.role && row.message.role !== role) continue;
    const session = id(row.sessionId) ?? id(row.conversation_id) ?? id(row.session_id) ?? fallback;
    let text = blocks(row.message?.content ?? row.content);
    if (role === 'user') {
      if (source === 'cursor' && text.includes('<user_query>')) {
        text = text.match(/<user_query>([\s\S]*?)<\/user_query>/)?.[1].trim() ?? '';
      }
      text = userText(text);
    }
    out.push(...message(session, role, text, row.timestamp, id(row.uuid) ?? id(row.id) ?? 'line-' + line));
  }
  return out;
}

// Cursor exports Markdown with bold role labels after a horizontal rule.
// Only consume a rule if it introduces the next role outside a code block.
function cursorMarkdown(text, session) {
  const rows = [];
  const lines = text.split(/\r?\n/);
  let role, fence, start, end;
  function flush() {
    if (!role) return;
    const body = lines.slice(start, end).join('\n').trim();
    rows.push(...message(session, role, body, undefined, 'line-' + start));
  }
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i].match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && lines[i].trim() === marker[1]) fence = undefined;
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    const label = lines[i].trim().match(/^\*\*(User|Cursor|Assistant)\*\*$/i);
    if (!label) continue;
    let j = i - 1;
    while (j >= 0 && !lines[j].trim()) j--;
    if (j >= 0 && !/^(?:-{3,}|\*{3,}|_{3,})$/.test(lines[j].trim())) continue;
    end = Math.max(j, 0);
    flush();
    role = label[1].toLowerCase() === 'user' ? 'user' : 'assistant';
    start = i + 1;
  }
  end = lines.length;
  flush();
  return rows;
}

function* jsonLines(text) {
  let n = 0;
  for (const line of text.split('\n')) {
    n++;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      // A writer may still be appending to the last line.
      continue;
    }
    if (row && typeof row === 'object' && !Array.isArray(row)) yield [n, row];
  }
}

export function parseTranscript(source, text, fallbackSession, { watch = false } = {}) {
  checkSource(source);
  if (typeof text !== 'string') throw new TypeError('Expected a UTF-8 transcript string');
  text = text.replace(/^\uFEFF/, '');
  const fallback = id(fallbackSession) ?? createHash('sha256').update(text).digest('hex');
  if (source === 'cursor' && /^(?:# |\*\*User\*\*|---|_?Exported on )/.test(text.trimStart())) {
    return cursorMarkdown(text, fallback);
  }
  const lines = jsonLines(text);
  return source === 'codex' ? codex(lines, fallback, watch) : chatRows(source, lines, fallback);
}
