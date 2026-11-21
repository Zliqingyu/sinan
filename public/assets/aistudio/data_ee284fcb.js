/* 司南 Sinan · UI Demo — mock 数据层
   全部为静态假数据；函数签名对齐未来 REST 端点，M1 接入后端时逐个替换。
   TODO(M1): GET /api/devices            → SN.devices
   TODO(M1): GET /api/sessions           → SN.sessions
   TODO(M1): GET /api/audit              → SN.audit
   TODO(M1): POST /api/pair              → SN.pairing
   TODO(M1): GET /api/doctor             → SN.doctorSteps */

window.SN = (function () {
  "use strict";

  var AGENTS = [
    { id: "claude", name: "Claude Code", color: "accent", short: "CC" },
    { id: "pi",     name: "pi",          color: "ok",     short: "pi" },
    { id: "codex",  name: "Codex",       color: "run",    short: "CX" },
    { id: "gemini", name: "Gemini CLI",  color: "warn",   short: "G" },
    { id: "byok",   name: "独立模式",     color: "accent", short: "AI" }
  ];

  var DEVICES = [
    {
      id: "desk-win-01", name: "desk-win-01",
      os: "Windows", arch: "amd64",
      channel: "LAN", latency: 2, status: "online",
      ip: "192.168.1.23", lastActive: "2 分钟前",
      user: "demo", port: "22", keyId: "sinan-ed25519",
      workdirs: ["C:\\Users\\demo", "C:\\projects", "C:\\Tools\\sinan"],
      agentVer: "sinan-agent 0.3.1", uptime: "6 天 14 小时",
      diag: "通道正常 · 证书有效 86 天",
      heartbeat: [2,2,2,2,2,2,1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2],
      agents: [
        { name: "Claude Code", ver: "v2.1.4", path: "C:\\Tools\\claude\\bin\\claude.exe", state: "ok" },
        { name: "Codex",       ver: "v0.9.2", path: "C:\\Tools\\codex\\bin\\codex.exe",   state: "ok" },
        { name: "pi",          ver: "v1.3.0", path: "C:\\Tools\\pi\\bin\\pi.exe",         state: "update" }
      ],
      sec: { extExec: false, roOutside: true, revoked: false },
      files: {
        name: "根目录", dirs: [
          { name: "projects", dirs: [
            { name: "sinan", dirs: [], files: [
              { name: "SINAN.md", size: "38 KB", mtime: "昨天 22:41" },
              { name: "Makefile", size: "2 KB",  mtime: "11-17 09:12" }
            ] }
          ], files: [] },
          { name: "downloads", dirs: [], files: [
            { name: "sinan-agent-0.3.1.zip", size: "14.2 MB", mtime: "11-15 20:03" }
          ] },
          { name: "logs", dirs: [], files: [
            { name: "agent.log", size: "1.1 MB", mtime: "今天 14:20" }
          ] }
        ],
        files: [
          { name: "README.md", size: "4 KB",  mtime: "11-10 08:30" },
          { name: "notes.txt", size: "12 KB", mtime: "昨天 18:05" }
        ]
      }
    },
    {
      id: "workstation-02", name: "workstation-02",
      os: "Windows", arch: "amd64",
      channel: "Tailscale", latency: 38, status: "online",
      ip: "100.64.0.10", lastActive: "刚刚",
      user: "ws", port: "22", keyId: "sinan-ed25519",
      workdirs: ["C:\\work", "C:\\deploy", "C:\\Users\\ws"],
      agentVer: "sinan-agent 0.3.1", uptime: "12 天 2 小时",
      diag: "通道正常 · 证书有效 86 天",
      heartbeat: [2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1,2,2,2,2,2,2,2],
      agents: [
        { name: "Gemini CLI", ver: "v0.7.9",  path: "C:\\Tools\\gemini\\bin\\gemini.exe", state: "ok" },
        { name: "pi",         ver: "v1.3.0",  path: "C:\\Tools\\pi\\bin\\pi.exe",         state: "ok" }
      ],
      sec: { extExec: true, roOutside: true, revoked: false },
      files: {
        name: "根目录", dirs: [
          { name: "deploy", dirs: [], files: [
            { name: "checklist.md", size: "6 KB",   mtime: "今天 09:15" },
            { name: "pre-deploy.ps1", size: "3 KB", mtime: "今天 09:10" }
          ] },
          { name: "scratch", dirs: [], files: [] }
        ],
        files: [
          { name: "todo.md", size: "2 KB", mtime: "昨天 16:44" }
        ]
      }
    },
    {
      id: "node-linux-01", name: "node-linux-01",
      os: "Linux", arch: "amd64",
      channel: "公网", latency: 85, status: "online",
      ip: "203.0.113.7", lastActive: "1 分钟前",
      user: "nathaniel", port: "22", keyId: "sinan-ed25519",
      workdirs: ["/opt/sinan", "/srv/ci", "/home/nathaniel"],
      agentVer: "sinan-agent 0.3.1", uptime: "29 天 7 小时",
      diag: "通道正常 · 证书有效 86 天",
      heartbeat: [2,2,1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2],
      agents: [
        { name: "Claude Code", ver: "v2.1.4", path: "/opt/sinan/agents/claude", state: "ok" },
        { name: "Codex",       ver: "v0.9.1", path: "/opt/sinan/agents/codex",  state: "update" }
      ],
      sec: { extExec: false, roOutside: true, revoked: false },
      files: {
        name: "根目录", dirs: [
          { name: "srv", dirs: [
            { name: "ci", dirs: [], files: [
              { name: "runner.log", size: "4.3 MB", mtime: "今天 13:58" }
            ] }
          ], files: [] },
          { name: "uploads", dirs: [], files: [] }
        ],
        files: [
          { name: ".sinan.yaml", size: "1 KB", mtime: "11-12 11:02" }
        ]
      }
    },
    {
      id: "node-linux-02", name: "node-linux-02",
      os: "Linux", arch: "arm64",
      channel: "离线", latency: null, status: "offline",
      ip: "100.64.0.21", lastActive: "昨天 23:41",
      user: "nathaniel", port: "22", keyId: "sinan-ed25519",
      workdirs: ["/opt/docs", "/home/nathaniel"],
      agentVer: "sinan-agent 0.3.0", uptime: "—",
      diag: "离线 · 中继不可达（上次会话已挂起）",
      heartbeat: [2,2,2,2,2,2,2,2,2,2,2,2,2,1,0,0,0,0,0,0,0,0,0,0],
      agents: [
        { name: "Gemini CLI", ver: "v0.7.8", path: "/opt/sinan/agents/gemini", state: "unknown" }
      ],
      sec: { extExec: false, roOutside: true, revoked: false },
      files: null
    },
    {
      id: "home-nas-01", name: "home-nas-01",
      os: "Linux", arch: "amd64",
      channel: "Relay", latency: 210, status: "online",
      ip: "10.8.0.34", lastActive: "6 分钟前",
      user: "admin", port: "22", keyId: "nas-rsa",
      workdirs: ["/backup", "/photos", "/usr/local/scripts"],
      agentVer: "sinan-agent 0.3.1", uptime: "48 天 11 小时",
      diag: "中继转发中 · 延迟偏高 · 证书有效 86 天",
      heartbeat: [2,2,2,2,1,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2],
      agents: [
        { name: "pi", ver: "v1.3.0", path: "/usr/local/bin/pi", state: "ok" }
      ],
      sec: { extExec: false, roOutside: true, revoked: false },
      files: {
        name: "根目录", dirs: [
          { name: "photos", dirs: [
            { name: "2026-10", dirs: [], files: [
              { name: "IMG_4471.jpg", size: "3.2 MB", mtime: "10-20 15:31" },
              { name: "IMG_4489.jpg", size: "2.8 MB", mtime: "10-21 10:02" }
            ] }
          ], files: [] },
          { name: "backup", dirs: [], files: [
            { name: "wallet-restore.txt", size: "1 KB", mtime: "11-01 08:00" }
          ] }
        ],
        files: []
      }
    }
  ];

  var SESSIONS = [
    {
      id: "s-01", name: "修复 CI 测试超时", device: "node-linux-01", agent: "claude",
      status: "running", unread: 2, updated: "刚刚",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "CI 里 go test ./... 连续三次超时，帮我查一下原因并修复" },
        { t: "agent", tag: "Claude Code", text: "好的，我先看最近一次 CI 运行的完整日志，定位卡在哪个包。" },
        { t: "tool",  name: "Bash", cmd: "cd /srv/ci && tail -n 200 runner.log | grep -E '(FAIL|timeout|panic)'", state: "done", ms: "0.4s",
          out: "[13:58:02] ok  \tsinan/internal/hub   0.9s\n[13:58:11] FAIL\tsinan/internal/pair  timeout after 120s\n[13:58:11] FAIL\tsinan/internal/pair  TestPairingHandshake_Replay\n2 runs, 2 failures" },
        { t: "agent", tag: "Claude Code", text: "超时集中在 internal/pair 的握手测试：证书加载在测试环境里走了真实网络。我在测试里注入一个本地 CA stub，再跑一遍确认。" },
        { t: "tool",  name: "Edit", cmd: "internal/pair/handshake_test.go · 注入 testCA() 替换真实证书加载", state: "done", ms: "1.1s",
          out: "+ func testCA(t *testing.T) *x509.CertPool {\n+ \tt.Helper()\n+ \treturn loadPool(testdata_CA_PEM)\n+ }" },
        { t: "tool",  name: "Bash", cmd: "go test ./internal/pair/ -count=1 -timeout 60s", state: "running", ms: "",
          out: "" }
      ]
    },
    {
      id: "s-02", name: "整理下载目录", device: "home-nas-01", agent: "pi",
      status: "idle", unread: 0, updated: "8 分钟前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "把 /downloads 里超过 30 天的安装包归档到 /backup/archive，按月份建目录" },
        { t: "agent", tag: "pi", text: "共找到 17 个超过 30 天的文件，已按 2026-09、2026-10 两个月归档完成，重复的 3 个安装包做了去重校验（哈希一致才删）。" },
        { t: "tool",  name: "Bash", cmd: "find /downloads -type f -mtime +30 -name '*.zip' | xargs -I{} mv {} /backup/archive/2026-10/", state: "done", ms: "2.3s",
          out: "moved 14 files -> /backup/archive/2026-10/\nmoved 3 files  -> /backup/archive/2026-09/" },
        { t: "agent", tag: "pi", text: "任务完成，归档清单在 /backup/archive/manifest.csv。需要我再生成一封摘要发到你的会话里吗？" }
      ]
    },
    {
      id: "s-03", name: "周报数据汇总", device: "desk-win-01", agent: "codex",
      status: "idle", unread: 1, updated: "26 分钟前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "汇总本周四台设备的可用率，输出成表格，数据以 agent 心跳为准" },
        { t: "agent", tag: "Codex", text: "已拉取 11-13 ~ 11-19 的心跳记录，可用率如下：\n\n设备            可用率    中断次数\ndesk-win-01     99.98%    1\nworkstation-02  99.95%    2\nnode-linux-01   99.87%    6\nnode-linux-02   91.20%    14（昨夜离线）\n\nnode-linux-02 的中断集中在昨天 14:00 之后，看起来是中继链路的问题，不是设备本身。" },
        { t: "user",  text: "把 node-linux-02 那行加个备注，然后导出 markdown 到桌面" }
      ]
    },
    {
      id: "s-04", name: "部署前安全检查", device: "workstation-02", agent: "gemini",
      status: "waiting", unread: 1, updated: "34 分钟前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "按 checklist.md 做部署前安全检查，发现高风险项先停下来问我" },
        { t: "agent", tag: "Gemini CLI", text: "已核对前 6 项：证书有效期、防火墙规则、审计开关均正常。第 7 项需要重启 agent 服务使吊销列表生效，这会短暂断开所有会话（约 5 秒）。" },
        { t: "tool",  name: "Bash", cmd: "systemctl restart sinan-agent && sleep 3 && systemctl is-active sinan-agent", state: "wait", ms: "",
          out: "等待确认：该命令将重启生产 agent 服务" }
      ]
    },
    {
      id: "s-05", name: "重构存储层", device: "node-linux-01", agent: "claude",
      status: "stopped", unread: 0, updated: "1 小时前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "把 hub 的内存存储换成 SQLite，注意保持接口不变" },
        { t: "agent", tag: "Claude Code", text: "我先梳理现有 Store 接口的五个实现点，再动手替换。" },
        { t: "tool",  name: "Bash", cmd: "grep -rn 'type Store interface' internal/ --include='*.go'", state: "done", ms: "0.3s",
          out: "internal/store/store.go:14:type Store interface {" },
        { t: "agent", tag: "Claude Code", text: "改动面比预期大：heartbeat、pairing、audit 三处都直接依赖内存 map，需要先补适配层。今天先到这里？" },
        { t: "sys",   text: "会话已手动停止 · 进度已保留" }
      ]
    },
    {
      id: "s-06", name: "日志噪音排查", device: "workstation-02", agent: "pi",
      status: "error", unread: 0, updated: "2 小时前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "agent.log 里每 10 秒刷一条 TLS handshake retry，帮我看看" },
        { t: "agent", tag: "pi", text: "先确认证书加载路径和系统时间。" },
        { t: "tool",  name: "Bash", cmd: "grep 'TLS handshake retry' logs/agent.log | tail -n 5 && w32tm /query /status", state: "fail", ms: "0.8s",
          out: "grep: logs/agent.log: No such file or directory\nw32tm: The system cannot find the file specified.\nexit code: 2" },
        { t: "agent", tag: "pi", text: "执行失败：日志目录不在预期路径（这台机器 agent 装在 D 盘）。需要权限确认后我用正确的路径重试，当前会话已标记为错误态。" }
      ]
    },
    {
      id: "s-07", name: "依赖升级演练", device: "desk-win-01", agent: "claude",
      status: "idle", unread: 0, updated: "3 小时前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "在干净分支上把 Go 1.24 → 1.25 跑一遍全量测试，不动 main" },
        { t: "agent", tag: "Claude Code", text: "已完成：新分支 upgrade/go-1.25，全量测试 3 分 41 秒通过，无回归。有一处 go vet 新告警（fmt 并发误用），已给出修复建议但未改代码。" },
        { t: "tool",  name: "Bash", cmd: "git checkout -b upgrade/go-1.25 && go test ./... -count=1", state: "done", ms: "221.4s",
          out: "ok  \tsinan/internal/hub   2.1s\nok  \tsinan/internal/pair  1.4s\nok  \tsinan/internal/store 3.8s\nok  \tsinan/cmd/sinan       1.2s\nALL PASS (41 tests)" }
      ]
    },
    {
      id: "s-08", name: "家庭照片去重", device: "home-nas-01", agent: "pi",
      status: "running", unread: 0, updated: "5 分钟前",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "扫描 /photos 里的重复照片，只保留最高分辨率那份，先给报告再动手删" },
        { t: "agent", tag: "pi", text: "正在扫描 2026-10 目录（已跑 42%），预计还要 6 分钟。已完成的部分：发现 11 组重复，多为连拍。" },
        { t: "tool",  name: "Bash", cmd: "find /photos/2026-10 -type f -name '*.jpg' -exec md5sum {} + | sort | uniq -w32 -D", state: "running", ms: "",
          out: "" }
      ]
    },
    {
      id: "s-09", name: "文档站迁移", device: "node-linux-02", agent: "gemini",
      status: "stopped", unread: 0, updated: "昨天",
      messages: [
        { t: "sys",   text: "会话已创建 · 由你发起" },
        { t: "user",  text: "把 docs 站点从旧虚拟机迁到 node-linux-02，先做磁盘和内存评估" },
        { t: "agent", tag: "Gemini CLI", text: "评估完成：磁盘剩余 38 GB（够用），内存峰值预估 1.2 GB（arm64 上偏紧，建议加 1G swap）。迁移步骤已列好，等你确认后执行。" },
        { t: "sys",   text: "设备离线 · 会话已挂起" }
      ]
    }
  ];

  var AUDIT = [
    { t: "今天 14:32", dev: "desk-win-01",     act: "允许扩展执行（会话内）",        res: "warn" },
    { t: "今天 14:20", dev: "home-nas-01",     act: "文件归档 · 移动 17 个文件",     res: "ok" },
    { t: "今天 13:58", dev: "node-linux-01",   act: "CI 日志读取（只读）",           res: "ok" },
    { t: "今天 11:03", dev: "workstation-02",  act: "证书指纹核对通过",              res: "ok" },
    { t: "今天 09:47", dev: "desk-win-01",     act: "新建会话「依赖升级演练」",      res: "ok" },
    { t: "昨天 23:41", dev: "node-linux-02",   act: "心跳丢失 · 标记离线",           res: "err" },
    { t: "昨天 21:15", dev: "workstation-02",  act: "吊销令牌请求被拒绝",            res: "warn" },
    { t: "昨天 18:05", dev: "home-nas-01",     act: "白名单新增 /backup/archive",    res: "ok" },
    { t: "昨天 16:44", dev: "node-linux-01",   act: "管理密码修改",                  res: "ok" },
    { t: "11-17 20:12", dev: "desk-win-01",    act: "扩展执行超出白名单 · 已拦截",   res: "err" },
    { t: "11-17 14:33", dev: "workstation-02", act: "Tailscale 通道建立",            res: "ok" },
    { t: "11-16 09:02", dev: "home-nas-01",    act: "固件检查（只读）",              res: "ok" }
  ];

  var KEYCHAIN = [
    { name: "sinan-ed25519", type: "Ed25519",  fp: "SHA256:9F:2C:AB:74…:1F:6B", added: "2026-08-02" },
    { name: "nas-rsa",       type: "RSA 4096", fp: "SHA256:41:07:DC:95…:0D:F4", added: "2026-03-11" },
    { name: "backup-key",    type: "Ed25519",  fp: "SHA256:C3:52:77:0D…:B6:AA", added: "2026-05-27" }
  ];

  var SNIPPETS = [
    { name: "磁盘巡检",    cmd: "df -h && free -m" },
    { name: "查端口占用",  cmd: "ss -tlnp | grep 7420" },
    { name: "docker 清理", cmd: "docker system prune -af --volumes" },
    { name: "agent 日志",  cmd: "journalctl -u sinan-agent -n 100" }
  ];

  var PF_RULES = [
    { kind: "Local",   name: "本地调试 NAS",     map: "127.0.0.1:8080 → 10.8.0.34:5000",  via: "经 home-nas-01" },
    { kind: "Remote",  name: "暴露内网文件服务", map: "0.0.0.0:8443 → home-nas-01:443",   via: "经 desk-win-01" },
    { kind: "Dynamic", name: "SOCKS5 代理",      map: "127.0.0.1:1080",                    via: "经 node-linux-01" }
  ];

  var KNOWN_HOSTS = [
    { addr: "192.168.1.10",      fp: "SHA256:9F:2C:AB:74…:1F:6B" },
    { addr: "sinan.example.net", fp: "SHA256:41:07:DC:95…:0D:F4" },
    { addr: "100.64.0.1",        fp: "SHA256:C3:52:77:0D…:B6:AA" }
  ];

  var CONN_LOGS = [
    { t: "14:32:07",  line: "relay  heartbeat 210ms · home-nas-01" },
    { t: "14:20:11",  line: "wss    tunnel up · sinan.example.net:443" },
    { t: "14:02:56",  line: "ssh    session open · desk-win-01 (demo@192.168.1.23)" },
    { t: "13:58:02",  line: "ci     runner finished · node-linux-01" },
    { t: "13:41:19",  line: "ts     derp latency 38ms · workstation-02" },
    { t: "11:03:44",  line: "cert   fingerprint verified · 86d left" },
    { t: "09:47:02",  line: "auth   password changed · local" },
    { t: "昨日 23:41", line: "relay  timeout · node-linux-02 marked offline" }
  ];

  var PAIRING = {
    code: "SN-7F3K-9QD2",
    ttl: "10 分钟内有效",
    fingerprint: "SHA256:9F:2C:AB:74:D1:0E:58:33:B6:AA:41:07:DC:95:1F:6B:E0:28:C3:52:77:0D:F4:19",
    newDevice: "laptop-linux-06",
    commands: {
      windows: "irm https://sinan.example.net/install.ps1 | iex\nsinan pair SN-7F3K-9QD2",
      linux:   "curl -fsSL https://sinan.example.net/install.sh | sh\nsinan pair SN-7F3K-9QD2"
    }
  };

  /* 快捷指令 chips 与流式回复脚本（模拟 agent 行为） */
  var QUICK = ["查看状态", "运行测试", "总结改动"];

  var REPLY_SCRIPTS = [
    {
      match: /状态|status|心跳|在线/,
      steps: [
        { agent: "当前状态如下：\n\n· 在线设备 4/5\n· 运行中会话 2\n· 最近审计 1 条警告（扩展执行）\n· 通道：LAN 2ms / Tailscale 38ms / 公网 85ms / Relay 210ms\n\nnode-linux-02 仍离线，中继不可达。" }
      ]
    },
    {
      match: /测试|test/,
      steps: [
        { agent: "好的，先跑受影响包的单元测试，再补一轮全量。" },
        { tool: { name: "Bash", cmd: "go test ./internal/... -count=1", ms: "38.2s", out: "ok  \tsinan/internal/hub    2.1s\nok  \tsinan/internal/pair   1.4s\nok  \tsinan/internal/store  3.8s\nALL PASS (38 tests)" } },
        { agent: "测试全部通过（38 个用例）。要不要我顺手把 CI 那条超时分支也修掉？" }
      ]
    },
    {
      match: /总结|summar|改动|diff/,
      steps: [
        { tool: { name: "Bash", cmd: "git diff --stat HEAD~3", ms: "0.2s", out: " internal/hub/hub.go      | 42 +++++---\n internal/pair/ca.go      | 18 +++--\n internal/pair/ca_test.go | 55 +++++++++++\n 3 files changed, 96 insertions(+), 19 deletions(-)" } },
        { agent: "最近三个提交的改动总结：\n\n1. hub：心跳去抖从 30s 收紧到 10s，离线判定更快；\n2. pair：CA 加载抽出可注入接口，测试不再碰真实网络；\n3. 新增 CA stub 测试覆盖重放攻击分支。" }
      ]
    }
  ];

  var DEFAULT_REPLY = {
    steps: [
      { agent: "收到。这条是本地模拟的回复，M1 接上后端后就是真的了。" }
    ]
  };

  var SETTINGS = {
    providers: ["Anthropic", "OpenAI", "DeepSeek", "自定义"],
    tailscale: { enabled: true, status: "已连接 · 3 节点在线" },
    byok: { enabled: false, provider: "Anthropic", model: "claude-opus-5", key: "" },
    prefs: { font: "m", density: "cozy", memFilters: true }
  };

  function device(id) {
    for (var i = 0; i < DEVICES.length; i++) if (DEVICES[i].id === id) return DEVICES[i];
    return null;
  }
  function session(id) {
    for (var i = 0; i < SESSIONS.length; i++) if (SESSIONS[i].id === id) return SESSIONS[i];
    return null;
  }
  function agent(id) {
    for (var i = 0; i < AGENTS.length; i++) if (AGENTS[i].id === id) return AGENTS[i];
    return null;
  }
  function agentByName(name) {
    for (var i = 0; i < AGENTS.length; i++) if (AGENTS[i].name === name) return AGENTS[i];
    return null;
  }

  return {
    AGENTS: AGENTS,
    DEVICES: DEVICES,
    SESSIONS: SESSIONS,
    AUDIT: AUDIT,
    KEYCHAIN: KEYCHAIN,
    PF_RULES: PF_RULES,
    SNIPPETS: SNIPPETS,
    KNOWN_HOSTS: KNOWN_HOSTS,
    CONN_LOGS: CONN_LOGS,
    PAIRING: PAIRING,
    QUICK: QUICK,
    REPLY_SCRIPTS: REPLY_SCRIPTS,
    DEFAULT_REPLY: DEFAULT_REPLY,
    SETTINGS: SETTINGS,
    device: device,
    session: session,
    agent: agent,
    agentByName: agentByName
  };
})();
