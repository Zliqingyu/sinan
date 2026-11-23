# 司南服务器版

无界面的 hub。装在一台常开的电脑或 VPS 上，手机、桌面浏览器和其他电脑通过局域网 / Tailscale / 反向代理访问它。

```
手机 / 桌面 / 浏览器  ──HTTP(S)──▶  本包的 hub
                                      └── 出站连接 ── 各台电脑上的 Agent
```

本包**不含 Node.js 运行时**。先安装 Node.js 22 或更新版本：<https://nodejs.org/>

## 目录内容

| 文件 | 作用 |
|---|---|
| `server.cjs` | 打好的 hub，单文件 |
| `dist/` | Web 界面 |
| `start.sh` / `start.command` / `start.cmd` | Linux、macOS、Windows 启动脚本 |
| `install-service.sh` | Linux systemd 用户服务 |
| `install-service-macos.sh` | macOS LaunchAgent |
| `install-service-windows.ps1` | Windows 登录启动计划任务 |
| `.env.example` | 配置模板 |
| `reset-passcode.mjs` | 忘记控制台密码时重置 |

## 直接启动

Linux / macOS：

```bash
./start.sh
```

macOS 也可以双击 `start.command`。

Windows：

```bat
start.cmd
```

然后打开 `http://<这台机器的 IP>:3000`。首次打开会要求设置控制台密码。

## 配置

复制 `.env.example` 为 `.env`，按需修改。最常用的几项：

| 变量 | 作用 |
|---|---|
| `PORT` | 监听端口，默认 3000 |
| `SINAN_DATA_DIR` | SQLite 和密钥目录，默认包内 `data/` |
| `SINAN_ADMIN_PASSCODE` | 固定控制台密码 |
| `SINAN_ALLOWED_HOSTS` | 额外允许的 Host，逗号分隔 |
| `SINAN_ALLOW_ANY_HOST=1` | 关闭 Host 白名单（明确知道风险时再用） |
| `SINAN_TRUST_PROXY` | 反向代理不在 loopback 时设置 |
| `SINAN_DISABLE_AUTO_IMPORT=1` | 不扫描 `~/.ssh/config` 和 Tailscale 设备 |

完整列表见仓库 `docs/SERVER.md`。

## 忘记控制台密码

先停服务，然后：

```bash
node reset-passcode.mjs --data-dir "$HOME/sinan-data" --yes
```

数据目录按实际 `SINAN_DATA_DIR` 替换；如果设置了 `SINAN_ADMIN_PASSCODE`，先移除该环境变量。

## 装成开机服务

服务脚本默认把数据放在 `~/sinan-data`，避免升级覆盖程序目录；可用 `SINAN_DATA_DIR` 或 `.env` 覆盖。

Linux（systemd 用户服务，不需要 root）：

```bash
./install-service.sh
# 卸载
./install-service.sh --uninstall
```

macOS（LaunchAgent，登录后自动启动）：

```bash
./install-service-macos.sh
# 卸载
./install-service-macos.sh --uninstall
```

Windows（计划任务，登录后自动启动）：

```powershell
powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1
# 卸载
powershell -ExecutionPolicy Bypass -File .\install-service-windows.ps1 -Uninstall
```

Windows 计划任务不会捕获 stdout；需要日志时请用 NSSM 等工具注册成真正的 Windows 服务。

## 升级

1. 停止服务
2. 保留 `data/` 和 `.env`
3. 用新包的 `server.cjs`、`dist/` 覆盖旧文件
4. 重新启动

数据库结构迁移在启动时自动执行。

## 安全

- 暴露到公网前必须设置 `SINAN_ADMIN_PASSCODE`
- 优先用 Tailscale 或只监听内网，不要直接把 3000 端口开到公网
- 反向代理时设置 `APP_URL` 或把域名加入 `SINAN_ALLOWED_HOSTS`
- 数据目录包含数据库和密钥，备份时一并按敏感文件处理

## 备份

停服务后复制 `SINAN_DATA_DIR/sinan.db` 即可；`.vault-key`、`.signing-key` 也要一起备份，否则已保存的凭证无法解密。
