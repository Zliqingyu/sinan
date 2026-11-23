# 服务器版：把 hub 跑在 VPS 上

桌面版（Electron）只是"hub + 窗口"的打包。**同一个 hub 本来就可以无界面跑在服务器上**，手机、桌面、浏览器都连它。区别只有一个：服务器上没有窗口，界面通过网络访问。

```
手机 / 桌面 / 浏览器  ──HTTPS/WSS──▶  服务器上的 hub (node server.ts)
                                            │
                                            └── 出站 WSS ── 各台电脑上的 agent
```

## 预打包服务器版（推荐）

无桌面环境不需要 Electron。发行包只含 `server.cjs`、`dist/`、启动脚本和服务安装脚本，Linux / macOS / Windows 通用（需要 Node.js 22+）。

从 GitHub Actions 的 `build-apps` 产物下载 `sinan-server`，或本地构建：

```bash
npm run build
node scripts/build-server.mjs
# 产物在 release/：linux/macos .tar.gz、windows .zip、SHA256SUMS
```

解压后：

```bash
./start.sh                 # Linux / macOS
start.cmd                  # Windows
```

装成开机服务：

```bash
./install-service.sh               # Linux systemd 用户服务
./install-service-macos.sh         # macOS LaunchAgent
powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1
```

完整说明见包内 `README.md`。下面的源码安装方式仍然适合开发和改代码。

## 要求

- Linux（Debian/Ubuntu 都行），Node.js **22+**
- 内存 512 MB 起步，1 GB 更稳；磁盘就是 SQLite 的体积
- 一个能被客户端访问到的端口（默认 3000），或者用 Tailscale / 反向代理

## 从源码安装

```bash
git clone <repo> sinan && cd sinan
npx bun install --frozen-lockfile
npm run build

bash scripts/install-hub.sh          # 装成 systemd 用户服务并启动
```

脚本做的事：写 `~/.config/systemd/user/sinan-hub.service`、`enable --now`、开 linger（退出 SSH 也不停）。不需要 root。

手动等价（想自己管 unit 的话）：

```ini
[Unit]
Description=Sinan hub
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/sinan
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=SINAN_DATA_DIR=/var/lib/sinan
ExecStart=/usr/bin/node /opt/sinan/server.ts
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
```

## 环境变量

| 变量 | 作用 |
|---|---|
| `PORT` | 监听端口，默认 3000 |
| `SINAN_DATA_DIR` | SQLite 和记忆目录，默认 `./data` |
| `SINAN_ADMIN_PASSCODE` | 固定控制台密码（设了就不走首启设置流程） |
| `SINAN_ALLOW_PRIVATE_PROVIDERS=1` | 允许把模型 API 指向内网/本机（Ollama、LM Studio） |
| `APP_URL` | 反向代理/自定义域名访问时填写固定公网地址，例如 `https://hub.example.com`；也用于配对地址生成 |
| `SINAN_ALLOWED_HOSTS` | 额外允许的 Host，逗号分隔；默认只允许 IP、localhost、`*.ts.net`、`*.local` |
| `SINAN_ALLOW_ANY_HOST=1` | 关闭 Host 白名单（仅在明确知道风险时使用） |
| `SINAN_API_TOKEN` | 给 MCP/脚本用的长期 Bearer token |
| `SINAN_TRUST_PROXY` | 反代不在 loopback 时设置为代理层数或 `true` |
| `SINAN_DISABLE_AUTO_IMPORT=1` | 启动时不自动扫描/试登录 `~/.ssh/config` 与 Tailscale 设备 |

## 访问

- **Tailscale（推荐）**：服务器和手机都装 Tailscale，直接访问 `http://<机器名>:3000`，不开公网端口。
- **反向代理 + TLS**：Caddy 一行：

  ```caddy
  hub.example.com {
      reverse_proxy 127.0.0.1:3000
  }
  ```

  WebSocket 会自动透传。Nginx 需要显式转发 `Upgrade`/`Connection` 头。

  用自定义域名时设置 `APP_URL=https://hub.example.com`（或把这个域名加进 `SINAN_ALLOWED_HOSTS`）。不设置时，浏览器同源请求会被 Host 防护拒绝，这是为了防止 DNS rebinding；手机 App 的 `capacitor://` 源不受影响。
- **公网直连**：只在防火墙里放行该端口，并务必设置 `SINAN_ADMIN_PASSCODE`。
- **忘记密码**：在本机 shell 运行 `npm run reset-passcode -- --yes`（或 `node scripts/reset-passcode.mjs --yes`），下次打开重新设置。环境变量 `SINAN_ADMIN_PASSCODE` 优先级更高，需先移除。

## 把电脑接进来

服务器上的 hub 打开后：设备 → 生成配对码 → 在目标电脑上执行：

```bash
curl -fsSL "https://hub.example.com/api/agent/install.sh?code=SN-XXXX-XXXX" | bash
```

agent 是**出站**连接，目标电脑不需要开放任何入站端口。

## 升级 / 运维

```bash
git pull
npx bun install --frozen-lockfile
npm run build
systemctl --user restart sinan-hub
journalctl --user -u sinan-hub -f      # 看日志
```

数据全在 `SINAN_DATA_DIR/sinan.db`，备份复制这一个文件即可。

## 和"服务端直接控制"的区别

hub 不直接执行命令；执行发生在**装了 agent 的那台电脑**上。服务器版只是把"控制台"放到公网可达的位置，权限模型和桌面版完全一样（操作模式、配对码、审计）。
