<p align="center"><img src="web/icon.svg" alt="" width="68"></p>
<h1 align="center">AI Context Hub</h1>
<p align="center"><strong>在公司用 Codex 问过的问题，回家用 Claude Code 或 Cursor 也能查到原文。</strong></p>
<p align="center"><a href="README.md">English</a> · <a href="https://github.com/minhechen/ai-context-hub/releases/latest/download/ai-context-hub-demo.html">离线演示下载</a> · <a href="docs/capture.md">采集配置</a> · <a href="docs/sync.md">同步指南</a> · <a href="docs/mcp.md">MCP 配置</a> · <a href="CONTRIBUTING.md">参与贡献</a></p>

把不同电脑上的 AI 对话放进一个可搜索的个人档案。你可以按项目、设备、工具筛选，用中文或英文查找原文，复制整段上下文，也能让 AI 通过只读 MCP 服务按需查询。数据保存在本机，跨设备同步按需开启。

**Node.js 22.13+** · **零 npm 依赖** · **无需账号或模型 API Key** · [MIT 开源](LICENSE)

![界面示例，左侧按来源、项目和设备筛选，中间是跨工具对话列表，右侧显示原文和代码](docs/dashboard.png)

## 先看看效果

推荐使用 Node.js 24，并安装 Git。

```sh
npx --yes github:minhechen/ai-context-hub#v0.1.0 demo
```

打开 [127.0.0.1:47821](http://127.0.0.1:47821)，点击右上角的「中文」，搜索「笔记」或 `trigram`，试试「复制上下文」。按 **/** 搜索，按 **J / K** 切换会话。演示只在内存中使用 9 段虚构对话，不扫描本机历史。

也可以从源代码运行。

```sh
git clone https://github.com/minhechen/ai-context-hub.git
cd ai-context-hub
npm run demo
```

| 想体验什么 | 在项目目录运行 |
| --- | --- |
| 在一台电脑上模拟两台设备加密同步，并用 MCP 查询 | `npm run demo:sync` |
| 生成一个双击即可打开的离线演示文件 | `npm run build:demo`，然后打开 `dist/index.html` |
| 运行测试 | `npm test` |

## 接入自己的记录

在源码目录运行 `npm link` 安装命令，或者把下文的 `ai-context-hub` 替换成 `node src/cli.mjs`。

### 1. 先导入一段对话

将路径换成你检查过的会话文件。两台电脑上的同一个项目使用相同的项目名，设备名分别设置。

```sh
ai-context-hub init --device "Office Mac"
ai-context-hub import codex ./rollout.jsonl --project Orbit --dry-run
ai-context-hub import codex ./rollout.jsonl --project Orbit
ai-context-hub search "离线搜索" --project Orbit
ai-context-hub serve
```

`--dry-run` 只在内存中统计可导入的消息。打开本地面板可以查看这个档案中的所有项目。

| 工具 | 支持的历史文件 | 新消息 |
| --- | --- | --- |
| Codex | `~/.codex/sessions/` 下的会话 JSONL | UserPromptSubmit 和 Stop |
| Claude Code | `~/.claude/projects/` 下的项目 JSONL | UserPromptSubmit 和 Stop |
| Cursor | Agent 对话 JSONL 或导出的 Markdown | beforeSubmitPrompt 和 afterAgentResponse |

需要持续记录时，参考[采集指南](docs/capture.md)为指定项目添加钩子，或对选中的目录执行 `import … --watch`。同一段对话只选一种采集方式，避免重复。格式因客户端版本而异。

### 2. 在两台电脑间同步

1. 只运行一次 `ai-context-hub keygen`，将结果保存到密码管理器，两端使用同一个环境变量 `AI_CONTEXT_HUB_KEY`。
2. 在已配置的私有同步盘中选择一个空目录。两台机器上的路径可以不同。
3. 分别运行下面的命令。默认每 10 秒检查一次增量，按 Ctrl+C 停止。

```sh
ai-context-hub sync "$HOME/PrivateDrive/Hub" --watch
```

消息和回复分别同步。源设备上传完成后即可离线。没有共享网盘时，也可以搭建[自托管中继](docs/sync.md#2b-run-your-own-relay)，通过 HTTPS 或 SSH 隧道连接。中继只持有单独的访问令牌，消息由客户端加密。

### 3. 让不同 AI 工具查到历史

按照 [MCP 配置示例](docs/mcp.md)注册 `ai-context-hub mcp --project Orbit`。首次试用加上 `--demo`，只能查到演示数据。接入自己的记录后，可以直接问另一台电脑上的 AI：

> 用 AI Context Hub 查一下 Orbit 项目中关于离线搜索的讨论。我们之前选了什么方案？请引用原始消息，标明来源工具和设备。

AI 可以通过 `search_history` 搜索、`recent_context` 查看近期对话、`get_conversation` 分页读取原文。需要自动带入近期内容时，可在支持的工具中配置[会话启动钩子](docs/capture.md#optional-start-a-session-with-recent-context)。

## 隐私边界

- 本地 SQLite 数据库包含明文，默认在 `~/.ai-context-hub/history.sqlite`。请使用磁盘加密，数据库和密钥都放在网盘之外。
- 同步会发送当前档案中本机采集的所有项目记录。可通过 `--home DIR` 或 `AI_CONTEXT_HUB_HOME` 分开工作和个人档案，分别使用独立的同步目录和密钥。
- 同步按追加方式保存历史。删除原工具中的对话不会清除已同步副本。常见密钥会尝试脱敏，敏感内容仍需自行检查。交给 AI 查询的原文可能会传给模型服务商。
- 原生会话列表、附件、运行中的任务和模型内部状态不在同步范围内。阅读[安全说明](SECURITY.md)了解限制。

欢迎提交 [Issue](https://github.com/minhechen/ai-context-hub/issues/new/choose) 或 [Pull Request](CONTRIBUTING.md)。请用虚构样例复现问题，保护真实聊天记录。觉得有用的话，可以点个 Star，让更多人发现这个项目。
