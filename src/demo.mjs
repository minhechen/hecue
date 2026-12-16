// Entirely synthetic. The demo opens an in-memory database and never discovers local histories.
import { openStore } from './store.mjs';

export function demoStore() {
  const store = openStore();
  const now = Date.now();
  function chat(source, project, device, minutesAgo, ...messages) {
    const session = 'demo-' + minutesAgo;
    store.add(messages.map((text, i) => ({
      nativeId: String(i), session, role: i % 2 ? 'assistant' : 'user', text,
      at: new Date(now - (minutesAgo + messages.length - 1 - i) * 60_000).toISOString()
    })), { project, device, source });
  }
  chat('codex', 'Orbit', 'MacBook Pro', 2,
    'Designing offline search',
    'Keep a local index on each device. When a note changes, update the index in the same transaction. Search stays available on a plane or a train.',
    'Can we support partial matches in both English and Chinese?',
    'Yes. Use the `trigram` tokenizer in SQLite FTS5 for substrings of three or more characters.\n\n```sql\nCREATE VIRTUAL TABLE notes_fts\nUSING fts5(body, tokenize = \'trigram\');\n```\n\nFor shorter queries like “笔记”, fall back to a simple substring match.',
    'What happens when I open the laptop again?',
    'Pull changes since the last sync, update only the affected notes, and keep the current search results visible until the transaction commits.');
  chat('claude', 'Beacon', 'Studio PC', 19,
    'Keyboard shortcuts for the command menu',
    'Use Cmd + K on macOS and Ctrl + K elsewhere. Close on Escape and put focus back on the previous control.',
    'Can we open search with a single key?',
    'Use / when focus is outside text inputs. Include a visible shortcut hint for first-time visitors.');
  chat('cursor', 'Atlas', 'MacBook Pro', 51,
    'Map tiles on a slow connection',
    'Cache the last viewport and load new tiles from the center outward. The last map should stay visible when the network drops.');
  chat('claude', 'Orbit', 'Studio PC', 105,
    'Resolving edits across two devices',
    'Start with an append-only history and stable change IDs. Replaying a batch should never duplicate a note.',
    'What about concurrent edits?',
    'Keep both revisions and show a comparison before merging. Avoid making the clock decide which edit wins.');
  chat('codex', 'Atlas', 'Studio PC', 220,
    'Make the route planner accessible',
    'Offer a text itinerary with each stop and distance in order. Keyboard users can select a stop to highlight its marker.');
  chat('cursor', 'Orbit', 'MacBook Pro', 360,
    '中文搜索与高亮',
    '原文保留标点，搜索时忽略英文字母大小写。高亮命中片段时保留前后文，方便查看历史记录。');
  chat('codex', 'Beacon', 'MacBook Pro', 1480,
    'Reduce startup time for large workspaces',
    'We can render the previous session immediately. Rebuild the file tree in the background and measure time to the first interactive view.');
  chat('claude', 'Atlas', 'Studio PC', 1890,
    'Choose a format for trip exports',
    'Use GeoJSON for editable routes and GPX for GPS devices. Include timezone offsets in each timestamp.');
  chat('cursor', 'Beacon', 'MacBook Pro', 2880,
    'Color tokens for dark mode',
    'Define surface, text, border and accent variables. Test the focus ring and selected row against every background.');
  return store;
}
