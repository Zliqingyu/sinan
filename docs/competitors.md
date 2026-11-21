# 竞品拆解：能抄什么，不能抄什么

数据来自 2026-11-21 的浅克隆与 GitHub / Docker Hub / PyPI 元数据。**延迟类数字没有测**——这台机器没有 Docker、没有桌面会话，Chatbox / Cherry Studio 是 Electron 桌面应用，Khoj 需要 Postgres + pgvector。与其编数字，不如把能核实的部分做实。

## 一张表

| | Sinan | Chatbox | Cherry Studio | LibreChat | Khoj |
|---|---|---|---|---|---|
| 形态 | 本地 Node 服务 + PWA | Electron + Web | Electron | Node + MongoDB | Python + Postgres |
| 许可证 | 私有（未定） | GPL-3.0 | AGPL-3.0 | **MIT** | AGPL-3.0 |
| 代码量（TS/JS/Py 行） | ~16.5k | ~14k | ~223k | ~160k | ~83k |
| 安装体积 | 1.37 MB 前端 + Node | 官网分发，GitHub 无安装包 | 248 MB (.deb) / 295 MB (AppImage) | 971 MB (Docker 镜像) | 6.6 MB wheel（依赖另算） |
| 自带记忆 | ✅ 文件式 Brain | ✅ | ✅ | 部分（Agent 内） | ✅ 核心卖点 |
| 遥控电脑 | ✅ SSH + 一行安装 Agent | ❌ | ❌ | 部分（MCP 工具） | ❌ |
| MCP | ❌（自己做工具，不接 MCP Server） | ✅ | ✅ | ✅ | 未核实 |
| 移动端 | ✅ PWA | 有（官网分发） | ❌ 桌面 | 响应式 Web | ✅ Android/桌面/Obsidian/Emacs |

## 能抄的

### 1. LibreChat（MIT，唯一可以搬代码的）

- `librechat.example.yaml` 的 `custom:` 端点写法：`baseURL` + `apiKey` + `models.fetch: true`。我们现在的 provider 要手动填模型名，**照这个加上「拉取模型列表」**，是实打实的体验提升。
- `scripts/` 里的余额/额度统计脚本，对应我们想做的 token 用量展示。
- Agent / MCP 的配置结构，将来我们要接 MCP Server 时可以直接对照。

### 2. Chatbox（GPL-3.0，只看思路）

- 供应商配置向导：先选预设（OpenAI/Anthropic/Gemini/自定义），再填 key，最后拉模型——我们现在的表单偏“工程师向”。
- 消息操作条（重试 / 复制 / 删除 / 重新生成）和上下文占用指示。
- `src/shared` 里把 provider 抽象成统一接口的做法，和我们 `server/llmProxy.ts` 结构相近，可以对照补齐协议差异。

### 3. Cherry Studio（AGPL-3.0，只看思路）

- 助理（Assistant）预设：一套人格 + 模型 + 提示词打包复用——我们的“会话预设”可以升级成这个。
- 知识库面板的分组/检索交互。
- MCP Server 管理页：列表、启停、工具数、连接状态——将来接 MCP 时照这个做管理界面。

### 4. Khoj（AGPL-3.0，只看思路）

- **Automations**：定时/条件触发的任务（“每天 9 点总结昨天的记忆”），正好补我们做梦之外的自动化。
- Research 模式：多轮检索 + 引用汇总。
- 客户端矩阵（Web/Android/桌面/Obsidian/Emacs）：说明“第二大脑”这类产品需要多个入口；我们的 PWA 是第一步，Obsidian 插件是低成本的第二入口。

## 不能抄的

- **GPL-3.0 / AGPL-3.0 的代码不能合进闭源产品**。Chatbox、Cherry Studio、Khoj 只能读思路、重写实现。AGPL 还多一条：就算只提供网络服务，改了也要开源。
- LibreChat 是 MIT，可以搬，但保留版权声明。

## 对我们最有价值的三条

1. **模型自动发现**（LibreChat 的 `models.fetch`）——省掉用户手填模型名，这是 BYOK 产品第一道劝退点。
2. **供应商预设向导**（Chatbox 的流程）——把“协议 + baseURL + key + 模型”四步压成两步。
3. **Automations**（Khoj 的概念）——把我们只有“夜间做梦”一个定时任务，扩展成用户可配置的定时记忆/提醒。

## 为什么没有延迟对比

要测同机首字延迟，需要：一台能跑 Electron 的桌面会话（Chatbox/Cherry），或 Docker + MongoDB（LibreChat），或 Postgres + pgvector + 嵌入模型（Khoj）。这台 VPS 只有 2 核 / 3.8 GB 内存且没有 Docker。`docs/benchmark.md` 里留了方法；你在自己电脑上装一个竞品，用同一个 provider、同一句 prompt 就能补上那一列。
