# 让电脑上的 AI 操作司南

目标：Claude Code / Codex 这类 agent 直接"帮我把某台电脑连上""在那台机器上跑个命令""开个端口转发"，不用人手点界面。

## 先给 hub 一个令牌

hub 启动时设置：

```bash
SINAN_API_TOKEN=<一串随机字符串>
```

之后任何请求带 `Authorization: Bearer <这串>` 就是管理员权限。也可以在客户端临时用 `SINAN_PASSCODE` 走登录换 token。

> 令牌等价于 hub 管理员，别提交到仓库；只在 Tailscale/内网里用，公网必须配 TLS。

## 方式一：MCP（推荐，Claude Code / Codex 直接会说人话）

```bash
claude mcp add sinan \
  --env SINAN_HUB=http://127.0.0.1:3000 \
  --env SINAN_TOKEN=<令牌> \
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

## 方式二：命令行

```bash
export SINAN_HUB=http://127.0.0.1:3000
export SINAN_TOKEN=<令牌>

node scripts/sinan.mjs devices
node scripts/sinan.mjs run "办公机" -- df -h
node scripts/sinan.mjs pf start "办公机" 5432 db.internal 5432
node scripts/sinan.mjs pf list
node scripts/sinan.mjs doctor
```

退出码：命令本身失败会透传；找不到设备/连不上会返回 1。

## 方式三：HTTP

```bash
# 列设备
curl -s -H "Authorization: Bearer $T" $HUB/api/bootstrap | jq '.devices[] | {name,status,agentConnected}'

# 在设备上执行
curl -s -X POST -H "Authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"command":"uptime"}' $HUB/api/devices/<id>/run

# 端口转发
curl -s -X POST -H "Authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"deviceId":"<id>","rule":{"kind":"Local","bindHost":"127.0.0.1","bindPort":"5432","destHost":"db.internal","destPort":"5432"}}' \
  $HUB/api/pf/start
```

## 边界

- 令牌走的是**管理员通道**，不受聊天里的"操作模式"限制（那是给聊天模型用的）。拿到令牌就等于拿到 hub。
- `sinan_run` 优先用已连上的 agent；agent 不在线时退回 SSH（需要设备里配了密钥或密码）。
- 端口转发的目标地址是从**那台电脑**看出去的地址，不是运行 AI 的这台。
