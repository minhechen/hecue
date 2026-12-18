[![Hecue。在 Codex 提问，用 Cursor 找回。跨设备搜索 AI 对话。](docs/hecue-zh.png)](https://minhechen.github.io/hecue/zh/)

<p align="center">
  <strong><a href="https://minhechen.github.io/hecue/demo/?q=trigram&amp;lang=zh">打开在线演示 ↗</a></strong> ·
  <a href="https://minhechen.github.io/hecue/zh/#sync">看双设备同步实测</a> ·
  <a href="README.md">English</a> ·
  <a href="https://github.com/minhechen/hecue/releases/latest">下载</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

**在笔记本上和 Codex 讨论离线搜索，换到台式机打开 Claude Code，接着问「刚才说好怎么处理两个字的搜索？」**

Hecue 把 **Codex、Claude Code、Cursor** 的对话同步到你的另一台电脑。你可以离线搜索原文，也可以开启[自动恢复](docs/restore.md)，让新对话带上项目最近的讨论。文件、运行中的任务和各工具的原生会话列表都留在原处。

**本地 SQLite** · **加密同步** · **无需注册 Hecue 账号** · **[MIT 开源](LICENSE)**

## 两台电脑免命令同步

[**Mac · Apple 芯片**](https://github.com/minhechen/hecue/releases/download/v0.3.3/Hecue-0.3.3-mac-arm64.zip) · [**Mac · Intel 芯片**](https://github.com/minhechen/hecue/releases/download/v0.3.3/Hecue-0.3.3-mac-x64.zip) · [**Windows · x64**](https://github.com/minhechen/hecue/releases/download/v0.3.3/Hecue-0.3.3-win-x64.zip)

打开应用前请先核对[签名状态与校验文件](https://github.com/minhechen/hecue/releases/tag/v0.3.3)。系统可能拦截未签名的应用。

两台电脑分别解压并打开 Hecue。第一台电脑选择一段对话，填写项目名称（例如 `Orbit`），预览并导入后点「连接另一台电脑」。第二台电脑可以直接在欢迎页扫码。

| 使用场景 | 第一台电脑 | 第二台电脑 |
| --- | --- | --- |
| 连着同一个可信 Wi-Fi | 点「在同一局域网」显示配对码 | 点「扫描或输入配对码」 |
| 不同网络，同时在线 | 点「不在同一网络」，选择中转服务后显示配对码 | 点「扫描或输入配对码」，选择相同的中转服务 |
| 不同时在线 | 点「使用网盘文件夹」，创建同步空间并复制设置密钥 | 私下接收并复制密钥，点「粘贴密钥并选择文件夹」 |

**跨网同步**需要两台电脑同时在线，并选择同一个中转服务。Hecue 不会自动切换中转服务。

- **自建中转（推荐）** 可独立管理配置和额度。[查看模板](https://github.com/minhechen/hecue/tree/main/bridge)，[部署到 Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/minhechen/hecue/tree/main/bridge)，然后在两台电脑上填入同一个 Workers 域名。
- **Hecue 免费中转** 已内置在 0.3.3 官方版中。两端都选它即可免填地址。每日额度由大家共用，用完后同步可能暂停。

如果任一端的网络无法访问 `workers.dev`，同一域名下的自建中转也可能连不上。可以改用同一局域网直连，或通过已有的网盘同步。

**双机配对**支持扫码、选择二维码截图或输入 12 位配对码。核对两台电脑上的六位数字完全一致后，分别点「数字一致，允许同步」。配对后双方的全部档案、新消息和删除操作都会同步。

**网盘同步**直接使用 iCloud 云盘、OneDrive 等已在两台电脑间同步的私有目录。每台电脑上传本机导入或自动收集的对话，删除操作双向同步。设置密钥请像密码一样保密。

**在第二台电脑确认消息已收到。** 状态栏会显示上次同步时间，以及待同步变更或已收发数量。点「新收到的消息」或「查看最近收到的消息」，就能跳到对话里对应的那一句。开启[自动收集](docs/capture.md)后，Codex 还在处理时，提问就可能已经同步过来，回复会稍后单独同步。

想关窗后继续同步，可以在每台电脑的「同步」里勾选「登录系统时自动启动 Hecue」。默认关闭。[配对与同步指南](docs/sync.md) · [从源码构建](desktop/README.md)

## 换台电脑，让新对话自动带上最近的讨论

1. 在接收端的 Hecue 桌面版打开「自动恢复上下文」，选择项目 `Orbit` 和目标工具 Claude Code。勾选「仅使用其他设备同步过来的消息」，再点「预览」。
2. 点「选择目录并启用」，选择平时启动 Claude Code 的工作目录。核对弹窗中的路径，确认允许 Hecue 在本机的工具设置中添加启动钩子。
3. 重启 Claude Code，按提示审核钩子，在刚才选定的目录**新建对话**就能接着问。支持启动钩子的 Codex 和 Cursor 也可以这样设置。

自动恢复默认关闭。每次新建对话时，Hecue 从符合条件的最新一段对话中选取近 7 天内最多 6 条消息。模型服务商可能收到这些片段。**自动收集**会把同一工具所有项目的新消息归到一个项目名下。若只想分享一个仓库的内容，可以核对原文后手动导入，使用单独的项目名。[查看试用示例、各工具限制及关闭方法](docs/restore.md)

## 用浏览器和命令行启动

装好 Node.js 24 和 Git 后，运行下面的命令。已下载源码的用户可直接在项目目录运行 `npm run setup`。

```sh
npx --yes github:minhechen/hecue#v0.3.3 setup
```

1. 浏览器会打开本地页面，列出 Codex、Claude Code、Cursor 的近期文件。此时只检查文件信息。
2. 选择一份文件，点「预览文件」，核对消息示例、数量和项目名。
3. 点「导入到 Hecue」，即可搜索文件中受支持的消息，或复制整段对话给另一个工具。

使用时保持终端开启，设置链接请勿分享。按 Ctrl+C 退出。本地搜索无需账号、API Key 或同步配置。[没找到会话文件？](docs/capture.md) · [接入第二台电脑](docs/sync.md)

## 只记得一个词，也能找回整段讨论

点开下方任一关键词，直接查看搜索结果。公开演示使用 9 段虚构对话，无需安装、账号或模型 API Key。

| 还记得的词 | 能找回的内容 |
| --- | --- |
| [Codex 里的「笔记」](https://minhechen.github.io/hecue/demo/?source=codex&project=Orbit&q=%E7%AC%94%E8%AE%B0&lang=zh) | 当初为什么给中文短词单独做了搜索逻辑，还有那段 SQL |
| [Claude Code 里的 GPX](https://minhechen.github.io/hecue/demo/?source=claude&project=Atlas&q=GPX&lang=zh) | 上次给 GPS 设备选定的导出格式 |
| [Cursor 里的 viewport](https://minhechen.github.io/hecue/demo/?source=cursor&project=Atlas&q=viewport&lang=zh) | 网络慢时优先加载哪些地图瓦片 |

只记得提问和回复中各一个词？打开 [**trip GPX** 示例](https://minhechen.github.io/hecue/demo/?q=trip+GPX&match=thread&lang=zh)，切换「同一条消息」和「整段对话」试试。`trip` 在提问中，`GPX` 在回答中。默认要求所有词出现在同一条消息里。在源码目录也可以运行 `node src/cli.mjs search "trip GPX" --match thread --demo`。

点「复制上下文」可以把对话带到另一个工具。在线演示还可以点「分享搜索」，生成包含关键词和筛选条件的链接。本地档案没有这个分享入口。

[![Hecue 界面。左侧按工具、项目和设备筛选，中间展示搜索结果，右侧保留对话原文和代码。](docs/dashboard.png)](https://minhechen.github.io/hecue/demo/?lang=zh)

## 一台电脑就能验证跨设备同步

准备好 Node.js 24 和 Git，运行下面这条命令。

```sh
npx --yes github:minhechen/hecue#v0.3.3 demo-sync
```

1. 模拟笔记本向 Codex 提问。回复还没写入，模拟台式机就能通过 MCP 查到提问原文「How should we search offline?」。
2. Codex 的回复和台式机上 Cursor 的追问双向同步。程序校验两边的搜索结果一致。
3. 模拟 Claude Code 在台式机新建会话。`Orbit` 只收到笔记本上的 Codex 问答，本机的 Cursor 追问被排除。换成另一个项目 `Atlas` 则返回空结果，随后程序删除临时数据。

网页展示搜索界面。[这段脚本](examples/two-devices.mjs)使用虚构消息，两套临时数据库实际执行加密同步与 MCP 查询。也可以[直接看运行结果](https://minhechen.github.io/hecue/zh/#sync)。

<details>
<summary>离线体验或从源码运行</summary>

可以[下载单文件离线演示](https://github.com/minhechen/hecue/releases/latest/download/hecue-demo.html)，也可以用 Node.js 22.13+ 和 Git 运行源码。

```sh
git clone https://github.com/minhechen/hecue.git
cd hecue
npm run demo
```

访问 [127.0.0.1:47821](http://127.0.0.1:47821)，点击右上角「中文」。按 **/** 搜索，**J / K** 切换会话，**?** 查看快捷键。用 `npm run demo:sync` 复现同步，用 `npm run build:demo` 生成离线演示，用 `npm test` 运行测试。

</details>

## 接入自己的记录

在源码目录运行 `npm link` 安装命令，或者把下文的 `hecue` 替换成 `node src/cli.mjs`。

### 1. 用命令行导入对话

用向导导入过的用户可直接跳到第 2 步。将路径换成你检查过的会话文件。两台电脑上的同一个项目使用相同的项目名，设备名分别设置。

```sh
hecue init --device "Office Mac"
hecue import codex ./rollout.jsonl --project Orbit --dry-run
hecue import codex ./rollout.jsonl --project Orbit
hecue search "离线搜索" --project Orbit
hecue serve
```

`--dry-run` 只在内存中统计可导入的消息。只读面板 `hecue serve` 和管理页面 `hecue setup` 都能查看当前档案中的所有项目。

| 工具 | 支持的历史文件 | 新消息 |
| --- | --- | --- |
| Codex | `~/.codex/sessions/` 下的会话 JSONL | UserPromptSubmit 和 Stop |
| Claude Code | `~/.claude/projects/` 下的项目 JSONL | UserPromptSubmit 和 Stop |
| Cursor | Agent 对话 JSONL 或导出的 Markdown | beforeSubmitPrompt 和 afterAgentResponse |

需要持续记录时，参考[采集指南](docs/capture.md)为指定项目添加钩子，或对选中的目录执行 `import … --watch`。同一段对话只选一种采集方式，避免重复。格式因客户端版本而异。

没有原生会话 ID 的同名导出文件，可以在首次导入时用 `--namespace laptop` 等固定名称区分。重复导入同一批文件时沿用相同名称。

加上 `--match thread` 可在一段对话内跨消息匹配，每个关键词都要满足当前筛选条件。`--json` 返回最近命中的消息 ID 和位置，`--limit 10 --offset 10` 可查看第 11 到 20 条结果。

如果 Node.js 自带的 SQLite 不支持 FTS5，Hecue 会逐条搜索消息。历史记录较多时速度会慢一些。换回支持 FTS5 的版本后，首次打开档案会自动补建索引。

### 2. 用私有网盘或中继同步

已用桌面版配置同步的用户可以跳过这一步。命令行也支持网盘文件夹和自托管中继。

1. 只运行一次 `hecue keygen`，将结果保存到密码管理器，两端使用同一个环境变量 `HECUE_KEY`。
2. 在已配置的私有同步盘中选择一个空目录。两台机器上的路径可以不同。
3. 分别运行下面的命令。默认每 10 秒检查一次增量，按 Ctrl+C 停止。

```sh
hecue sync "$HOME/PrivateDrive/Hecue" --watch
```

消息和回复分别同步。源设备上传完成后即可离线。没有共享网盘时，也可以搭建[自托管中继](docs/sync.md#2b-run-your-own-relay)，通过 HTTPS 或 SSH 隧道连接。中继只持有单独的访问令牌，消息由客户端加密。

### 3. 让不同 AI 工具查到历史

按照 [MCP 配置示例](docs/mcp.md)注册 `hecue mcp --project Orbit`。首次试用加上 `--demo`，只能查到演示数据。接入自己的记录后，可以直接问另一台电脑上的 AI：

> 用 Hecue 查一下 Orbit 项目中关于离线搜索的讨论。我们之前选了什么方案？请引用原始消息，标明来源工具和设备。

AI 可以通过 `search_history` 搜索、`recent_context` 查看近期对话、`get_conversation` 分页读取原文。[自动恢复](docs/restore.md)可以独立使用，无需配置 MCP。

## 查看同步状态与清理历史

- 「同步」显示消息来源设备、待上传和待同步删除的数量、最近同步结果。已上传表示写入了同步存储，另一台电脑还需完成同步才能收到。
- 在管理页面点对话右上角的删除按钮，可预览并删除这一段对话。「隐私与保留期限」会按最后一条消息的时间，预览所有项目中超过指定天数未更新的整段对话。自动清理默认关闭。
- **删除前请先将所有设备升级到 v0.2.0 或更高版本**。双方同步后，已删除消息的相同 ID 不会再次导入。源文件、备份和其他导出副本可能仍然保留。[了解保留期限和中继清理](docs/sync.md#delete-history-and-set-retention)

## 隐私边界

- 本地 SQLite 数据库包含明文，默认在 `~/.hecue/history.sqlite`。请使用磁盘加密，数据库和密钥都放在网盘之外。
- 同步会发送当前档案中本机采集的所有项目记录。可通过 `--home DIR` 或 `HECUE_HOME` 分开工作和个人档案，分别使用独立的同步目录和密钥。
- 删除原工具中的对话不会清除 Hecue 档案。常见密钥会尝试脱敏，敏感内容仍需自行检查。交给 AI 查询的原文可能会传给模型服务商。
- 原生会话列表、附件、运行中的任务和模型内部状态不在同步范围内。阅读[安全说明](SECURITY.md)了解限制。

欢迎提交 [Issue](https://github.com/minhechen/hecue/issues/new/choose) 或 [Pull Request](CONTRIBUTING.md)。请用虚构样例复现问题，保护真实聊天记录。觉得有用的话，可以点个 Star，让更多人发现这个项目。
