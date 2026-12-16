'use strict';

const labels = {
  filters: ['Filters', '筛选'],
  all: ['All conversations', '全部对话'],
  source: ['Sources', '来源'],
  device: ['Devices', '设备'],
  deviceCount: ['devices', '台设备'],
  project: ['Projects', '项目'],
  search: ['Search conversations, messages…', '搜索对话、消息…'],
  match: ['Find all search terms in', '所有关键词的匹配范围'],
  sameMessage: ['Same message', '同一条消息'],
  wholeChat: ['Whole chat', '整段对话'],
  splitTerms: ['Your keywords may appear in separate messages.', '关键词可能分散在同一段对话的不同消息中。'],
  tryThread: ['Search across messages', '在整段对话中搜索'],
  demo: ['Demo', '演示'],
  shareSearch: ['Share search', '分享搜索'],
  sharedSearch: ['Search link copied', '搜索链接已复制'],
  shareError: ['Couldn’t copy the link. Check clipboard access.', '无法复制链接，请检查剪贴板权限。'],
  refresh: ['Refresh', '刷新'],
  refreshed: ['Up to date', '已刷新'],
  light: ['Switch to light mode', '切换浅色模式'],
  dark: ['Switch to dark mode', '切换深色模式'],
  language: ['切换为中文', 'Switch to English'],
  keys: ['Keyboard shortcuts', '键盘快捷键'],
  shortcuts: ['Shortcuts', '快捷键'],
  focusSearch: ['Focus search', '定位到搜索框'],
  navigate: ['Next / previous conversation', '下一条 / 上一条对话'],
  close: ['Close', '关闭'],
  escape: ['Back or clear search', '返回或清空搜索'],
  sessions: ['Conversations', '对话'],
  transcript: ['Transcript', '对话内容'],
  clear: ['Clear filters', '清空筛选'],
  copy: ['Copy context', '复制上下文'],
  copyMessage: ['Copy message', '复制消息'],
  copied: ['Context copied', '上下文已复制'],
  copiedMessage: ['Message copied', '消息已复制'],
  copyError: ['Couldn’t access the clipboard. Select text and copy manually.', '无法访问剪贴板，请选中文字手动复制。'],
  user: ['You', '你'],
  more: ['Load more', '加载更多'],
  local: ['Local archive', '本地记录'],
  sample: ['Sample archive', '示例记录'],
  messages: ['messages', '条消息'],
  message: ['message', '条消息'],
  lastSync: ['Last sync', '上次同步'],
  offline: ['Connection lost', '连接已中断'],
  retry: ['Try again', '重试'],
  unavailable: ['Couldn’t load conversations', '无法加载对话'],
  connection: ['Check that Hecue is running on this computer.', '请检查本机的 Hecue 是否正在运行。'],
  noDetail: ['Conversation unavailable', '对话暂时不可用'],
  loading: ['Loading…', '正在加载…'],
  tooMany: ['Search for up to 24 terms', '最多可输入 24 个关键词'],
  noResults: ['No matches', '没有找到匹配项'],
  tip: ['Try another keyword or clear your filters.', '请尝试其他关键词或清空筛选。'],
  empty: ['No conversations yet', '暂无对话'],
  import: ['Import a conversation with the CLI, then refresh this page.', '请使用命令行导入对话，然后刷新此页面。'],
  select: ['Select a conversation', '选择一条对话'],
  back: ['Back to conversations', '返回对话列表'],
  unnamed: ['Untitled conversation', '未命名对话'],
  yesterday: ['Yesterday', '昨天'],
  readOnly: ['Locked', '已锁定'],
  reopen: ['Reopen the full link printed by hecue setup in your terminal.', '请重新打开终端中 hecue setup 显示的完整链接。'],
  addChat: ['Import', '导入'],
  start: ['Find your first conversation', '找回第一段对话'],
  startHint: ['Hecue checks file names, sizes and dates on this computer. Only the file you preview will be read.', 'Hecue 只检查本机文件名、大小和日期。点击预览时才读取你选中的文件。'],
  localTools: ['On this computer', '本机工具'],
  rescan: ['Scan again', '重新检测'],
  noTool: ['Not detected', '未检测到'],
  noFiles: ['No recent files', '无最近记录'],
  recentFiles: ['recent files', '个近期文件'],
  recentFile: ['recent file', '个近期文件'],
  noChats: ['No supported files found. Try the sample chats or open the import guide to choose a file from another folder.', '未找到支持的文件。可以先试用示例对话，或查看导入指南来选择其他目录中的文件。'],
  file: ['Conversation file', '对话文件'],
  projectLabel: ['Project name', '项目名称'],
  projectHint: ['Use the same name on each device for this project.', '同一项目在不同设备上请使用相同名称。'],
  previewFile: ['Preview file', '预览文件'],
  importFile: ['Import into Hecue', '导入到 Hecue'],
  importWarning: ['Only a short excerpt is shown. Import saves all supported messages in readable text on this computer. If you sync this archive, they will be included.', '这里只展示部分内容。导入会在本机以明文保存文件中的所有受支持消息。同步此档案时也会包含这些消息。'],
  trySamples: ['Explore sample chats ↗', '体验示例对话 ↗'],
  captureGuide: ['Import guide ↗', '导入指南 ↗'],
  findError: ['Couldn’t check for files. Check local permissions and scan again.', '无法检查文件。请确认本机访问权限后重新检测。'],
  fileError: ['The file may have changed. Scan again and preview it before importing.', '文件可能已变化，请重新检测并预览后再导入。'],
  emptyFile: ['No supported messages in this file. Try a different conversation.', '文件中没有支持的消息，请选择另一段对话。'],
  invalidName: ['Enter a project name of 1–128 characters.', '请输入 1 到 128 个字符的项目名称。'],
  stale: ['The preview expired or the data changed. Preview again to continue.', '预览已过期或数据发生变化，请重新预览。'],
  failed: ['Couldn’t complete the request. Refresh the archive and check what changed before trying again.', '请求未能完成。请先刷新档案，检查结果后再试。'],
  imported: ['Imported', '已导入'],
  noNew: ['No new messages to import.', '没有可新增的消息。'],
  sync: ['Sync', '同步'],
  syncTitle: ['Sync status', '同步状态'],
  never: ['No sync yet', '尚未同步'],
  syncing: ['Sync in progress', '正在同步'],
  ok: ['Last sync succeeded', '上次同步成功'],
  error: ['Sync failed', '同步失败'],
  folder: ['Shared folder', '共享文件夹'],
  relay: ['Private relay', '私有中继'],
  pending: ['Pending upload', '待上传'],
  uploaded: ['Uploaded', '已上传'],
  received: ['Received', '已接收'],
  sent: ['Sent', '已发送'],
  deletedPending: ['Pending deletions', '待同步的删除'],
  purgePending: ['The relay received the deletions but still holds encrypted copies. See HECUE_PURGE_TOKEN in the sync guide.', '删除记录已同步至中继，但加密副本仍保留。请查看同步指南中的 HECUE_PURGE_TOKEN。'],
  lastAttempt: ['Last attempt', '上次尝试'],
  lastRound: ['Last successful sync', '最近成功同步'],
  origins: ['Message origins', '消息来源设备'],
  originHint: ['Shows the latest message from each device. Uploads confirm storage only. Other devices must sync to receive changes.', '时间为每台设备的最新消息时间。上传成功表示已写入同步存储，其他设备还需同步才能收到更新。'],
  thisDevice: ['This device', '本机'],
  connect: ['Set up encrypted sync', '设置加密同步'],
  keyHelp: ['Generate one key in a terminal. Save it in a password manager and set HECUE_KEY on both devices. Keep it out of shared folders.', '在终端生成一次密钥，存入密码管理器。在两台设备上设置相同的 HECUE_KEY，密钥请勿放入共享文件夹。'],
  folderHelp: ['On each device, replace the path with a private folder your drive already syncs. This syncs the entire archive, including deletions.', '在两台设备上将路径换成网盘已同步的私有文件夹。下方命令会同步整个档案，包括删除操作。'],
  syncGuide: ['Sync & relay guide ↗', '同步与中继指南 ↗'],
  copyCommand: ['Copy command', '复制命令'],
  commandCopied: ['Command copied', '命令已复制'],
  keyError: ['Check that both devices use the same HECUE_KEY.', '请检查两台设备的 HECUE_KEY 是否一致。'],
  tokenError: ['Check HECUE_TOKEN and the relay settings.', '请检查 HECUE_TOKEN 和中继配置。'],
  networkError: ['Check your network and the relay address.', '请检查网络和中继地址。'],
  limitError: ['The exchange reached its size limit. Check the sync guide.', '同步存储已达到容量限制，请查看同步指南。'],
  storageError: ['Check the folder permissions and available space.', '请检查文件夹权限和剩余空间。'],
  upgradeError: ['Update Hecue on all devices and the relay.', '请更新所有设备及中继上的 Hecue。'],
  retrySync: ['Check the terminal output and run sync again.', '请检查终端输出后重新同步。'],
  privacy: ['Privacy & retention', '隐私与保留期限'],
  deleteChat: ['Delete conversation', '删除对话'],
  cleanupHint: ['Review conversations across all projects based on the date of the last message.', '按最后一条消息的时间检查所有项目中的对话。'],
  autoOff: ['Automatic cleanup is off', '自动清理已关闭'],
  autoOn: ['Automatic cleanup after', '自动清理期限'],
  turnOff: ['Turn off', '关闭'],
  inactivity: ['Inactive for', '无新消息超过'],
  days: ['days', '天'],
  autoClean: ['Keep this rule on this device', '在本机持续执行此规则'],
  autoHint: ['Leaving this unchecked runs a one-time cleanup and keeps your current settings.', '不勾选时只清理一次，保留当前设置。'],
  review: ['Preview cleanup', '预览待清理内容'],
  autoWarning: ['Sync all devices first so recent replies count. This rule deletes eligible conversations now, whenever setup starts, hourly while it stays open and when this device syncs.', '请先同步所有设备，以免漏掉近期回复。启用后立即删除符合条件的对话，之后在本机启动设置、设置运行期间每小时及同步时自动清理。'],
  deleteWarning: ['Hecue removes these messages here and blocks reimport of the same IDs. Updated devices apply the deletion after both sides sync. Original files and backups remain. New messages may still appear.', 'Hecue 会在本机删除这些消息并阻止相同 ID 的消息再次导入。双方同步后，已升级的其他设备也会执行删除。原始文件和备份仍会保留，后续新消息仍可能出现。'],
  cannotUndo: ['I understand this cannot be undone.', '我已了解此操作无法撤销。'],
  cancel: ['Cancel', '取消'],
  enable: ['Enable automatic cleanup', '启用自动清理'],
  erase: ['Delete messages', '删除消息'],
  clean: ['No conversations meet this condition.', '目前没有符合条件的对话。'],
  deleted: ['Deleted', '已删除'],
  enabled: ['Automatic cleanup enabled', '已启用自动清理'],
  conversation: ['conversation', '段对话'],
  conversations: ['conversations', '段对话'],
};

