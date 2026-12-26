# 让 Claude Code / Codex 操作司南

目标：Claude Code / Codex 这类 agent 直接"帮我把某台电脑连上""在那台机器上跑个命令""开个端口转发"，不用人手点界面。

## 先拿到 hub 的配对码

在 hub 的「设备」页顶部复制配对码 `SN-XXXX-XXXX`。同一个配对码既用于把电脑接入 hub，也用于客户端登录换取会话令牌；不需要其他口令或 token。

```bash
# 客户端会用配对码调 /api/auth/login 换 12 小时会话令牌
SINAN_PAIRING_CODE=SN-XXXX-XXXX
```

> 配对码等价于 hub 管理员，别提交到仓库；只在 Tailscale/内网里用，公网必须配 TLS，泄露后在设备页重置配对码。

## 方式一：MCP（推荐，Claude Code / Codex 直接会说人话）

```bash
claude mcp add sinan \
  --env SINAN_HUB=http://127.0.0.1:3000 \
  --env SINAN_PAIRING_CODE=SN-XXXX-XXXX \
  -- node /path/to/sinan/scripts/sinan-mcp.mjs
```

暴露的工具：

| 工具 | 作用 |
|---|---|
| `sinan_devices` | 列出已配对的电脑和在线状态 |
| `sinan_run` | 在指定电脑上执行命令，返回 stdout/退出码 |
| `sinan_pf_list` | 当前端口转发 |
| `sinan_pf_start` | 经某台电脑建本地转发 |
| `sinan_health` | hub 自检 |

之后直接说："用 sinan 看看哪台电脑在线""在办公机上跑 df -h""经办公机把 5432 转到 db.internal:5432"。

Codex 在 `~/.codex/config.toml` 里加同样的 stdio server 即可。

## 边界

- 配对码走的是**管理员通道**，不受聊天里的"操作模式"限制（那是给聊天模型用的）。拿到配对码就等于拿到 hub。
- `sinan_run` 优先用已连上的 agent；agent 不在线时退回 SSH（需要设备里配了密钥或密码）。
- 端口转发的目标地址是从**那台电脑**看出去的地址，不是运行 AI 的这台。
