# Sinan 0.7.0 全平台发布目标

日期：2026-11-24
分支：`feat/chat-resume-and-split`

## 目标

在 2026-11-24 白天前，产出可发布的全平台构建：

- Android APK
- Windows / macOS / Linux 桌面安装包
- Windows / macOS / Linux 无界面服务器包
- 统一的 SHA256SUMS 和发布说明
- 手机、桌面、服务器三条链路的联调记录

## 验收线

1. 全部自动化测试通过，`tsc --noEmit` 通过
2. CI 六个 job 全绿：Android、Android smoke、Windows、macOS、Linux、Server
3. 至少一轮真实跨主机联调（SG ↔ HK）：配对、命令、文件、Facts、Knowledge、Events
4. 新 APK 的 JS bundle 与当前 `dist` 一致
5. 服务器包解压即用，E2E 通过
6. ponytail 审查至少三轮，最后一轮无未处理问题
7. 产物带校验和，路径和版本号明确

## 工作清单

- [x] 版本号统一为 0.7.0-beta.3
- [x] 无界面服务器包（Linux/macOS/Windows）
- [x] 桌面三平台安装包
- [x] Android APK + 模拟器启动 smoke
- [x] 密码重置脚本进包
- [x] CI 汇总 job：全部产物 + 统一 SHA256SUMS + 发布清单
- [x] Linux 桌面壳在 CI 中实际启动 smoke
- [ ] Android 模拟器连接测试 hub 并打开机器页
- [x] SG ↔ HK 跨主机联调
- [x] 手机 / 桌面 / 服务器功能差异清单
- [x] ponytail 第一轮
- [x] ponytail 第二轮
- [ ] ponytail 第三轮
- [x] 发布说明 `docs/RELEASE-NOTES-0.7.0.md`
- [ ] 记忆更新

## 已知限制

- 没有真实手机，Android 只能用模拟器
- 没有真实 Windows / macOS 机器，只能靠 CI 构建和脚本静态校验
- 自定义域名 / 公网 TLS 不在 0.7.0 范围；目标是 LAN、Tailscale、SSH 隧道
- 不做 RAG、不做中心化 SaaS、不做机器自动合并/拆分