const paths = {
  menu:'M3 6h18M3 12h18M3 18h18',
  close:'M6 6l12 12m0-12L6 18',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  refresh:'M20 10a8.2 8.2 0 0 0-14-4L3 9m0-5v5h5m-4 5a8.2 8.2 0 0 0 14 4l3-3m0 5v-5h-5',
  link:'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.8M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.8-1.8',
  moon:'M21 13.5A9 9 0 0 1 10.5 3 9 9 0 1 0 21 13.5Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-5-10v2m0 16v2M2 12h2m16 0h2M5 5l1.3 1.3M19 19l-1.3-1.3M5 19l1.3-1.3M19 5l-1.3 1.3',
  keyboard:'M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2Zm2 4h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8',
  chat:'M6 18H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3v-3Zm2-9h8m-8 4h5',
  archive:'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  codex:'M6 19a5 5 0 0 1-2.2-9.5A7.1 7.1 0 0 1 17.5 8 5.6 5.6 0 0 1 18 19H6Zm2-9 2.5 2.5L8 15m4.5 0h3',
  claude:'M12 2v20M2 12h20M7 3.3l10 17.4M3.3 7l17.4 10M3.3 17 20.7 7M7 20.7 17 3.3',
  cursor:'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10M3 7h18L12 22',
  device:'M4 17V6q0-1 1-1h14q1 0 1 1v11M2 17h20l-1 2H3l-1-2Z',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  copy:'M10 9h9q2 0 2 2v8q0 2-2 2h-9q-2 0-2-2v-8q0-2 2-2ZM4 15q-1 0-1-1V5q0-2 2-2h9q2 0 2 2',
  back:'M20 12H4m7-7-7 7 7 7',
  next:'M9 6l6 6-6 6',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 20a7 6 0 0 1 14 0',
  check:'M4 12l5 5L20 6',
  plus:'M12 5v14M5 12h14',
  sync:'M3 8h17l-5-5m6 13H4l5 5',
  shield:'M12 2 3.5 5v6q0 7.5 8.5 11Q20.5 18.5 20.5 11V5L12 2ZM8 12l2.5 2.5L16 9',
  trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  pending:'M12 19V5m-6 6 6-6 6 6',
  uploaded:'M4 12l5 5L20 6',
  received:'M12 5v14m-6-6 6 6 6-6',
};
const sources = {codex:'Codex', claude:'Claude Code', cursor:'Cursor'};
const $ = selector => document.querySelector(selector);
const search = $('#search');
const threadMatch = $('#match-thread');
const samples = JSON.parse($('#hecue-samples')?.textContent || 'null');
const mobile = matchMedia('(max-width: 760px)');
const compact = matchMedia('(max-width: 1060px)');
const pageSize = 40;
const filters = {source:'', project:'', device:''};
function preference(key, value) {
  // A browser with local storage blocked should still be able to browse history.
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key,value);
  } catch {}
}
let language = (preference('hecue-lang') || navigator.language || 'en').startsWith('zh') ? 1 : 0;
let dark = preference('hecue-theme') === 'dark';
let statusInfo, selectedId, transcript, errorReading, searchTimer, toastTimer;
let sessions = [], total = 0;
let queryVersion = 0, selectionVersion = 0;
let loading = false;
const t = key => labels[key][language];

