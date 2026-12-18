'use strict';

const labels = {
  autoRestore: ['Auto-restore', '自动恢复上下文'],
  afterPair: ['Set up auto-restore for new chats', '设置新对话自动恢复'],
  restoreIntro: ['Start a new chat with up to six messages from the latest eligible conversation in the past seven days.', '新会话启动时，从过去 7 天最近的一段匹配对话中带入最多 6 条消息。'],
  restoreLabel: ['Project label', '项目标签'],
  restoreClient: ['Open new chats in', '接收上下文的工具'],
  remoteScope: ['Received only', '仅使用其他设备同步过来的消息'],
  restorePreview: ['Preview', '预览'],
  restoreEmpty: ['Import or sync a chat with a project label first.', '请先导入或同步带有项目标签的对话。'],
  restoreMissing: ['No matching messages yet. Sync first or include local messages.', '还没有匹配的消息。请先完成同步，或取消勾选以包含本机消息。'],
  restoreRisk: ['Future chats in the chosen folder can send new excerpts to the model provider. All chats with this label qualify, even across repositories. Use a unique label for private projects.', '所选目录下的新对话可能把最新片段发送给模型服务商。不同仓库共用同一标签时都可能入选，请为私密项目使用独立标签。'],
  restoreEnable: ['Choose folder and enable', '选择目录并启用'],
  restoreCursor: ['Cursor may receive the excerpt after the first prompt.', 'Cursor 可能在首条提问之后才收到上下文。'],
  restoreCli: ['Advanced · CLI setup', '高级选项 · 命令行配置'],
  restoreMerge: ['Requires hecue on PATH. Merge the hook into this project file. Keep your existing settings.', '需先安装 hecue 命令。请把钩子合并到以下项目配置中，保留已有设置。'],
  restoreGuide: ['Setup and privacy guide', '查看配置与隐私指南'],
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
  start: ['Bring your chats together', '把分散的对话汇集到一起'],
  setupIntro: ['On the first computer, import a chat below and choose “Connect a computer”. On the second, scan the code.', '在第一台电脑上从下方导入一段对话，点击「连接另一台电脑」。第二台电脑可直接扫码。'],
  receiveHint: ['Already have a code? No import needed.', '已有配对码？无需先导入对话。'],
  startHint: ['Choose a recent file. Manual import reads its contents only when you select Preview file.', '选择本机的近期文件。手动导入时，点击预览后才会读取文件内容。'],
  localTools: ['Import a conversation', '导入一段对话'],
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
  changesPending: ['Changes pending', '待同步变更'],
  viewReceived: ['View last received message', '查看最近收到的消息'],
  arrival: ['New message', '新收到的消息'],
  emptyPair: ['Both computers are connected. Import a chat on either one, or enable Auto-capture for future messages.', '两台电脑已连接。在任一端导入一段对话，或打开「自动收集」来同步新消息。'],
  origins: ['Message origins', '消息来源设备'],
  originHint: ['Shows the latest message from each device. Uploads confirm storage only. Other devices must sync to receive changes.', '时间为每台设备的最新消息时间。上传成功表示已写入同步存储，其他设备还需同步才能收到更新。'],
  directOrigin: ['Times show the latest message from each device. Open Hecue on both computers for the next sync.', '时间为每台设备的最新消息时间。两台电脑同时打开 Hecue 后会自动同步。'],
  thisDevice: ['This device', '本机'],
  connect: ['Sync with a folder or relay', '使用共享文件夹或中继同步'],
  direct: ['Direct sync', '局域网直连'],
  internet: ['Internet sync', '跨网同步'],
  internetHost: ['Different networks', '不在同一网络'],
  internetHostHint: ['Use your own bridge or the free Hecue bridge.', '使用自建中转或 Hecue 免费中转。'],
  privateHostHint: ['Show a code using a trusted Hecue bridge.', '使用可信中转服务生成配对码。'],
  workerLabel: ['Your Workers address', '自建中转地址'],
  ownBridge: ['Your own bridge', '自建中转'],
  ownHelp: ['Control your quota. Paste the same Workers address on both computers.', '独立管理额度。请在两端粘贴同一个 Workers 地址。'],
  deployBridge: ['Deploy to Cloudflare ↗', '在 Cloudflare 部署 ↗'],
  recommended: ['Recommended', '推荐'],
  freeBridge: ['Free Hecue bridge', 'Hecue 免费中转'],
  freeHelp: ['No setup. Sync may pause if the shared daily quota runs out.', '无需配置。共享每日额度耗尽时，同步可能暂停。'],
  workerIssue: ['Enter the hostname of a Hecue bridge on workers.dev.', '请填写部署在 workers.dev 上的 Hecue 中转域名。'],
  localHost: ['Same network', '在同一局域网'],
  localHostHint: ['Show a local code. No Internet required.', '生成局域网配对码，无需访问互联网。'],
  onlineIntro: ['Show a code on one computer. Choose “Scan or enter a code” on the other.', '一台电脑选择网络并显示配对码，另一台点击“扫描或输入配对码”。'],
  onlineHelp: ['Use the same bridge on both computers. Hecue reconnects when you switch networks.', '两台电脑请使用同一中转服务，换网络后会自动重连。'],
  onlinePrivacy: ['Chats stay end-to-end encrypted. The bridge sees IPs, times and traffic sizes. Hecue never switches bridges automatically.', '聊天内容采用端到端加密。中转可见 IP、时间和流量大小。Hecue 不会自动切换中转服务。'],
  via: ['Bridge', '中转服务'],
  onlineHint: ['Sync on the same or different networks', '局域网直连或跨网络同步'],
  onlineLinked: ['Sync resumes automatically when both computers are online and running Hecue.', '两台电脑同时联网并运行 Hecue 时会自动同步。'],
  bridgeIssue: ['Can’t reach the bridge. Check access on both networks or use a trusted LAN or a synced folder.', '无法连接中转服务。请检查两端网络能否访问中转地址，也可以改用可信局域网或网盘文件夹。'],
  noBridge: ['Internet pairing is unavailable in this setup. Use a local code or a synced folder.', '当前版本未配置跨网中转服务，请使用局域网配对码或网盘同步文件夹。'],
  bridgeChangedTitle: ['Bridge settings changed', '中转配置已更改'],
  bridgeChanged: ['The saved bridge is no longer configured. Restore its address or disconnect on both computers and pair again.', '原中转服务的配置已更改。请恢复原地址，或在两台电脑上都断开连接后重新配对。'],
  wrongRoom: ['No match found. Check the code, use the same bridge and keep both computers online.', '没有找到另一台电脑。请核对配对码，确保两端使用同一个中转服务并保持在线。'],
  usingFolder: ['A synced folder is active. Stop folder sync in Hecue Desktop before pairing directly.', '已启用网盘文件夹同步。要改用双机配对，请先在 Hecue 桌面端停用文件夹同步。'],
  done: ['Done', '完成'],
  pair: ['Connect a computer', '连接另一台电脑'],
  codeStep: ['Pairing code', '配对码'],
  verifyStep: ['Verify', '核对数字'],
  pairHint: ['Sync over your local network', '在同一局域网内同步对话'],
  pairing: ['Finish connecting', '继续配对'],
  linked: ['Paired computer', '已配对的电脑'],
  pairIntro: ['Open Hecue on both computers and connect them to the same trusted network.', '在两台电脑上打开 Hecue，并连接到同一个可信的局域网。'],
  host: ['Show a code', '显示配对码'],
  hostHint: ['Start here on either computer.', '任选一台电脑开始配对。'],
  join: ['Scan or enter a code', '扫描或输入配对码'],
  joinHint: ['Use the code on the other screen.', '使用另一台电脑上显示的配对码。'],
  pairTrust: ['Only pair your own computers. Keep the code private. You’ll confirm both screens before syncing.', '仅配对自己的电脑，妥善保管配对码。两台电脑均确认后才会开始同步。'],
  hostGuide: ['On the second computer, choose “Scan or enter a code” on the welcome screen or under “Connect a computer”.', '在另一台电脑的欢迎页或「连接另一台电脑」中，点击「扫描或输入配对码」。'],
  pairQR: ['Private pairing QR code', '专属配对二维码'],
  copyCode: ['Copy private code', '复制配对码'],
  codeCopied: ['Code copied. Keep it private.', '配对码已复制，请勿分享。'],
  expires: ['Expires in', '剩余有效时间'],
  joinGuide: ['Scan the QR code on the other computer or choose a screenshot of it.', '扫描另一台电脑上的二维码，或选择二维码截图。'],
  camera: ['Use camera', '使用摄像头'],
  stopCamera: ['Stop camera', '关闭摄像头'],
  chooseImage: ['Choose screenshot', '选择截图'],
  localScan: ['Images are processed on this computer only.', '图像仅在本机识别。'],
  manualCode: ['Or type the 12-character code', '或手动输入 12 位配对码'],
  joinNow: ['Continue', '继续'],
  cameraIssue: ['Couldn’t use the camera. Check permissions or enter the code below.', '无法使用摄像头。请检查权限，或在下方输入配对码。'],
  imageIssue: ['No Hecue code found. Try a cropped PNG, JPEG or WebP screenshot under 12 MB.', '未识别出配对码。请裁剪二维码区域，选择 12 MB 以内的 PNG、JPEG 或 WebP 截图。'],
  invalidCode: ['Check the 12 characters on the other screen, then try again.', '请核对另一台电脑上的 12 位配对码后重试。'],
  searching: ['Connecting to the other computer…', '正在连接另一台电脑…'],
  compare: ['Check both screens', '核对两台电脑'],
  compareHint: ['Do the six digits match on both screens? Cancel if any digit is different.', '两台电脑上的六位数字是否完全一致？如有不同，请取消配对。'],
  pairConsent: ['Confirming on both screens syncs all existing and future Hecue messages and deletions in both directions. Original files stay unchanged.', '双方确认后，两个 Hecue 档案中已有和未来的所有消息及删除操作都会双向同步。原始文件不会被修改。'],
  matchDigits: ['Digits match · Allow sync', '数字一致，允许同步'],
  waiting: ['Waiting for confirmation on the other computer…', '等待另一台电脑确认…'],
  connected: ['Connected', '已连接'],
  reconnect: ['Waiting to reconnect', '等待重新连接'],
  directHint: ['Sync runs automatically while Hecue is open on both computers. If the network address changes, disconnect and pair again.', '双方都打开 Hecue 时自动同步。网络地址发生变化时，请断开连接并重新配对。'],
  disconnect: ['Disconnect and forget', '断开连接并取消配对'],
  forgetConfirm: ['Stop syncing with this computer? Saved messages stay on both computers. To pair again, also forget the connection on the other computer.', '要停止双机同步吗？双方已保存的消息都会保留。如需重新配对，请也在另一台电脑上取消配对。'],
  cancelPair: ['Cancel pairing', '取消配对'],
  pairNetwork: ['Check that both computers are on the same local network and Hecue can use it.', '请确认两台电脑位于同一局域网，并已允许 Hecue 访问局域网。'],
  expired: ['The code expired. Show a new code and try again.', '配对码已过期，请生成新码后重试。'],
  pairEnded: ['The other computer disconnected. Check that Hecue is still open there.', '另一台电脑已断开，请确认该电脑上的 Hecue 仍在运行。'],
  pairLimit: ['A sync limit was reached. Check the size of the archive before reconnecting.', '已达到同步限制，请检查档案大小后重新连接。'],
  pairIssue: ['Couldn’t connect. Try a new code.', '无法连接，请尝试新的配对码。'],
  autoCapture: ['Auto-capture', '自动收集'],
  captureHint: ['Save new messages as you chat', '自动保存之后的新消息'],
  captureIntro: ['Turn on a tool to save new messages from all its projects under one project name. Older chats still need a manual import.', '开启后，该工具所有项目中的新消息都会归到你指定的项目下。历史对话仍需手动导入。'],
  capturePrivacy: ['Messages are readable on this computer and included in sync. Turning a tool off keeps messages already saved.', '消息以明文存入本机，并纳入同步。关闭后会保留已收集的消息。'],
  captureMore: ['Hecue checks default folders while running and catches up when reopened. Cursor Markdown exports still need a manual import.', 'Hecue 运行时检查默认目录，重新打开时会补收新消息。Cursor 导出的 Markdown 文件仍需手动导入。'],
  captureOn: ['Auto-capture on', '自动收集已开启'],
  captureIssue: ['Check auto-capture', '请检查自动收集'],
  captureOff: ['Auto-capture off', '自动收集已关闭'],
  lastScan: ['Last checked', '上次检查'],
  lastCapture: ['Last saved', '上次收集'],
  captureUnavailable: ['No supported folder found. Open this tool and start a chat.', '未找到支持的目录，请打开该工具并开始对话。'],
  captureLimit: ['Some files exceed the capture limits. Import them manually.', '部分文件超出收集限制，请手动导入。'],
  captureRead: ['Some files couldn’t be read. Check local permissions.', '无法读取部分文件，请检查本机访问权限。'],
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
  computers:'M10 15H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h13a1 1 0 0 1 1 1v2M6 19h3m-1-4v4m4-2v-6a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v6m-10 1h11l-1 2h-9l-1-2Z',
  capture:'M3 12a9 9 0 1 1 3 6.7M3 21v-5h5m8-4a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  qr:'M3 3h7v7H3Zm11 0h7v7h-7ZM3 14h7v7H3Zm11 0h3v3h4m-7 4h3m4-7v.1M21 21v.1',
  scan:'M3 8V4a1 1 0 0 1 1-1h4m8 0h4a1 1 0 0 1 1 1v4m0 8v4a1 1 0 0 1-1 1h-4m-8 0H4a1 1 0 0 1-1-1v-4m0-4h18',
  camera:'M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  image:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 18l7-7 5 5 2-2 4 4M17 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  copy:'M10 9h9q2 0 2 2v8q0 2-2 2h-9q-2 0-2-2v-8q0-2 2-2ZM4 15q-1 0-1-1V5q0-2 2-2h9q2 0 2 2',
  back:'M20 12H4m7-7-7 7 7 7',
  next:'M9 6l6 6-6 6',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 20a7 6 0 0 1 14 0',
  check:'M4 12l5 5L20 6',
  plus:'M12 5v14M5 12h14',
  sync:'M3 8h17l-5-5m6 13H4l5 5',
  globe:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-5 5-5 15 0 20 5-5 5-15 0-20Z',
  restore:'M3 11a9 9 0 1 1 2.6 7.4M3 5v6h6m3-4v5l3 2',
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
  $('#open-restore').hidden = !statusInfo.management;
  renderSetup();
  renderSync();
  renderConnections();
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

// The sample viewer and read-only dashboard never load pairing or camera code.
let connections, loadingConnections;
function renderConnections() {
  if (connections) return connections.render();
  if (!statusInfo.management || loadingConnections) return;
  loadingConnections = import('/connect.js').then(({createConnections}) => {
    connections = createConnections({
      $, t, el, label, icon, count, fullTime, sources, request, reportError,
      status:() => statusInfo,
      project:() => !setup.hidden ? projectName.value : filters.project || transcript?.session.project,
      onSynced:() => refresh(false,false,true),
    });
    connections.render();
    renderSync();
  }).catch(() => {
    loadingConnections = null;
    notice(t('unavailable'));
  });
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
    // A heartbeat or a capture scan should not rebuild the conversation list.
    if (background && !errorReading && statusInfo?.management && info.management) {
      const archive = ({capture,pair,lastSync,sync,...rest}) => JSON.stringify({
        ...rest,devices:sync?.devices,pending:sync?.pending,deletedPending:sync?.deletedPending,
      });
      if (archive(info) === archive(statusInfo)) {
        statusInfo = info;
        if (info.lastSync) $('#status').textContent = t('lastSync') + ' · ' + date(info.lastSync);
        renderSync();
        renderConnections();
        return;
      }
    }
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
let editingSetup = false;
$('#selection').addEventListener('input',() => editingSetup = true);
$('#tools').addEventListener('click',() => editingSetup = true);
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
function enterSetup(editing = false) {
  editingSetup = editing;
  document.body.classList.remove('detail-open');
  document.body.classList.add('setup-open');
  setup.hidden = false;
  $('#quick-actions').hidden = true;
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
  $('#quick-actions').hidden = !statusInfo?.management || !connections;
  document.body.classList.remove('setup-open');
  $('#open-import').hidden = !statusInfo?.management;
}
function renderSetup() {
  if (!statusInfo.management) leaveSetup();
  if (statusInfo.management && setup.hidden && !statusInfo.messages) enterSetup();
  if (statusInfo.messages && !editingSetup && !preview && !busy) leaveSetup();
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
$('#open-import').onclick = () => enterSetup(true);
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
let lastReceipt, previousCount, newReceipt;
function renderLive(live) {
  const card = $('#sync-live');
  const target = $('#latest-received');
  const { latestReceived:item, messages } = statusInfo;
  card.hidden = !live;
  target.hidden = !live || !item || !!errorReading;
  if (target.hidden) {
    $('#latest-received bdi').textContent = '';
    label(target,'');
  }
  if (!live) {
    lastReceipt = item?.id;
    previousCount = statusInfo.management ? messages : undefined;
    newReceipt = undefined;
    return;
  }
  const state = errorReading ? 'offline' : live.state;
  card.dataset.state = state;
  const headline = [t(errorReading ? 'offline' : live.message),live.peer || t(live.mode)].join(' · ');
  if ($('#live-state').textContent !== headline) $('#live-state').textContent = headline;
  const when = live.lastSync ? t('lastSync') + ' ' + date(live.lastSync) : t('never');
  const counts = live.waiting ? t('changesPending') + ' ' + live.waiting : '↑ ' + live.sent + '   ↓ ' + live.received;
  $('#live-details-hint').textContent = [when,counts].join('  ·  ');
  label($('#live-details'),[t('syncTitle'),headline,when,t('sent') + ' ' + live.sent,
    t('received') + ' ' + live.received,t('changesPending') + ' ' + live.waiting].join(' · '));
  // Deleting the newest message can move the shortcut backwards. Only
  // highlight an arrival when the archive actually grew since the last poll.
  if (lastReceipt !== item?.id) {
    newReceipt = messages > previousCount ? item?.id : undefined;
    lastReceipt = item?.id;
  }
  previousCount = messages;
  if (target.hidden) return;
  const fresh = newReceipt === item.id;
  target.classList.toggle('fresh',fresh);
  $('#latest-label').textContent = t(fresh ? 'arrival' : 'viewReceived');
  $('#latest-received bdi').textContent = item.device;
  label(target,t('viewReceived') + ' · ' + item.device);
}

async function openReceived() {
  const item = statusInfo?.latestReceived;
  if (!statusInfo?.management || !item || busy || preview) return;
  if ($('#pair-dialog').open) $('#pair-dialog').close();
  if (!setup.hidden) leaveSetup();
  if (filtered()) {
    search.value = '';
    $('#match-message').checked = true;
    for (const key of Object.keys(filters)) filters[key] = '';
    await refresh();
    if (filtered() || errorReading) return;
  }
  await select(item.sessionId,true,true);
  if (transcript?.session.id !== item.sessionId) return;
  const index = transcript.messages.findIndex(m => m.id === item.id && m.syncState === 'received');
  if (index < 0) {
    notice(t('noDetail'));
    return refresh(false,false,true);
  }
  const article = $('.thread').querySelectorAll('article')[index];
  article.classList.add('arrival');
  article.tabIndex = -1;
  article.focus({preventScroll:true});
  article.scrollIntoView({block:'center'});
  if (newReceipt === item.id) {
    newReceipt = undefined;
    renderLive(connections.exchange());
  }
}
$('#pair-received').onclick = $('#latest-received').onclick = openReceived;
$('#live-details').onclick = () => $('#open-sync').click();

function renderSync() {
  const {sync,demo,needsToken,device,capture} = statusInfo;
  const opener = $('#open-sync');
  opener.hidden = demo || needsToken || !sync;
  const live = opener.hidden ? null : connections?.exchange();
  renderLive(live);
  if (opener.hidden) {
    if (syncDialog.open) syncDialog.close();
    return;
  }
  const state = errorReading ? 'offline' : live?.state || sync.state;
  const message = errorReading ? 'offline' : live?.message || state;
  const waiting = sync.pending + sync.deletedPending;
  const attention = waiting || sync.purgePending;
  opener.dataset.state = state === 'ok' && attention ? 'pending' : state;
  $('#pending-count').hidden = !waiting;
  $('#pending-count').textContent = waiting > 99 ? '99+' : String(waiting);
  const summary = [t('syncTitle'),t(message),t('pending') + ' ' + sync.pending];
  if (sync.deletedPending) summary.push(t('deletedPending') + ' ' + sync.deletedPending);
  if (sync.purgePending) summary.push(t('purgePending'));
  label(opener,summary.join(' · '));
  if (!syncDialog.open) return;
  const report = $('#sync-report');
  const heading = el('div','flow-row');
  heading.dataset.state = opener.dataset.state;
  heading.append(el('i','status-dot'),el('strong',null,t(message)));
  const mode = live?.mode || sync.mode;
  if (mode) heading.append(el('small','hint',t(mode)));
  report.replaceChildren(heading);
  if (errorReading) report.append(el('p','issue',t('connection')));
  else if (state === 'offline') report.append(el('p','issue',t(statusInfo.pair?.error === 'bridgeChanged' ? 'bridgeChanged' :
    mode === 'internet' ? 'onlineLinked' : 'directHint')));
  if (state === 'error') report.append(el('p','issue',t(syncErrors[sync.error] || 'retrySync')));
  if (sync.purgePending) report.append(el('p','issue',sync.purgePending + ' · ' + t('purgePending')));
  const metrics = el('div','metrics');
  for (const key of ['sent','received','pending','deletedPending']) {
    const cell = el('div');
    cell.append(el('strong',null,live?.[key] ?? sync[key]),el('small',null,t(key)));
    metrics.append(cell);
  }
  report.append(metrics);
  const details = live ? [['lastRound',live.lastSync]] : [['lastAttempt',sync.lastAttempt],['lastRound',sync.lastSuccess]];
  details.push(['thisDevice',device]);
  if (live?.peer) details.push(['linked',live.peer]);
  if (capture) details.push(['autoCapture',capture.rules.map(item =>
    sources[item.source] + (item.error ? ' · ' + t('captureIssue') : '')).join(', ') || t('captureOff')]);
  for (const [key,value] of details) {
    const row = el('div','flow-row hint');
    row.append(el('span',null,t(key)),el('span',null,key.startsWith('last') ? fullTime(value) : value));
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
    report.append(el('p','hint',t(['direct','internet'].includes(mode) ? 'directOrigin' : 'originHint')));
  }
}
$('#open-sync').onclick = () => {
  $('#sync-guide').open = statusInfo.sync.state === 'never' && !statusInfo.management;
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
async function openRestore() {
  if (!statusInfo?.management) return;
  if (document.body.classList.contains('drawer')) drawer(false);
  try {
    const {showRestore} = await import('/resume.js');
    const current = await read('status');
    showRestore({$, t, request, notice, projects:current.projects,
      preferred:filters.project || current.latestReceived?.project || transcript?.session.project});
  } catch { notice(t('unavailable')); }
}
$('#open-restore').onclick = openRestore;
$('#pair-restore').onclick = () => {
  $('#finish-pair').click();
  if (!$('#pair-dialog').open) openRestore();
};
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
if (!samples) {
  let lastCheck = Date.now();
  setInterval(() => {
    const active = ['connected','offline'].includes(statusInfo?.pair?.state) || statusInfo?.pair?.drive ||
      statusInfo?.capture?.rules.length;
    if (!active && Date.now() - lastCheck < 19000) return;
    if (document.hidden || loading || window.getSelection()?.toString()) return;
    lastCheck = Date.now();
    refresh(false,false,true);
  },2000);
}
