import { restoreContext } from './restore.mjs';

const files = {
  codex: '.codex/hooks.json',
  claude: '.claude/settings.local.json',
  cursor: '.cursor/hooks.json',
};

function checkSource(source) {
  if (typeof source !== 'string' || !Object.hasOwn(files,source)) {
    throw new TypeError('Expected source codex, claude or cursor');
  }
}

// Only generate the fragment. Keep the caller's shell quoting intact and
// leave any existing settings and capture hooks in place when merging it.
export function restoreConfig(source, command) {
  checkSource(source);
  if (typeof command !== 'string' || !command.trim() || /[\0\r\n]/.test(command)) {
    throw new TypeError('Expected a single-line restore command');
  }
  const timeout = 5;
  const config = source === 'cursor'
    ? { version:1, hooks:{ sessionStart:[{ command, timeout }] } }
    : { hooks:{ SessionStart:[{ matcher:'startup', hooks:[{ type:'command', command, timeout }] }] } };
  return { file:files[source], config };
}

// The hook event identifies the new session. The trusted caller chooses the
// project and disclosure rules. Do not import paths or other input as text.
export function restoreHook(store, source, payload, options = {}) {
  checkSource(source);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
      payload.agent_id || payload.parent_session_id || payload.is_background_agent) return null;
  const cursor = source === 'cursor';
  if (payload.hook_event_name !== (cursor ? 'sessionStart' : 'SessionStart')) return null;
  // Cursor's sessionStart fires on creation and has no required source.
  // Other clients also dispatch on resume, fork, clear and compaction.
  if ((!cursor || payload.source !== undefined) && payload.source !== 'startup') return null;
  const id = cursor ? payload.conversation_id ?? payload.session_id : payload.session_id;
  if (typeof id !== 'string' || !id.trim() || id.length > 1024 || /[\x00-\x1f]/.test(id) ||
      (cursor && payload.session_id != null && payload.session_id !== id)) return null;
  const { project, remoteOnly, maxAgeDays } = options;
  if (typeof project !== 'string' || !project.trim()) return null;
  const result = restoreContext(store,{ project, remoteOnly, maxAgeDays, excludeSession:id.trim() });
  if (!result) return null;
  return cursor
    ? { additional_context:result.text }
    : { hookSpecificOutput:{ hookEventName:'SessionStart', additionalContext:result.text } };
}