// A setup link grants access only in this tab. Never put this token in an
// address-bar query, a shared demo URL, a diagnostic or persistent storage.
function setupToken() {
  if (samples) return;
  const fragment = location.hash.slice(1);
  if (/^[\w-]{43}$/.test(fragment)) {
    history.replaceState(null, '', location.pathname);
    try { sessionStorage.setItem('hecue-setup',fragment); } catch {}
    return fragment;
  }
  try { return sessionStorage.getItem('hecue-setup'); } catch {}
}
const token = setupToken();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill','none');
  svg.setAttribute('stroke','currentColor');
  svg.setAttribute('stroke-width', name === 'claude' ? '2.6' : '1.8');
  svg.setAttribute('stroke-linecap','round');
  svg.setAttribute('stroke-linejoin','round');
  svg.setAttribute('aria-hidden','true');
  if (Object.hasOwn(sources,name)) svg.classList.add('source-' + name);
  path.setAttribute('d', Object.hasOwn(paths,name) ? paths[name] : paths.archive);
  svg.append(path);
  return svg;
}

function label(node, text) {
  node.title = text;
  node.setAttribute('aria-label',text);
}
function button(className, action, title, iconName) {
  const b = el('button',className);
  if (title) label(b,title);
  if (iconName) b.append(icon(iconName));
  b.addEventListener('click',action);
  return b;
}
function theme() {
  document.documentElement.classList.toggle('dark',dark);
  $('#theme').replaceChildren(icon(dark ? 'sun' : 'moon'));
  label($('#theme'),t(dark ? 'light' : 'dark'));
}
function translate() {
  document.documentElement.lang = language ? 'zh-CN' : 'en';
  document.querySelectorAll('[data-text]').forEach(node => node.textContent = t(node.dataset.text));
  document.querySelectorAll('[data-label]').forEach(node => label(node,t(node.dataset.label)));
  search.placeholder = t('search');
  $('#language').textContent = language ? 'EN' : '中文';
  $('#language').lang = language ? 'en' : 'zh-CN';
  label($('#language'),t('language'));
  $('#shortcut').textContent = navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K';
  theme();
}

function notice(text) {
  const box = $('#notice');
  clearTimeout(toastTimer);
  box.textContent = text;
  box.hidden = false;
  toastTimer = setTimeout(() => box.hidden = true,2600);
}
async function copy(text, key, errorKey = 'copyError') {
  try {
    await navigator.clipboard.writeText(text);
    notice(t(key));
  } catch {
    notice(t(errorKey));
  }
}
function copyContext({session,messages},multiDevice) {
  const header = [session.title,session.project,sources[session.source],multiDevice ? null : session.device].filter(Boolean).join(' · ');
  const content = messages.map(message =>
    (message.role === 'user' ? 'User' : 'Assistant') + (multiDevice ? ' · ' + (message.device ?? session.device) : '') +
    ' — ' + message.at + '\n' + message.text
  ).join('\n\n');
  return copy(header + '\n\n' + content,'copied');
}

function date(iso, format='short') {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  const now = new Date();
  const locale = document.documentElement.lang;
  if (format === 'full') return d.toLocaleDateString(locale,{dateStyle:'medium'});
  if (format === 'time' || d.toDateString() === now.toDateString())
    return d.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const year = d.getFullYear() === now.getFullYear() ? undefined : 'numeric';
  now.setDate(now.getDate()-1);
  if (d.toDateString() === now.toDateString()) return t('yesterday');
  return d.toLocaleDateString(locale,{month:'short',day:'numeric',year});
}
function time(iso, format) {
  const node = el('time',null,date(iso,format));
  if (node.textContent) {
    node.dateTime = iso;
    node.title = new Date(iso).toLocaleString(document.documentElement.lang);
  }
  return node;
}
function count(n) {
  return n.toLocaleString(document.documentElement.lang) + ' ' + t(n === 1 ? 'message' : 'messages');
}
function empty(title, hint, action) {
  const box = el('div','blank');
  box.append(icon(action === 'retry' ? 'refresh' : 'archive'),el('strong',null,t(title)));
  if (hint) box.append(el('p',null,t(hint)));
  if (action) {
    const b = button('secondary',action === 'clear' ? reset : () => refresh(true));
    b.textContent = t(action);
    box.append(b);
  }
  return box;
}
function filtered() {
  return !!search.value.trim() || Object.values(filters).some(Boolean);
}
function drawer(open) {
  if (open && !compact.matches) return;
  document.body.classList.toggle('drawer',open);
  $('.shade').hidden = !open;
  $('#menu').setAttribute('aria-expanded',String(open));
  for (const selector of ['.toolbar','#results','#detail','#setup']) $(selector).inert = open;
  if (open) $('#close').focus();
  else if (compact.matches) $('#menu').focus();
}

function filterButton(active, name, visual, action) {
  const b = button(active ? 'selected' : '',action);
  b.setAttribute('aria-pressed',String(active));
  b.title = name;
  b.append(visual,el('span',null,name));
  return b;
}
function renderFilters() {
  if (!statusInfo) return;
  const {demo,messages,sessions:lastCount,lastSync} = statusInfo;
  $('#demo').hidden = !demo;
  $('#limited').hidden = !statusInfo.needsToken;
  $('#open-privacy').hidden = !statusInfo.management;
  renderSetup();
  renderSync();
  $('#state').textContent = t(errorReading ? 'offline' : demo ? 'sample' : 'local');
  $('#status').textContent = lastSync ? t('lastSync') + ' · ' + date(lastSync) : count(messages);
  const list = $('#filter-list');
  const all = filterButton(!Object.values(filters).some(Boolean),t('all'),icon('archive'),reset);
  all.append(el('span','tail',lastCount));
  list.replaceChildren(all);
  for (const key of Object.keys(filters)) {
    const options = statusInfo[key+'s'];
    if (!options.length) continue;
    list.append(el('h2',null,t(key)));
    options.forEach((value,index) => {
      const visual = key === 'project' ? el('i','project color'+index%5) : icon(key === 'source' ? value : key);
      const active = filters[key] === value;
      const b = filterButton(active,key === 'source' ? sources[value] || value : value,visual,() => {
        filters[key] = active ? '' : value;
        runSearch();
      });
      if (active) {
        const check = icon('check');
        check.classList.add('tail');
        b.append(check);
      }
      list.append(b);
    });
  }
}

