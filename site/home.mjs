const base = 'https://minhechen.github.io/hecue/';
const repo = 'https://github.com/minhechen/hecue';
const paths = {
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  out: 'M6 18 18 6M7 6h11v11',
  star: 'm12 2 3 6.6 7 .8-5.2 5 1.4 7L12 18l-6.2 3.4 1.4-7L2 9.4l7-.8Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  copy: 'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-1-1-1H4Q3 3 3 4v10q0 1 1 1h1',
  search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0m12 5 6 6',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M4 10h16v11H4zM12 14v3',
  screen: 'M2 4h20v13H2zM8 21h8m-4-4v4',
  laptop: 'M4 5h16v12H4ZM2 20h20',
  check: 'M4 12l5 5L20 6',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

export function home(zh, version, replay) {
  const t = (en, cn) => zh ? cn : en;
  const lang = t('en', 'zh');
  const root = t('./', '../');
  const docs = t(repo + '/blob/main/docs/sync.md', repo + '/blob/main/README.zh-CN.md');
  const download = (platform, name, detail) => `<a class="download" href="${repo}/releases/download/v${version}/Hecue-${version}-${platform}.zip">
    ${icon(platform === 'win-x64' ? 'screen' : 'laptop')}<span><strong>${name}</strong><small>${detail}</small></span>${icon('download')}</a>`;
  const demo = root + 'demo/?lang=' + lang;
  const title = t('Hecue — Search Codex, Claude Code and Cursor history across devices', 'Hecue — 跨设备搜索 Codex、Claude Code 和 Cursor 的对话记录');
  const description = t('Sync Codex, Claude Code and Cursor chats across computers. Search offline or opt in to restore recent project context in a new chat. No Hecue account or terminal.', '跨电脑加密同步 Codex、Claude Code 和 Cursor 的对话。支持离线搜索，可授权新对话自动恢复项目最近的讨论。无需注册 Hecue 账号或打开终端。');
  const brand = `<a class="brand" href="${root}${t('','zh/')}"><img width="36" height="36" src="${root}icon.svg" alt="">Hecue</a>`;
  function command(which) {
    return `<div class="command"><code>npx --yes github:minhechen/hecue#v${version} ${which}</code>
      <button type="button" data-copy aria-label="${t('Copy command','复制命令')} ${which}">${icon('copy')}<span>${t('Copy','复制')}</span></button></div>`;
  }
  const search = (source,project,term,label,thread = false) => `<a class="example" href="${demo}&amp;source=${source}&amp;project=${project}&amp;q=${encodeURIComponent(term)}${thread ? '&amp;match=thread' : ''}">
    <span>${icon('search')}${term}</span><strong>${label}</strong><small>${{codex:'Codex',claude:'Claude Code',cursor:'Cursor'}[source]} · ${project} ${icon('out')}</small></a>`;
  const star = `<a class="btn star" href="${repo}">${icon('star')}${t('Star on GitHub','去 GitHub 加星')}</a>`;
  return `<!doctype html>
<html lang="${t('en','zh-CN')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self'; style-src 'self'; script-src 'self'">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${base}${t('','zh/')}">
<link rel="alternate" hreflang="en" href="${base}">
<link rel="alternate" hreflang="zh-CN" href="${base}zh/">
<link rel="alternate" hreflang="x-default" href="${base}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Hecue">
<meta property="og:url" content="${base}${t('','zh/')}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${base}hecue${t('','-zh')}.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${root}icon.svg">
<link rel="stylesheet" href="${root}home.css">
<script src="${root}tour.js" defer></script>
</head>
<body>
<header><nav class="wrap">${brand}
  <a class="wide" href="#sync">${t('How it works','同步原理')}</a>
  <a class="wide" href="#restore">${t('Auto-restore','自动恢复')}</a>
  <a class="wide" href="#start">${t('Quick start','快速开始')}</a>
  <a class="wide" href="${docs}">${t('Docs','文档')}${icon('out')}</a>
  <a class="switch" href="${t('zh/','../')}" lang="${t('zh-CN','en')}">${t('中文','EN')}</a>${star}
</nav></header>
<main>
  <section class="wrap hero">
    <div>
      <div class="eyebrow"><i></i>${t('Open source · AI chat history','开源工具 · AI 对话历史')}</div>
      <h1>${t('Ask in Codex.','在 Codex 提问，')}<br><em>${t('Find it in Cursor.','用 Cursor 找回。')}</em></h1>
      <p>${t('Sync Codex, Claude Code and Cursor conversations across computers. Search the original messages or let a new chat start with the latest discussion from your project.', '在另一台电脑上搜到 Codex、Claude Code 和 Cursor 的对话原文。开启自动恢复后，新对话还能带上这个项目最近的讨论。')}</p>
      <div class="buttons"><a class="btn solid" href="#start">${icon('download')}${t('Get Hecue','下载桌面版')}</a>
      <a class="btn" href="${demo}&amp;q=trigram">${t('Try the live demo','打开在线演示')}${icon('arrow')}</a></div>
      <small>${t('Mac and Windows · No account or terminal needed.','支持 Mac 和 Windows，无需注册或打开终端。')}</small>
    </div>
    <div class="art"><img src="${root}devices.svg" width="640" height="425" alt="${t('A laptop and desktop exchanging chat messages through Hecue','笔记本和台式机通过 Hecue 交换消息')}"></div>
  </section>
  <section class="band" id="sync"><div class="wrap split">
    <div class="story">
      <div class="eyebrow">${icon('lock')}${t('Encrypted sync','加密同步')}</div>
      <h2>${t('Find the question before the answer arrives.', '回复还没来，提问已经能搜到了。')}</h2>
      <p>${t('With capture and sync enabled, your laptop can send a prompt while Codex is still thinking. A desktop assistant can look it up through read-only MCP. The reply syncs separately.', '启用采集和同步后，即使 Codex 还在处理，笔记本也能先把提问同步出去。台式机上的 AI 可以通过只读 MCP 查到提问，稍后再查回复。')}</p>
      <a href="#cli">${t('Reproduce this on one computer','用一台电脑复现')}${icon('arrow')}</a>
    </div>
    <div class="replay" data-tour>
      <div class="tabs" role="group" aria-label="${t('Sync example','同步示例')}">
        <button type="button" aria-pressed="true" aria-controls="first">${icon('screen')} 01 · ${t('On desktop','台式机查提问')}</button>
        <button type="button" aria-pressed="false" aria-controls="second">${icon('laptop')} 02 · ${t('Back on laptop','笔记本看追问')}</button>
      </div>
      <div class="results" aria-live="polite">
      ${replay.map((step,i) => `<div id="${i ? 'second':'first'}" ${i?'hidden':''}>
        <code>${step.call}</code>
        ${step.rows.map(row => `<div class="row"><small><b class="${row.client.toLowerCase()}"></b>${row.client} <span> / </span> ${row.device}</small><p>${row.text}</p></div>`).join('')}
        <small class="outcome">${icon('check')}${i ? t('Both devices returned the same two results.', '两台设备查到的两条结果一致。') : t('Found the prompt before the reply.', '回复前已查到提问。')}</small>
        </div>`).join('')}
      </div>
      <div class="legend"><a href="${repo}/blob/main/examples/two-devices.mjs">${t('Recorded CLI output · sample data','命令行实测输出 · 虚构数据')}${icon('out')}</a><button type="button" data-next>${t('Next step','下一步')}${icon('arrow')}</button></div>
    </div>
  </div></section>
  <section class="wrap split" id="restore">
    <div>
      <div class="eyebrow">${icon('laptop')}${t('Auto-restore · Optional','自动恢复上下文 · 按需开启')}</div>
      <h2>${t('Ask the follow-up in Claude Code.', '换台电脑，接着问。')}</h2>
      <p>${t('You designed offline search with Codex on a laptop. After sync, open a new Claude Code chat on your desktop and ask “How did we plan to handle two-character queries?”', '在笔记本上和 Codex 讨论过离线搜索。同步后，换到台式机新建 Claude Code 对话，接着问「刚才说好怎么处理两个字的搜索？」')}</p>
      <a class="line" href="${demo}&amp;source=codex&amp;project=Orbit&amp;q=trigram">${t('Read the sample Codex chat','查看这段 Codex 示例原文')}${icon('arrow')}</a>
    </div>
    <div class="downloads">
      <h3>${t('On the receiving computer','在接收端设置')}</h3>
      <ol>
        <li>${t('In Hecue Desktop, open Auto-restore. Pick a project label and a client, then preview the excerpt.', '在 Hecue 桌面版打开「自动恢复上下文」。选择项目标签和目标工具，预览片段。')}</li>
        <li>${t('Choose the exact workspace folder and approve the startup hook in the client settings.', '选择工作目录，核对并允许 Hecue 在工具设置中添加启动钩子。')}</li>
        <li>${t('Restart the client, approve the hook if prompted and start a new chat in that folder.', '重启工具，按提示审核钩子，在选定的目录里新建对话。')}</li>
      </ol>
      <small>${t('Off by default. A new chat can receive up to six messages from one conversation in the last seven days. Its model provider may receive them. Your files and running tasks stay in place.', '默认关闭。每次新建对话时，最多带入近 7 天内同一段对话中的 6 条消息，模型服务商可能收到这些片段。文件和运行中的任务都留在原处。')}</small>
      <a class="line" href="${repo}/blob/main/docs/restore.md">${t('Setup, limits and removal','配置、限制和关闭方法')}${icon('out')}</a>
    </div>
  </section>
  <section class="wrap examples">
    <div class="eyebrow">${t('Search the sample archive','搜索示例档案')}</div>
    <h2>${t('Remember one word? Start there.', '只记得一个词？从这里找。')}</h2>
    <p>${t('Open a result to read the source, then copy the conversation into your next chat.', '点开结果查看原文，复制整段上下文，就能带到下一次对话里。')}</p>
    <div class="queries">
      ${search('codex','Orbit','笔记',t('Why do short Chinese queries need a fallback?', '为什么两个字的搜索要单独处理？'))}
      ${search('claude','Atlas','trip GPX',t('One word in the question, one in the reply. Which format did we pick?', '提问和回复各记得一个词，当时选了哪种导出格式？'),true)}
      ${search('cursor','Atlas','viewport',t('Which map tiles load first on a slow connection?', '网速慢时，应该先加载哪些地图瓦片？'))}
    </div>
  </section>
  <section id="start" class="wrap split start">
    <div>
      <div class="eyebrow">${t('Quick start','快速开始')}</div>
      <h2>${t('Pair your computers.', '连接两台电脑。')}</h2>
      <p>${t('Import a chat on the first computer. Choose “Connect a computer” and then “Same network” on trusted Wi-Fi. Scan the code from the welcome screen on the second computer.', '在第一台电脑导入一段对话，点「连接另一台电脑」。同一个可信 Wi-Fi 下选「在同一局域网」。在第二台电脑的欢迎页直接扫码。')}</p>
      <p>${t('On different networks, keep both computers online. We recommend “Your own bridge” for control over your quota. To skip address entry, choose “Free Hecue bridge” on both computers. It has a shared daily quota.', '跨网同步需要两台电脑同时在线。推荐「自建中转」，额度由你管理。也可以在两端都选「Hecue 免费中转」，免填地址，每日额度由大家共用。')}</p>
      <p>${t('Confirm matching digits on both screens to sync archives and deletions both ways. Online at different times? Use a synced folder.', '核对六位数字，两端确认后，全部档案和删除操作都会双向同步。两台电脑不同时在线，可以用网盘文件夹。')}</p>
      <a class="line" href="${docs}">${t('Pairing guide','配对指南')}${icon('out')}</a> ·
      <a class="line" href="${repo}/tree/main/bridge">${t('Host your own bridge','自建中转指南')}${icon('out')}</a>
    </div>
    <div class="downloads">
      <h3>Hecue Desktop · v${version}</h3>
      ${download('mac-arm64','macOS',t('Apple silicon · M series','Apple 芯片 · M 系列'))}
      ${download('mac-x64','macOS',t('Intel processors','Intel 芯片'))}
      ${download('win-x64','Windows','x64 · Intel / AMD')}
      <small>${t('Check the release notes for signing status. Your OS may block unsigned builds.', '签名状态见发布说明，系统可能拦截未签名的应用。')} <a href="${repo}/releases/tag/v${version}">${t('Checksums','校验文件')}${icon('out')}</a></small>
      <small>${t('Check the status bar for pending changes and the last sync. Click “View last received message” to jump to the exact line on the second computer.', '状态栏显示待同步变更和上次同步时间。在第二台电脑上点「查看最近收到的消息」，就能跳到对话里对应的那一句。')}</small>
    </div>
  </section>
  <section id="cli" class="wrap split start">
    <div>
      <div class="eyebrow">${t('Optional CLI','可选命令行工具')}</div>
      <h2>${t('Prefer a terminal?', '习惯用终端？')}</h2>
      <p>${t('Use Node.js 24 and Git. Setup opens a browser with the same pairing and capture controls.', '使用 Node.js 24 和 Git，在浏览器中也能配对电脑、开启自动收集。')}</p>
    </div>
    <div>
      <h3>${t('Open the local setup page','打开本地向导')}</h3>
      ${command('setup')}
      <h3>${t('Try encrypted sync with fictional chats','用虚构对话模拟两台设备加密同步')}</h3>
      ${command('demo-sync')}
      <span class="state" role="status"></span>
    </div>
  </section>
  <section class="wrap notes">
    <h2>${t('What stays on your computer?', '哪些信息保留在本地？')}</h2>
    <p>${t('Search works offline. Local archives hold readable text. Live sync uses end-to-end TLS. Your chosen bridge sees IP addresses, timing and traffic sizes. Hecue never switches bridges automatically. Auto-capture is optional for each tool and covers all its projects. If an assistant retrieves a conversation, its model provider may receive the excerpt.', '离线也能搜索。本地档案保存明文。实时同步采用端到端 TLS 加密。你选择的中转服务可见 IP 地址、连接时间和流量大小。Hecue 不会自动切换中转服务。自动收集按工具开启，涵盖该工具的所有项目。允许 AI 查询历史时，取回的片段可能会发给模型服务商。')}</p>
    <a class="line" href="${repo}/blob/main/SECURITY.md">${t('Read the privacy limits','了解隐私边界')}${icon('out')}</a>
  </section>
</main>
<footer><div class="wrap">${brand}<a href="${repo}/blob/main/LICENSE">MIT</a><a href="${repo}/blob/main/CONTRIBUTING.md">${t('Contribute','参与贡献')}</a><a href="${repo}">GitHub ${icon('out')}</a></div></footer>
</body>
</html>`;
}
