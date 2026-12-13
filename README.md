# 司南 Sinan

简体中文 | [English](README.en.md)

<p align="center">
  <img src="public/icons/icon-512.png" width="128" alt="司南图标" />
</p>

**手机上的遥控台，电脑上的执行端。**

聊天窗口在你手上，命令、文件、智能体都留在你自己的电脑上。密钥和会话数据本地保存，模型用你自己的 key（BYOK）。

> **公开测试版。** 核心 hub、Web UI、Linux 服务端、SSH 直连和本机 CLI Agent 已做基础验证；Windows/macOS 安装包、Android APK、真实设备配对、Tailscale、端口转发、MCP/Skills 和长期运行仍需更多测试。欢迎测试，但请先阅读安全边界。

## 不是什么

- 不是云端 SaaS：没有中心服务器保存你的会话
- 不是远程桌面：传的是命令、文件和 Agent 事件，不是整块屏幕
- 不是只有聊天：它能在你授权的电脑上执行命令、读写文件、运行 Claude Code / pi 等 CLI Agent

## 架构

```text
手机 / 浏览器 / 桌面端
        │  HTTP / WebSocket
        ▼
   Sinan Hub（本机 SQLite、鉴权、设备与 Agent 会话）
        │
        ├── SSH 直连 ───────────────► 目标电脑
        ├── stdio agent（临时接入）──► 目标电脑的 CLI 会话
        └── 常驻 agent（主动外连）──► 目标电脑
```

一台 hub 可以管理多台电脑。设备是连接，机器是身份；弱标识不会自动合并。

## 当前状态

| 功能 | 状态 |
|---|---|
| Linux hub / Web UI | ✅ 已验证 |
| SSH 直连 / `~/.ssh/config` 自动导入 | ✅ 已验证 |
| 本机 Claude Code / pi 调用 | ✅ 已验证 |
| Linux server 构建 | ✅ 已验证 |
| 自动化测试 | ✅ 235 passed |
| Windows / macOS 安装包 | ⚠️ 构建存在，未做完整真机验收 |
| Android APK / 手机配对 | ⚠️ 未做完整真机验收 |
| 常驻 agent / 远程文件 / 终端 | ⚠️ 部分验证 |
| Tailscale / 端口转发 / MCP / Skills | ⚠️ 待更多测试 |
| 长时间运行 / 断线恢复 / 多设备并发 | ⚠️ 待测试 |

**参考路径是 Linux server + 浏览器。** 其他平台欢迎测试，但不要把它当成已经稳定的成品。

## 安装