function queryTerms(q) {
  return [...new Set(q.split(/\s+/).filter(Boolean))];
}
function queryPattern(q) {
  const terms = queryTerms(q);
  if (terms.length > 24 || !terms.length) return null;
  const escaped = terms.sort((a,b) => b.length - a.length)
    .map(term => Array.from(term, char => '^$.*+?()[]{}|\\'.includes(char) ? '\\'+char : char).join(''));
  return new RegExp(escaped.join('|'),'gi');
}
let activePattern = null;
function highlight(container,text) {
  if (!activePattern) {
    container.append(text);
    return;
  }
  let offset = 0;
  let hits = 0;
  for (const match of text.matchAll(activePattern)) {
    if (++hits > 1000) break;
    container.append(text.slice(offset,match.index),el('mark',null,match[0]));
    offset = match.index + match[0].length;
  }
  container.append(text.slice(offset));
}
function renderList() {
  const list = $('#list');
  $('#reset').hidden = !filtered();
  $('#total').textContent = total;
  if (!sessions.length) {
    if (statusInfo?.needsToken) {
      list.replaceChildren(empty('readOnly','reopen'));
    } else if (!$('#match').hidden && !threadMatch.checked) {
      const box = empty('noResults','splitTerms');
      const broaden = button('secondary',() => {
        threadMatch.checked = true;
        threadMatch.focus();
        runSearch();
      });
      broaden.textContent = t('tryThread');
      box.append(broaden);
      list.replaceChildren(box);
    } else {
      list.replaceChildren(filtered() ? empty('noResults','tip','clear') : empty('empty','import'));
    }
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const session of sessions) {
    const b = button('session',() => select(session.id,true));
    b.dataset.id = session.id;
    b.title = session.title;
    const summary = el('div','summary');
    summary.append(icon(session.source),el('span',null,sources[session.source]));
    if (session.project) summary.append('·',el('small',null,session.project));
    summary.append(time(session.updatedAt));
    const title = el('strong');
    highlight(title,session.title || t('unnamed'));
    const snippet = el('span','snippet');
    highlight(snippet,session.snippet || count(session.count));
    b.append(summary,title,snippet);
    fragment.append(b);
  }
  if (sessions.length < total) {
    const more = button('more',() => refresh(false,true));
    more.textContent = t('more');
    fragment.append(more);
  }
  list.replaceChildren(fragment);
  updateSelection();
}
function updateSelection() {
  for (const b of document.querySelectorAll('.session')) {
    const selected = b.dataset.id === selectedId;
    b.classList.toggle('selected',selected);
    b.setAttribute('aria-current',String(selected));
  }
}

