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
| MCP | ✅（stdio，可管理/调用） | ✅ | ✅ | ✅ | 未核实 |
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


## 2026-11-22 更新：现状与缺口

上面那张表是 11-21 的状态，之后已经补掉：模型自动发现、供应商三步向导、MCP（列表/工具/调用）、端口转发、Known Hosts 校验、会话浏览（13 个 CLI）。

对照 cc-switch 和 Chatbox，**还缺的**按价值排：

### 对标 cc-switch

| 缺口 | 说明 | 价值 |
|---|---|---|
| 完整会话内容 | 我们只有首句预览；cc-switch 能看结构化轮次、工具调用/结果、图片、失败 | 高 |
| 会话全文搜索 / 导出 Markdown / 复制单轮 | 现在只能按预览和项目名过滤 | 高 |
| 用量与费用统计 | 按会话/模型统计 token 与成本；我们只有单条消息的 usage | 中 |
| CLI 安装/升级与一键续接 | cc-switch 能装/升级 CLI、直接在你的终端里 resume；我们只复制命令 | 中 |
| CLI 配置管理 | 给每个 CLI 切换供应商、写配置文件、备份；我们完全不碰 CLI 配置 | 低（和"遥控台"定位不同） |
| 本地路由/代理 | 把多个 CLI 统一指向一个端点；我们只代理自家 Chat | 低（暂不需要） |

### 对标 Chatbox

| 缺口 | 说明 | 价值 |
|---|---|---|
| 知识库 / RAG | 上传文档、切块、向量检索；我们目前只有记忆的关键词检索 | 中（引入 embeddings 要谨慎，上次因为"多配一个模型"被否过） |
| Artifacts / 代码画布 | HTML/React 预览；我们只有 Markdown 渲染 | 中 |
| 会话文件夹 / 标签 | 会话多了以后需要组织 | 中 |
| 图片生成 | DALL·E 之类的图像模型入口 | 低 |
| iOS 官方包 / 自动更新 | 现在 iOS 只有 PWA；桌面没有自动更新与签名 | 发布工程，非功能 |

### 我们有、它们没有的

遥控电脑（agent 出站 + 文件/终端/命令）、跨机器 CLI 会话浏览、多 hub 同时在线、记忆梦境、端口转发（本地 + SOCKS5）、审计与审批模式。