从 [GitHub Releases](https://github.com/Zliqingyu/sinan-pub/releases) 下载对应包。

| 平台 | 入口 |
|---|---|
| 服务器版（无界面） | Release 里的 `.deb` / `.pkg` / Windows `.exe` 安装包，或压缩包 |
| Windows / macOS / Linux 桌面版 | Release 里的 `.exe` / `.dmg` / `.AppImage` |
| Android | Release 里的 APK |
| iOS | Safari 打开 hub 地址 → 添加到主屏幕（PWA） |
| 任何浏览器 | 直接打开 hub 地址 |

Windows/macOS 安装包目前未做平台代码签名，系统可能提示未知开发者；Android APK 已用 release key 签名。下载后请先核对 `SHA256SUMS`。

服务端需要 **Node.js 22+**。安装包不内置 Node 运行时。

在本机打开 hub（桌面版或服务器本机）默认免密进入，不需要 API token；手机/其他电脑经 Tailscale 访问也会自动进入。走局域网或公网时，在 hub 的设备页顶部或「设置 → 手机连接地址」查看本机识别码和验证码，在设备连接页输入这两个码即可；验证码可随时刷新。

## 签名与校验

- Android APK 使用 Sinan release key 签名（RSA 4096 / SHA-256），不是 debug 签名。
- 每个 Release 都带 `SHA256SUMS` 和分离签名 `SHA256SUMS.asc`，覆盖全部发布文件。
- Windows `.exe` 与 macOS `.pkg` / `.dmg` 尚未做平台代码签名，目前由上面的校验和覆盖。

GPG 指纹：

```text
09E6 D65A 1D1E AAA7 8889  225E 4E25 FF4E FDC5 B03D
```

公钥：[docs/signing-key.asc](docs/signing-key.asc)

```bash
gpg --import docs/signing-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
sha256sum -c SHA256SUMS
```

## 三种接法

1. **SSH 直连**：A 能 SSH 到 B，B 直接出现在设备列表；终端、文件、命令都走 SSH。
2. **点「接入」**：把 B 的 CLI 会话通过 stdio agent 接到 Chat；B 不开端口、不装服务。
3. **常驻 agent**：B 主动外连 A，适合没有入站条件的机器；首次控制时输入 B 上设置的口令，记住后复用。

三者共用同一套 `machine_id` 授权。设备是连接，机器是身份，弱标识不会自动合并。详见 [docs/REMOTE.md](docs/REMOTE.md)。

## 能做什么

- **手机聊天 + 遥控**：需要动电脑时切「允许执行」，命令和 Agent 直接在那台机器上跑。
- **多台电脑**：`device_id` 填 `*` 就是所有在线电脑同时执行。
- **机器档案**：Machine 页看身份、连接、Facts、机器知识、Events；知识是 Markdown + FTS5，不做 RAG。
- **文件与终端**：列目录、读写、上传下载、改权限；终端多标签，带手机快捷键条。
- **长期记忆 / 梦境**：今日记忆、长期房间、dream 蒸馏在同一页。
- **MCP / Skills**：图形化管理 stdio 与 HTTP/SSE MCP，扫描 Claude Code / Codex / Gemini CLI 等配置；Skills 可从仓库 / Markdown / JSON 导入。
- **端口转发 / 跳板机**：本地、远端、SOCKS5，经已配对电脑出去。
- **BYOK**：填 Base URL + API Key 即可；内网端点（Ollama 等）加 `SINAN_ALLOW_PRIVATE_PROVIDERS=1`。
- **断线续传**：网络闪断后用 `runId` 自动续上输出。

## 安全边界

Sinan 能在目标机器上执行命令和读写文件。**不要把它当成可以随意暴露到公网的服务。**

- 公网部署必须设置 `SINAN_API_TOKEN`，并使用 HTTPS / 反向代理
- 未设置 API token 时，本机回环 / Tailscale 默认免密进入；它不会信任局域网或公网来源，不要把 hub 直接暴露到公网
- 不要关闭 Host 白名单后把 3000 端口直接暴露
- 数据目录包含数据库、密钥、vault key / signing key，备份时按敏感文件处理
- 远程执行、工作目录外写入由 Agent 权限控制；用最小权限账户运行目标端
- 收到漏洞或安全问题，请私下联系维护者，不要在公开 Issue 里贴密钥、token 或内网地址

更多说明见 [docs/SERVER.md](docs/SERVER.md)、[docs/AGENT.md](docs/AGENT.md)、[docs/MACHINES.md](docs/MACHINES.md)。

## 本地开发

需要 Node.js 22+。

```bash
npm install
npm run dev        # http://localhost:3000
```

构建：

```bash
npm run build                  # 前端
node scripts/build-desktop.mjs # 桌面 hub 单文件
npm run build:server           # 服务器包 / 安装器素材
npx cap sync android && cd android && ./gradlew assembleDebug
```

Android 本地构建需要 `~/.android/debug.keystore`；CI 会自动生成，本地缺失时用 `keytool -genkeypair` 生成即可，不要提交到仓库。

测试：

```bash
npm run lint
npm test
```

## 欢迎测试

这是公开测试版，很多真实设备流程还没有被充分验证。欢迎提交：

- 你的系统 / 安装方式 / 复现步骤
- 相关日志（先删掉 token、密钥、内网地址）
- 哪些功能可用、哪些不可用
- 安全问题和隐私问题请走私密渠道

请优先测试 Linux server + 浏览器这条参考路径；Windows、macOS、Android、Tailscale 和常驻 agent 都欢迎帮忙验收。

## License

[MIT](LICENSE)