// Render a small, text-only Markdown subset. Links, images and HTML stay inert.
function messageBody(text,eligible) {
  const body = el('div','message');
  const append = eligible ? highlight : (node,part) => node.append(part);
  // Keep large pasted files cheap to display.
  if (text.length > 64000 || text.split('```',130).length >= 130) {
    append(body,text);
    return body;
  }
  for (const [i,section] of text.split('```').entries()) {
    if (i % 2) {
      const pre = el('pre');
      append(pre,section.replace(/^[\w+#.-]*\r?\n/,'').trimEnd());
      body.append(pre);
      continue;
    }
    for (const part of section.trim().split(/\n\s*\n/)) {
      if (!part) continue;
      const p = el('p');
      const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
      let start = 0;
      for (const match of part.matchAll(pattern)) {
        append(p,part.slice(start,match.index));
        const inline = el(match[1] ? 'code' : 'strong');
        append(inline,match[1] || match[2]);
        p.append(inline);
        start = match.index + match[0].length;
      }
      append(p,part.slice(start));
      body.append(p);
    }
  }
  return body;
}

function renderDetail(keepScroll = false) {
  const detail = $('#detail');
  if (!transcript) {
    detail.replaceChildren(empty('select'));
    return;
  }
  const {session,messages} = transcript;
  const model = sources[session.source] || session.source;
  const devices = new Set(messages.map(m => m.device ?? session.device));
  const multiDevice = devices.size > 1;
  const origin = multiDevice ? devices.size + ' ' + t('deviceCount') : session.device;
  const scroll = keepScroll ? $('.thread')?.scrollTop : 0;
  const header = el('div','detail-header');
  const back = button('icon-button',backToList,t('back'),'back');
  back.id = 'back';
  header.append(back,icon(session.source),el('span','crumb',model),icon('next'),
    el('span','crumb',session.project),button('primary',() => copyContext(transcript,multiDevice),t('copy'),'copy'));
  header.lastChild.append(t('copy'));
  if (statusInfo?.management) {
    header.append(button('icon-button delete-chat',() => openPrivacy(session),t('deleteChat'),'trash'));
  }
  const thread = el('div','thread');
  thread.tabIndex = 0;
  const intro = el('div','intro');
  const meta = el('div','meta');
  for (const [name,value] of [['device',origin],['clock',time(session.updatedAt,'full')],['chat',count(session.count)]]) {
    const item = el('span');
    item.append(icon(name),value);
    meta.append(item);
  }
  intro.append(el('h2',null,session.title || t('unnamed')),meta);
  thread.append(intro);
  const matchId = sessions.find(item => item.id === session.id)?.matchId;
  for (const message of messages) {
    const user = message.role === 'user';
    const article = el('article');
    const author = el('div','author');
    const avatar = el('span',user ? 'avatar' : 'avatar model');
    avatar.append(icon(user ? 'user' : session.source));
    author.append(avatar,user ? t('user') : model,time(message.at,'time'));
    if (!statusInfo.demo && ['pending','uploaded','received'].includes(message.syncState)) {
      const state = el('span','delivery ' + message.syncState);
      state.setAttribute('role','img');
      state.append(icon(message.syncState));
      label(state,t(message.syncState));
      author.append(state);
    }
    const device = message.device ?? session.device;
    if (multiDevice) {
      const badge = el('span','crumb',device);
      badge.title = device;
      author.append(badge);
    }
    author.append(button('copy icon-button',() => copy(message.text,'copiedMessage'),t('copyMessage'),'copy'));
    const eligible = !filters.device || device === filters.device;
    if (eligible && matchId && message.id === matchId) article.classList.add('search-hit');
    article.append(author,messageBody(message.text,eligible));
    thread.append(article);
  }
  detail.replaceChildren(header,thread);
  if (keepScroll) thread.scrollTop = scroll || 0;
  else revealMatch();
}

function revealMatch() {
  const thread = $('.thread');
  if (!thread?.clientHeight || !search.value.trim()) return;
  const hit = thread.querySelector('.search-hit');
  const target = (hit || thread).querySelector('mark') || hit;
  if (!target) return;
  const y = target.getBoundingClientRect().top - thread.getBoundingClientRect().top;
  if (y < 0 || y > thread.clientHeight * .75) thread.scrollTop += y - thread.clientHeight / 3;
  const code = target.closest('pre');
  if (code) {
    const x = target.getBoundingClientRect().left - code.getBoundingClientRect().left;
    if (x < 0 || x + target.offsetWidth > code.clientWidth) code.scrollLeft += x - 20;
  }
}
function backToList() {
  document.body.classList.remove('detail-open');
  $('#list .selected')?.focus();
}

// Only the standalone demo accepts search links. Never read or publish URL
// state for a local dashboard, even when its server is running in demo mode.
function initSampleView() {
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang');
  if (lang === 'zh' || lang === 'en') language = Number(lang === 'zh');
  const q = params.get('q')?.trim();
  if (q && q.length <= search.maxLength && !/[\x00-\x1f]/.test(q) && queryPattern(q)) search.value = q;
  if (search.value && params.get('match') === 'thread') threadMatch.checked = true;
  for (const key of Object.keys(filters)) {
    const value = params.get(key);
    if (samples.status[key+'s'].includes(value)) filters[key] = value;
  }

  if (location.protocol !== 'https:') return;
  const share = $('#share-search');
  share.hidden = false;
  share.onclick = () => {
    // Construct a fresh link, excluding referrers, fragments and unrelated parameters.
    const url = new URL(location.origin);
    url.pathname = location.pathname;
    const query = search.value.trim();
    if (query && !queryPattern(query)) return notice(t('tooMany'));
    if (query) url.searchParams.set('q',query);
    if (query && threadMatch.checked) url.searchParams.set('match','thread');
    for (const [key,value] of Object.entries(filters)) {
      if (value) url.searchParams.set(key,value);
    }
    url.searchParams.set('lang',language ? 'zh' : 'en');
    return copy(url.href,'sharedSearch','shareError');
  };
}

// The single-file demo embeds only synthetic conversations. Query them in
// memory using the same response shapes as the local dashboard.
function readSample(path) {
  if (path === 'status') return samples.status;
  if (path.startsWith('sessions/')) return samples.chats.find(chat => chat.session.id === path.slice(9));
  const params = new URLSearchParams(path.split('?')[1]);
  const terms = queryTerms(params.get('q').toLowerCase());
  const wholeChat = params.get('match') === 'thread';
  const device = params.get('device');
  const matches = [];
  for (const {session,messages} of samples.chats) {
    if (['source','project'].some(k => params.get(k) && params.get(k) !== session[k])) continue;
    const eligible = messages.filter(m => !device || (m.device ?? session.device) === device);
    if (wholeChat && !terms.every(term => eligible.some(m => m.text.toLowerCase().includes(term)))) continue;
    const hit = eligible.findLast(m => {
      const text = m.text.toLowerCase();
      return !terms.length || (wholeChat ? terms.some(term => text.includes(term)) : terms.every(term => text.includes(term)));
    });
    if (!hit) continue;
    const text = hit.text.toLowerCase();
    const first = terms.find(term => text.includes(term)) || '';
    const start = Math.max(0,text.indexOf(first) - 55);
    const snippet = (start ? '…' : '') + hit.text.slice(start,start+240).replace(/\s+/g,' ');
    matches.push({at:hit.at, session:{...session,snippet,matchId:hit.id}});
  }
  matches.sort((a,b) => b.at.localeCompare(a.at) || a.session.id.localeCompare(b.session.id));
  const offset = Number(params.get('offset'));
  return {
    total:matches.length,
    sessions:matches.slice(offset,offset + Number(params.get('limit'))).map(m => m.session)
  };
}

async function request(path, data) {
  if (samples) throw new Error();
  const headers = token ? { 'X-Hecue-Token':token } : {};
  const options = {
    headers,cache:'no-store',redirect:'error',mode:'same-origin',
    referrerPolicy:'same-origin',signal:AbortSignal.timeout(15000),
  };
  if (data) {
    if (!token || !statusInfo?.management) throw new Error('forbidden');
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(data);
  }
  const response = await fetch('/api/'+path,options);
  if (!response.ok) throw new Error((await response.json()).error);
  return response.json();
}
async function read(path) {
  return samples ? readSample(path) : request(path);
}
async function select(id, open = false, force = false) {
  if (open && mobile.matches) {
    document.body.classList.add('detail-open');
    $('#detail').focus();
  }
  if (selectedId === id && transcript && !force) {
    if (open) revealMatch();
    return;
  }
  const version = ++selectionVersion;
  const same = selectedId === id && !!transcript;
  selectedId = id;
  updateSelection();
  if (!same) {
    transcript = null;
    $('#detail').replaceChildren(empty('loading'));
  }
  try {
    const result = await read('sessions/'+id);
    if (version !== selectionVersion) return;
    transcript = result;
    renderDetail(same && !open);
  } catch {
    if (version !== selectionVersion) return;
    transcript = null;
    const fallback = empty('noDetail',null,'retry');
    const back = button('secondary',backToList);
    back.id = 'back';
    back.textContent = t('back');
    fallback.append(back);
    $('#detail').replaceChildren(fallback);
  }
}

// Ignore stale requests when a newer search or filter change has already started.
async function refresh(manual = false, append = false, background = false) {
  const version = ++queryVersion;
  loading = true;
  $('#refresh').disabled = true;
  const q = search.value.trim();
  try {
    const pattern = queryPattern(q);
    $('#match').hidden = !pattern || queryTerms(q).length < 2;
    if (q && !pattern) {
      $('#total').textContent = '—';
      $('#list').replaceChildren(empty('tooMany',null,'clear'));
      return;
    }
    const info = await read('status');
    if (version !== queryVersion) return;
    if (background && !errorReading && JSON.stringify(info) === JSON.stringify(statusInfo)) return;
    const limit = append ? pageSize : Math.max(pageSize,Math.min(sessions.length,200));
    const params = new URLSearchParams({...filters,q,limit,offset:append ? sessions.length : 0});
    if (threadMatch.checked) params.set('match','thread');
    const page = await read('sessions?'+params);
    if (version !== queryVersion) return;
    const focusedId = document.activeElement.dataset.id;
    const filterFocus = $('#filter-list').contains(document.activeElement) ? document.activeElement.title : null;
    const syncChanged = JSON.stringify(info.sync) !== JSON.stringify(statusInfo?.sync);
    statusInfo = info;
    activePattern = pattern;
    errorReading = false;
    document.body.classList.remove('offline');
    renderFilters();
    total = page.total;
    sessions = append ? sessions.concat(page.sessions) : page.sessions;
    renderList();
    if (focusedId) [...document.querySelectorAll('.session')].find(b => b.dataset.id === focusedId)?.focus({preventScroll:true});
    if (filterFocus) [...document.querySelectorAll('#filter-list button')].find(b => b.title === filterFocus)?.focus({preventScroll:true});
    const next = sessions.find(item => item.id === selectedId) || sessions[0];
    if (next) {
      const stale = syncChanged || transcript?.session.count !== next.count;
      await select(next.id,false,manual || !append && (!background || stale));
      if (!manual && !append && !background) revealMatch();
    } else {
      selectionVersion++;
      selectedId = transcript = null;
      document.body.classList.remove('detail-open');
      renderDetail();
    }
    if (manual && version === queryVersion && (transcript || !next)) notice(t('refreshed'));
  } catch {
    if (version !== queryVersion) return;
    errorReading = true;
    document.body.classList.add('offline');
    $('#state').textContent = t('offline');
    if (statusInfo) renderSync();
    if (!background || !sessions.length) {
      $('#list').replaceChildren(empty('unavailable','connection','retry'));
      $('#total').textContent = '—';
    }
  } finally {
    if (version === queryVersion) {
      loading = false;
      $('#refresh').disabled = false;
    }
  }
}
function runSearch() {
  clearTimeout(searchTimer);
  if (statusInfo?.messages) leaveSetup();
  if (!search.value.trim()) $('#match-message').checked = true;
  if (document.body.classList.contains('drawer')) drawer(false);
  document.body.classList.remove('detail-open');
  $('#list').scrollTop = 0;
  refresh();
}
function reset() {
  search.value = '';
  for (const key of Object.keys(filters)) filters[key] = '';
  runSearch();
}

// Import one detected file. The browser sends opaque file and preview IDs,
// never filesystem paths. Changing any input invalidates the review.
const setup = $('#setup');
const projectName = $('#project-name');
const fileSelect = $('#file');
let tools, tool, preview, scanning = false, busy = false;
function fullTime(iso) {
  return iso ? new Date(iso).toLocaleString(document.documentElement.lang,{dateStyle:'medium',timeStyle:'short'}) : '—';
}
function totals(data) {
  return data.sessions + ' ' + t(data.sessions === 1 ? 'conversation' : 'conversations') + ' · ' + count(data.messages);
}
function reportError(id,error,fallback = 'failed') {
  const message = error?.message;
  const key = message === 'forbidden' ? 'reopen' : message === 'stale' ? 'stale' : message === 'empty' ? 'emptyFile' : fallback;
  $(id).textContent = error ? t(key) : '';
  $(id).hidden = !error;
}
function clearPreview() {
  preview = null;
  $('#preview-count').textContent = '';
  $('#sample-text').textContent = '';
  $('#preview').hidden = $('#import-file').hidden = true;
  $('#preview-file').hidden = false;
  reportError('#setup-error');
}
function fileInfo() {
  const file = tool.files[fileSelect.selectedIndex];
  if (!file) return;
  const size = file.size < 1048576 ? Math.ceil(file.size/1024) + ' KB' : (file.size/1048576).toFixed(1) + ' MB';
  $('#file-info').textContent = fullTime(file.modifiedAt) + ' · ' + size;
}
function pickTool(item) {
  clearPreview();
  tool = item;
  fileSelect.replaceChildren(...item.files.map(file => new Option(file.name,file.id)));
  fileSelect.selectedIndex = 0;
  fileInfo();
  drawTools();
}
function drawTools() {
  $('#tools').replaceChildren(...tools.map(item => {
    const b = button('tool',() => pickTool(item));
    b.disabled = !item.files.length || busy;
    b.setAttribute('aria-pressed',String(item === tool));
    const n = item.files.length;
    const subtitle = n ? n + ' ' + t(n === 1 ? 'recentFile' : 'recentFiles') : t(item.detected ? 'noFiles' : 'noTool');
    b.append(icon(item.source),el('strong',null,sources[item.source]),el('small',null,subtitle));
    return b;
  }));
  $('#discovery').textContent = scanning ? t('loading') : (!tool && tools.length ? t('noChats') : '');
  $('#selection').hidden = $('#import-actions').hidden = !tool;
}
async function scanFiles() {
  if (busy || scanning) return;
  clearPreview();
  scanning = true;
  $('#rescan').disabled = true;
  tools = [];
  tool = null;
  drawTools();
  try {
    const data = await read('setup');
    if (setup.hidden) return;
    tools = data.sources;
    const recent = tools.filter(item => item.files.length)
      .sort((a,b) => b.files[0].modifiedAt.localeCompare(a.files[0].modifiedAt))[0];
    if (recent) pickTool(recent);
  } catch (error) {
    reportError('#setup-error',error,'findError');
  } finally {
    $('#rescan').disabled = scanning = false;
    if (!setup.hidden) drawTools();
  }
}
function enterSetup() {
  document.body.classList.remove('detail-open');
  document.body.classList.add('setup-open');
  setup.hidden = false;
  $('#open-import').hidden = true;
  $('#leave-setup').hidden = !statusInfo.messages;
  $('#setup-title').textContent = t(statusInfo.messages ? 'addChat' : 'start');
  $('#project-suggestions').replaceChildren(...statusInfo.projects.map(value => new Option(value,value)));
  projectName.value = filters.project || 'Personal';
  setup.scrollTop = 0;
  $('#setup-title').focus();
  scanFiles();
}
function leaveSetup() {
  if (setup.hidden || busy) return;
  clearPreview();
  tools = tool = null;
  $('#tools').replaceChildren();
  $('#project-suggestions').replaceChildren();
  $('#file-info').textContent = '';
  fileSelect.replaceChildren();
  setup.hidden = true;
  document.body.classList.remove('setup-open');
  $('#open-import').hidden = !statusInfo?.management;
}
function renderSetup() {
  if (!statusInfo.management) leaveSetup();
  if (statusInfo.management && setup.hidden && !statusInfo.messages) enterSetup();
  $('#open-import').hidden = !statusInfo.management || !setup.hidden;
  if (setup.hidden) return;
  $('#leave-setup').hidden = !statusInfo.messages;
  $('#setup-title').textContent = t(statusInfo.messages ? 'addChat' : 'start');
  if (tools) drawTools();
  if (tool) fileInfo();
  if (preview) $('#preview-count').textContent = totals(preview);
}
async function submitFile(save) {
  if (busy || !tool || (save && !preview)) return;
  const project = projectName.value.trim();
  if (!project || /[\x00-\x1f]/.test(project)) {
    reportError('#setup-error',new Error(),'invalidName');
    projectName.focus();
    return;
  }
  const id = fileSelect.value;
  busy = true;
  $('#setup').setAttribute('aria-busy','true');
  for (const control of setup.querySelectorAll('button,fieldset')) control.disabled = true;
  let saved;
  try {
    if (save) {
      saved = await request('setup/import',{id,project,previewId:preview.previewId});
    } else {
      clearPreview();
      const data = await request('setup/preview',{id,project});
      if (!data.messages) throw new Error('empty');
      preview = data;
      $('#preview-count').textContent = totals(data);
      $('#sample-text').textContent = data.sample;
      $('#preview').hidden = $('#import-file').hidden = false;
      $('#preview-file').hidden = true;
    }
  } catch (error) {
    clearPreview();
    reportError('#setup-error',error,error.message === 'invalid' ? 'fileError' : 'failed');
  } finally {
    busy = false;
    setup.setAttribute('aria-busy','false');
    for (const control of setup.querySelectorAll('button,fieldset')) control.disabled = false;
    drawTools();
  }
  if (!saved) {
    (preview ? $('#import-file') : $('#preview-file')).focus();
    return;
  }
  leaveSetup();
  search.value = '';
  $('#match-message').checked = true;
  for (const key of Object.keys(filters)) filters[key] = '';
  await refresh();
  if (saved.sessionId && !errorReading) await select(saved.sessionId,true);
  notice(saved.imported ? t('imported') + ' ' + count(saved.imported) : t('noNew'));
}
$('#open-import').onclick = enterSetup;
$('#leave-setup').onclick = leaveSetup;
$('#rescan').onclick = scanFiles;
fileSelect.onchange = () => { clearPreview(); fileInfo(); };
projectName.oninput = clearPreview;
$('#preview-file').onclick = () => submitFile(false);
$('#import-file').onclick = () => submitFile(true);

// Sync reflects the latest exchange with storage. Origin labels are not a
// presence list and an uploaded object does not prove another device read it.
const syncDialog = $('#sync-dialog');
const syncErrors = {
  key:'keyError',token:'tokenError',network:'networkError',auth:'tokenError',
  limit:'limitError',storage:'storageError',upgrade:'upgradeError',
};
function renderSync() {
  const {sync,demo,needsToken,device} = statusInfo;
  const opener = $('#open-sync');
  opener.hidden = demo || needsToken || !sync;
  if (opener.hidden) {
    if (syncDialog.open) syncDialog.close();
    return;
  }
  const state = errorReading ? 'offline' : sync.state;
  const waiting = sync.pending + sync.deletedPending;
  const attention = waiting || sync.purgePending;
  opener.dataset.state = state === 'ok' && attention ? 'pending' : state;
  $('#pending-count').hidden = !waiting;
  $('#pending-count').textContent = waiting > 99 ? '99+' : String(waiting);
  const summary = [t('syncTitle'),t(state),t('pending') + ' ' + sync.pending];
  if (sync.deletedPending) summary.push(t('deletedPending') + ' ' + sync.deletedPending);
  if (sync.purgePending) summary.push(t('purgePending'));
  label(opener,summary.join(' · '));
  if (!syncDialog.open) return;
  const report = $('#sync-report');
  const heading = el('div','flow-row');
  heading.dataset.state = opener.dataset.state;
  heading.append(el('i','status-dot'),el('strong',null,t(state)));
  if (sync.mode) heading.append(el('small','hint',t(sync.mode)));
  report.replaceChildren(heading);
  if (state === 'offline') report.append(el('p','issue',t('connection')));
  if (state === 'error') report.append(el('p','issue',t(syncErrors[sync.error] || 'retrySync')));
  if (sync.purgePending) report.append(el('p','issue',sync.purgePending + ' · ' + t('purgePending')));
  const metrics = el('div','metrics');
  for (const key of ['sent','received','pending','deletedPending']) {
    const cell = el('div');
    cell.append(el('strong',null,sync[key]),el('small',null,t(key)));
    metrics.append(cell);
  }
  report.append(metrics);
  for (const [key,value] of [['lastAttempt',sync.lastAttempt],['lastRound',sync.lastSuccess],['thisDevice',device]]) {
    const row = el('div','flow-row hint');
    row.append(el('span',null,t(key)),el('span',null,key === 'thisDevice' ? value : fullTime(value)));
    report.append(row);
  }
  if (sync.devices.length) {
    report.append(el('h3',null,t('origins')));
    for (const item of sync.devices) {
      const row = el('div','flow-row origin');
      const name = el('div');
      name.append(el('strong',null,item.device),el('small','hint',fullTime(item.lastMessageAt)));
      const amounts = el('div',null,count(item.messages));
      if (item.pending) amounts.append(el('small','hint',t('pending') + ' ' + item.pending));
      row.append(icon('device'),name,amounts);
      report.append(row);
    }
    report.append(el('p','hint',t('originHint')));
  }
}
$('#open-sync').onclick = () => {
  $('#sync-guide').open = statusInfo.sync.state === 'never';
  $('#copy-feedback').textContent = '';
  syncDialog.showModal();
  renderSync();
  refresh(false,false,true);
};
for (const box of document.querySelectorAll('.command')) {
  const copyButton = button('icon-button',async () => {
    try {
      await navigator.clipboard.writeText(box.querySelector('code').textContent);
      $('#copy-feedback').textContent = t('commandCopied');
    } catch {
      $('#copy-feedback').textContent = t('copyError');
    }
  },null,'copy');
  copyButton.dataset.label = 'copyCommand';
  box.append(copyButton);
}

// Keep destructive operations bound to the exact preview shown in this
// dialog. Background refreshes must never switch its target or scope.
const privacy = $('#privacy-dialog');
const days = $('#days');
const understand = $('#understand');
let scope, cleanup, privacyBusy = false;
function showSettings() {
  scope = cleanup = null;
  const n = statusInfo.retentionDays;
  $('#privacy-title').textContent = t('privacy');
  $('#retention-state').textContent = n ? t('autoOn') + ' ' + n + ' ' + t('days') : t('autoOff');
  $('#retention-off').hidden = !n;
  days.value = n || 30;
  $('#automate').checked = false;
  $('#privacy-review').hidden = true;
  $('#privacy-settings').hidden = false;
  reportError('#privacy-error');
}
function openPrivacy(session) {
  if (busy || !statusInfo.management) return;
  if (document.body.classList.contains('drawer')) drawer(false);
  showSettings();
  privacy.showModal();
  if (session) reviewCleanup(session);
}
function lockPrivacy(value) {
  privacyBusy = value;
  privacy.setAttribute('aria-busy',String(value));
  for (const control of privacy.querySelectorAll('button,input')) control.disabled = value;
  $('#confirm-cleanup').disabled = value || !cleanup || !understand.checked;
}
async function reviewCleanup(session) {
  if (privacyBusy || (!session && !days.reportValidity())) return;
  const automatic = !session && $('#automate').checked;
  const selector = session ? {id:session.id} : {days:days.valueAsNumber};
  scope = {selector,automatic};
  cleanup = null;
  understand.checked = false;
  $('#privacy-title').textContent = t(session ? 'deleteChat' : automatic ? 'enable' : 'review');
  $('#privacy-settings').hidden = true;
  $('#privacy-review').hidden = false;
  $('#scope').textContent = session ? [session.project,sources[session.source],session.title].join(' · ') :
    t('all') + ' · ' + t('inactivity') + ' ' + selector.days + ' ' + t('days');
  $('#deletion-count').textContent = t('loading');
  $('#confirm-cleanup').textContent = t(automatic ? 'enable' : 'erase');
  $('#auto-warning').hidden = !automatic;
  $('#confirm-cleanup').hidden = $('#acknowledgment').hidden = $('#deletion-warning').hidden = true;
  reportError('#privacy-error');
  lockPrivacy(true);
  try {
    cleanup = await request('privacy/preview',selector);
    $('#deletion-count').textContent = cleanup.messages ? totals(cleanup) : t('clean');
    const nothing = !cleanup.messages && !automatic;
    $('#confirm-cleanup').hidden = $('#acknowledgment').hidden = $('#deletion-warning').hidden = nothing;
  } catch (error) {
    $('#deletion-count').textContent = '';
    reportError('#privacy-error',error);
  } finally {
    lockPrivacy(false);
    $('#cancel-cleanup').focus();
  }
}
async function applyCleanup(disable = false) {
  if (privacyBusy || (!disable && (!cleanup || !understand.checked))) return;
  const retain = disable || scope.automatic;
  const data = disable ? {days:null} : {previewId:cleanup.previewId};
  if (!disable && retain) data.days = scope.selector.days;
  lockPrivacy(true);
  reportError('#privacy-error');
  try {
    const result = await request(retain ? 'privacy/retention' : 'privacy/delete',data);
    privacy.close();
    if (!disable) {
      // Do not leave removed messages visible even if the follow-up read fails.
      selectionVersion++;
      selectedId = transcript = null;
      sessions = [];
      $('#list').replaceChildren();
      $('#detail').replaceChildren();
      document.body.classList.remove('detail-open');
    }
    await refresh();
    notice(disable ? t('autoOff') : retain ? t('enabled') : t('deleted') + ' ' + count(result.messages));
  } catch (error) {
    cleanup = null;
    understand.checked = false;
    $('#acknowledgment').hidden = $('#confirm-cleanup').hidden = true;
    reportError('#privacy-error',error);
  } finally {
    lockPrivacy(false);
  }
}
$('#open-privacy').onclick = () => openPrivacy();
$('#review-cleanup').onclick = () => reviewCleanup();
$('#confirm-cleanup').onclick = () => applyCleanup();
$('#retention-off').onclick = () => applyCleanup(true);
$('#cancel-cleanup').onclick = () => scope.selector.id ? privacy.close() : showSettings();
understand.onchange = () => $('#confirm-cleanup').disabled = !understand.checked || !cleanup;
privacy.oncancel = event => { if (privacyBusy) event.preventDefault(); };
privacy.onclose = () => {
  scope = cleanup = null;
  $('#scope').textContent = '';
  understand.checked = false;
};
for (const close of document.querySelectorAll('button.dismiss')) close.onclick = () => close.closest('dialog').close();

search.addEventListener('input', () => {
  ++queryVersion;
  clearTimeout(searchTimer);
  // A pending search must not dismiss an import just opened from the toolbar.
  searchTimer = setTimeout(() => setup.hidden ? runSearch() : refresh(),160);
});
$('#reset').onclick = reset;
$('#match').onchange = runSearch;
$('#refresh').onclick = () => refresh(true);
$('#menu').onclick = () => drawer(true);
$('.shade').onclick = $('#close').onclick = () => drawer(false);
compact.addEventListener('change', () => drawer(false));
mobile.addEventListener('change', () => document.body.classList.remove('detail-open'));
$('#help').onclick = () => $('#shortcuts').showModal();
$('#dismiss').onclick = () => $('#shortcuts').close();
$('#theme').onclick = () => {
  dark = !dark;
  theme();
  preference('hecue-theme',dark ? 'dark' : 'light');
};
$('#language').onclick = () => {
  language = 1-language;
  translate();
  renderFilters();
  renderList();
  renderDetail(true);
  if (errorReading) refresh();
  preference('hecue-lang',language ? 'zh' : 'en');
};
document.addEventListener('keydown',event => {
  if (event.isComposing || $('dialog[open]') || event.altKey) return;
  const key = event.key.toLowerCase();
  if (document.body.classList.contains('drawer')) {
    if (key === 'escape') drawer(false);
    return;
  }
  if (!$('#setup').hidden) {
    if (key === 'escape' && statusInfo.messages) leaveSetup();
    return;
  }
  const mod = event.metaKey || event.ctrlKey;
  const input = event.target === search;
  if ((mod && key === 'k') || (!mod && !input && key === '/')) {
    event.preventDefault();
    search.focus();
    search.select();
    return;
  }
  if (mod) return;
  if (key === 'escape') {
    if (!input && document.body.classList.contains('detail-open')) return backToList();
    search.value = '';
    search.blur();
    runSearch();
  }
  if (input) return;
  if (key === '?') $('#shortcuts').showModal();
  if (key === 'r') refresh(true);
  if ((key === 'j' || key === 'k') && sessions.length) {
    const index = sessions.findIndex(s => s.id === selectedId);
    const next = sessions[index + (key === 'j' ? 1 : -1)];
    if (next) {
      select(next.id,true);
      if (!mobile.matches) $('#list .selected')?.focus();
    }
  }
});

if (samples) initSampleView();
for (const node of document.querySelectorAll('[data-icon]')) node.append(icon(node.dataset.icon));
translate();
$('#list').append(empty('loading'));
refresh();
if (!samples) setInterval(() => {
  if (!document.hidden && !loading && !window.getSelection()?.toString()) refresh(false,false,true);
},20000);
