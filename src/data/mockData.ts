import type {
  AgentDef,
  ApiProviderConfig,
  AuditEntry,
  ConnLog,
  Device,
  KeychainItem,
  KnownHost,
  NetworkChannelConfig,
  PairingInfo,
  PortForwardRule,
  PromptPreset,
  SinanSession,
  SnippetItem,
  StandaloneSession,
} from '../types/sinan';
import { DEFAULT_SEEDED_PROVIDERS } from './providerCatalog.ts';

export const INITIAL_AGENTS: AgentDef[] = [
  { id: 'claude', name: 'Claude Code', color: 'accent', short: 'CC' },
  { id: 'pi', name: 'pi', color: 'ok', short: 'pi' },
  { id: 'codex', name: 'Codex', color: 'run', short: 'CX' },
  { id: 'gemini', name: 'Gemini CLI', color: 'warn', short: 'G' },
];

export const INITIAL_DEVICES: Device[] = [
  {
    id: 'desk-win-01',
    machineId: 'm_8a10c4e2',
    name: 'desk-win-01',
    os: 'Windows',
    arch: 'amd64',
    channel: 'LAN',
    latency: 2,
    status: 'online',
    ip: '192.168.1.23',
    lastActive: '2 分钟前',
    user: 'demo',
    port: '22',
    keyId: 'sinan-ed25519',
    workdirs: ['C:\\Users\\demo', 'C:\\projects', 'C:\\Tools\\sinan'],
    agentVer: 'sinan-agent 0.3.1',
    uptime: '6 天 14 小时',
    diag: '正常 · 证书余 86 天',
    heartbeat: [2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
    agents: [
      { name: 'Claude Code', ver: 'v2.1.4', path: 'C:\\Tools\\claude\\bin\\claude.exe', state: 'ok' },
      { name: 'Codex', ver: 'v0.9.2', path: 'C:\\Tools\\codex\\bin\\codex.exe', state: 'ok' },
      { name: 'pi', ver: 'v1.3.0', path: 'C:\\Tools\\pi\\bin\\pi.exe', state: 'update' },
    ],
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [
      { label: 'LAN', url: 'https://192.168.1.23:8444', channel: 'LAN', active: true, latencyMs: 2 },
      { label: 'Tunnel', url: 'https://desk-win-01.example.ts.net:8444', channel: 'Tunnel', active: false, latencyMs: 34 },
    ],
    files: {
      name: '根目录',
      dirs: [
        {
          name: 'projects',
          dirs: [
            {
              name: 'sinan',
              dirs: [],
              files: [
                { name: 'SINAN.md', size: '38 KB', mtime: '昨天 22:41' },
                { name: 'Makefile', size: '2 KB', mtime: '11-17 09:12' },
              ],
            },
          ],
          files: [],
        },
        {
          name: 'downloads',
          dirs: [],
          files: [{ name: 'sinan-agent-0.3.1.zip', size: '14.2 MB', mtime: '11-15 20:03' }],
        },
        {
          name: 'logs',
          dirs: [],
          files: [{ name: 'agent.log', size: '1.1 MB', mtime: '今天 14:20' }],
        },
      ],
      files: [
        { name: 'README.md', size: '4 KB', mtime: '11-10 08:30' },
        { name: 'notes.txt', size: '12 KB', mtime: '昨天 18:05' },
      ],
    },
  },
  {
    id: 'workstation-02',
    machineId: 'm_3b71f09d',
    name: 'workstation-02',
    os: 'Windows',
    arch: 'amd64',
    channel: 'Tunnel',
    latency: 38,
    status: 'online',
    ip: '100.64.0.10',
    lastActive: '刚刚',
    user: 'ws',
    port: '22',
    keyId: 'sinan-ed25519',
    workdirs: ['C:\\work', 'C:\\deploy', 'C:\\Users\\ws'],
    agentVer: 'sinan-agent 0.3.1',
    uptime: '12 天 2 小时',
    diag: '正常 · 证书余 86 天',
    heartbeat: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2],
    agents: [
      { name: 'Gemini CLI', ver: 'v0.7.9', path: 'C:\\Tools\\gemini\\bin\\gemini.exe', state: 'ok' },
      { name: 'pi', ver: 'v1.3.0', path: 'C:\\Tools\\pi\\bin\\pi.exe', state: 'ok' },
    ],
    sec: { extExec: true, roOutside: true, revoked: false },
    endpoints: [
      { label: 'Tunnel', url: 'https://100.64.0.10:8444', channel: 'Tunnel', active: true, latencyMs: 38 },
      { label: 'Relay', url: 'wss://relay.sinan.internal/workstation-02', channel: 'Relay', active: false, latencyMs: 140 },
    ],
    files: {
      name: '根目录',
      dirs: [
        {
          name: 'deploy',
          dirs: [],
          files: [
            { name: 'checklist.md', size: '6 KB', mtime: '今天 09:15' },
            { name: 'pre-deploy.ps1', size: '3 KB', mtime: '今天 09:10' },
          ],
        },
        { name: 'scratch', dirs: [], files: [] },
      ],
      files: [{ name: 'todo.md', size: '2 KB', mtime: '昨天 16:44' }],
    },
  },
  {
    id: 'node-linux-01',
    machineId: 'm_91fd22ab',
    name: 'node-linux-01',
    os: 'Linux',
    arch: 'amd64',
    channel: '公网',
    latency: 85,
    status: 'online',
    ip: '203.0.113.7',
    lastActive: '1 分钟前',
    user: 'nathaniel',
    port: '22',
    keyId: 'sinan-ed25519',
    workdirs: ['/opt/sinan', '/srv/ci', '/home/nathaniel'],
    agentVer: 'sinan-agent 0.3.1',
    uptime: '29 天 7 小时',
    diag: '正常 · 证书余 86 天',
    heartbeat: [2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
    agents: [
      { name: 'Claude Code', ver: 'v2.1.4', path: '/opt/sinan/agents/claude', state: 'ok' },
      { name: 'Codex', ver: 'v0.9.1', path: '/opt/sinan/agents/codex', state: 'update' },
    ],
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [
      { label: '公网', url: 'https://203.0.113.7:8444', channel: '公网', active: true, latencyMs: 85 },
      { label: 'Tunnel', url: 'https://100.64.0.5:8444', channel: 'Tunnel', active: false, latencyMs: 92 },
    ],
    files: {
      name: '根目录',
      dirs: [
        {
          name: 'srv',
          dirs: [
            {
              name: 'ci',
              dirs: [],
              files: [{ name: 'runner.log', size: '4.3 MB', mtime: '今天 13:58' }],
            },
          ],
          files: [],
        },
        { name: 'uploads', dirs: [], files: [] },
      ],
      files: [{ name: '.sinan.yaml', size: '1 KB', mtime: '11-12 11:02' }],
    },
  },
  {
    id: 'node-linux-02',
    machineId: 'm_44cc0812',
    name: 'node-linux-02',
    os: 'Linux',
    arch: 'arm64',
    channel: '离线',
    latency: null,
    status: 'offline',
    ip: '100.64.0.21',
    lastActive: '昨天 23:41',
    user: 'nathaniel',
    port: '22',
    keyId: 'sinan-ed25519',
    workdirs: ['/opt/docs', '/home/nathaniel'],
    agentVer: 'sinan-agent 0.3.0',
    uptime: '—',
    diag: '离线 · 中继不可达',
    heartbeat: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    agents: [{ name: 'Gemini CLI', ver: 'v0.7.8', path: '/opt/sinan/agents/gemini', state: 'unknown' }],
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [
      { label: 'Tunnel', url: 'https://100.64.0.21:8444', channel: 'Tunnel', active: false },
      { label: 'Relay', url: 'wss://relay.sinan.internal/node-linux-02', channel: 'Relay', active: false },
    ],
    files: null,
  },
  {
    id: 'home-nas-01',
    machineId: 'm_77e910f3',
    name: 'home-nas-01',
    os: 'Linux',
    arch: 'amd64',
    channel: 'Relay',
    latency: 210,
    status: 'online',
    ip: '10.8.0.34',
    lastActive: '6 分钟前',
    user: 'admin',
    port: '22',
    keyId: 'nas-rsa',
    workdirs: ['/backup', '/photos', '/usr/local/scripts'],
    agentVer: 'sinan-agent 0.3.1',
    uptime: '48 天 11 小时',
    diag: 'Relay · 延迟偏高',
    heartbeat: [2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
    agents: [{ name: 'pi', ver: 'v1.3.0', path: '/usr/local/bin/pi', state: 'ok' }],
    sec: { extExec: false, roOutside: true, revoked: false },
    endpoints: [
      { label: 'LAN', url: 'https://192.168.1.99:8444', channel: 'LAN', active: false },
      { label: 'Relay', url: 'wss://relay.sinan.internal/home-nas-01', channel: 'Relay', active: true, latencyMs: 210 },
    ],
    files: {
      name: '根目录',
      dirs: [
        {
          name: 'photos',
          dirs: [
            {
              name: '2026-10',
              dirs: [],
              files: [
                { name: 'IMG_4471.jpg', size: '3.2 MB', mtime: '10-20 15:31' },
                { name: 'IMG_4489.jpg', size: '2.8 MB', mtime: '10-21 10:02' },
              ],
            },
          ],
          files: [],
        },
        {
          name: 'backup',
          dirs: [],
          files: [{ name: 'wallet-restore.txt', size: '1 KB', mtime: '11-01 08:00' }],
        },
      ],
      files: [],
    },
  },
];

export const INITIAL_SESSIONS: SinanSession[] = [
  {
    id: 's-01',
    name: '修复 CI 测试超时',
    device: 'node-linux-01',
    agent: 'claude',
    status: 'running',
    unread: 2,
    updated: '刚刚',
    messages: [
      { t: 'sys', text: 'node-linux-01 · /srv/ci' },
      { t: 'user', text: 'CI 里 go test ./... 连续三次超时，查一下原因并修复' },
      { t: 'agent', tag: 'Claude Code', text: '先看最近一次 CI 日志定位卡住的包。' },
      {
        t: 'tool',
        name: 'Bash',
        cmd: "cd /srv/ci && tail -n 200 runner.log | grep -E '(FAIL|timeout|panic)'",
        state: 'done',
        ms: '0.4s',
        out: "[13:58:02] ok  \tsinan/internal/hub   0.9s\n[13:58:11] FAIL\tsinan/internal/pair  timeout after 120s\n[13:58:11] FAIL\tsinan/internal/pair  TestPairingHandshake_Replay",
      },
      {
        t: 'agent',
        tag: 'Claude Code',
        text: 'internal/pair 握手测试走了真实网络证书加载。注入本地 CA stub 重跑确认。',
      },
      {
        t: 'tool',
        name: 'Edit',
        cmd: 'internal/pair/handshake_test.go',
        state: 'done',
        ms: '1.1s',
        out: '+ func testCA(t *testing.T) *x509.CertPool {\n+ \tt.Helper()\n+ \treturn loadPool(testdata_CA_PEM)\n+ }',
      },
      { t: 'tool', name: 'Bash', cmd: 'go test ./internal/pair/ -count=1 -timeout 60s', state: 'running', ms: '', out: '' },
    ],
  },
  {
    id: 's-02',
    name: '整理下载目录',
    device: 'home-nas-01',
    agent: 'pi',
    status: 'running',
    unread: 0,
    updated: '8 分钟前',
    messages: [
      { t: 'sys', text: 'home-nas-01 · /backup' },
      { t: 'user', text: '把 /downloads 里超过 30 天的安装包归档到 /backup/archive' },
      {
        t: 'tool',
        name: 'Bash',
        cmd: "find /downloads -type f -mtime +30 -name '*.zip' | xargs -I{} mv {} /backup/archive/2026-10/",
        state: 'done',
        ms: '2.3s',
        out: 'moved 14 files -> /backup/archive/2026-10/\nmoved 3 files  -> /backup/archive/2026-09/',
      },
      { t: 'agent', tag: 'pi', text: '17 个文件归档完成，清单已写入 /backup/archive/manifest.csv。' },
    ],
  },
  {
    id: 's-03',
    name: '周报数据汇总',
    device: 'desk-win-01',
    agent: 'codex',
    status: 'running',
    unread: 1,
    updated: '26 分钟前',
    messages: [
      { t: 'sys', text: 'desk-win-01 · C:\\Users\\demo' },
      { t: 'user', text: '汇总本周设备可用率，输出成表格' },
      {
        t: 'agent',
        tag: 'Codex',
        text: 'desk-win-01: 99.98%\nworkstation-02: 99.95%\nnode-linux-01: 99.87%\nnode-linux-02: 91.20%（昨夜离线）',
      },
    ],
  },
  {
    id: 's-04',
    name: '部署前安全检查',
    device: 'workstation-02',
    agent: 'gemini',
    status: 'waiting',
    unread: 1,
    updated: '34 分钟前',
    messages: [
      { t: 'sys', text: 'workstation-02 · C:\\deploy' },
      { t: 'user', text: '按 checklist.md 做部署前安全检查，高风险项先确认' },
      { t: 'agent', tag: 'Gemini CLI', text: '前 6 项正常。第 7 项需重启 agent 使吊销列表生效，会断开当前连接约 5 秒。' },
      {
        t: 'tool',
        name: 'Bash',
        cmd: 'systemctl restart sinan-agent && sleep 3 && systemctl is-active sinan-agent',
        state: 'wait',
        ms: '',
        out: '等待确认：重启生产 agent 服务',
      },
    ],
  },
  {
    id: 's-05',
    name: '重构存储层',
    device: 'node-linux-01',
    agent: 'claude',
    status: 'stopped',
    unread: 0,
    updated: '1 小时前',
    messages: [
      { t: 'sys', text: 'node-linux-01 · /opt/sinan' },
      { t: 'user', text: '把内存存储换成 SQLite，保持接口不变' },
      { t: 'agent', tag: 'Claude Code', text: 'heartbeat、pairing、audit 三处直接依赖内存 map，需先补适配层。' },
      { t: 'sys', text: '已停止' },
    ],
  },
  {
    id: 's-06',
    name: '日志噪音排查',
    device: 'workstation-02',
    agent: 'pi',
    status: 'error',
    unread: 0,
    updated: '2 小时前',
    messages: [
      { t: 'sys', text: 'workstation-02 · C:\\work' },
      { t: 'user', text: '排查 agent.log 的 TLS handshake retry' },
      {
        t: 'tool',
        name: 'Bash',
        cmd: "grep 'TLS handshake retry' logs/agent.log | tail -n 5",
        state: 'fail',
        ms: '0.8s',
        out: 'grep: logs/agent.log: No such file or directory\nexit code: 2',
      },
      { t: 'agent', tag: 'pi', text: '日志路径不在默认目录，请指定路径后继续。' },
    ],
  },
  {
    id: 's-08',
    name: '家庭照片去重',
    device: 'home-nas-01',
    agent: 'pi',
    status: 'running',
    unread: 0,
    updated: '5 分钟前',
    messages: [
      { t: 'sys', text: 'home-nas-01 · /photos' },
      { t: 'user', text: '扫描 /photos 重复照片，先出报告' },
      { t: 'agent', tag: 'pi', text: '正在扫描 2026-10（42%），已发现 11 组重复。' },
      { t: 'tool', name: 'Bash', cmd: "find /photos/2026-10 -type f -name '*.jpg' -exec md5sum {} + | sort | uniq -w32 -D", state: 'running', ms: '', out: '' },
    ],
  },
];

export const INITIAL_AUDIT: AuditEntry[] = [
  { t: '今天 14:32', dev: 'desk-win-01', act: '允许扩展执行', res: 'warn' },
  { t: '今天 14:20', dev: 'home-nas-01', act: '移动 17 个文件至归档', res: 'ok' },
  { t: '今天 13:58', dev: 'node-linux-01', act: '读取 CI 日志', res: 'ok' },
  { t: '今天 11:03', dev: 'workstation-02', act: '证书指纹校验通过', res: 'ok' },
  { t: '昨天 23:41', dev: 'node-linux-02', act: '心跳超时 · 离线', res: 'err' },
  { t: '11-17 20:12', dev: 'desk-win-01', act: '超出白名单 · 已拦截', res: 'err' },
];

export const INITIAL_KEYCHAIN: KeychainItem[] = [
  { name: 'sinan-ed25519', type: 'Ed25519', fp: 'SHA256:9F:2C:AB:74…:1F:6B', added: '2026-08-02', kind: 'key' },
  { name: 'nas-rsa', type: 'RSA 4096', fp: 'SHA256:41:07:DC:95…:0D:F4', added: '2026-03-11', kind: 'key' },
  { name: 'ops-identity', type: 'Identity', fp: 'root · sinan-ed25519', added: '2026-06-15', kind: 'identity', username: 'root' },
  { name: 'backup-key', type: 'Ed25519', fp: 'SHA256:C3:52:77:0D…:B6:AA', added: '2026-05-27', kind: 'key' },
];

export const INITIAL_SNIPPETS: SnippetItem[] = [
  { name: '磁盘巡检', cmd: 'df -h && free -m', group: '巡检' },
  { name: '查端口占用', cmd: 'ss -tlnp | grep 7420', group: '网络' },
  { name: 'docker 清理', cmd: 'docker system prune -af --volumes', group: '容器' },
  { name: 'agent 日志', cmd: 'journalctl -u sinan-agent -n 100', group: '日志' },
];

export const INITIAL_PF_RULES: PortForwardRule[] = [
  { kind: 'Local', name: '本地调试 NAS', map: '127.0.0.1:8080 → 10.8.0.34:5000', via: 'desk-win-01', enabled: true },
  { kind: 'Remote', name: '暴露文件服务', map: '0.0.0.0:8443 → home-nas-01:443', via: 'desk-win-01', enabled: false },
  { kind: 'Dynamic', name: 'SOCKS5 代理', map: '127.0.0.1:1080', via: 'node-linux-01', enabled: true },
];

export const INITIAL_KNOWN_HOSTS: KnownHost[] = [
  { addr: '192.168.1.10', fp: 'SHA256:9F:2C:AB:74…:1F:6B' },
  { addr: 'sinan.example.net', fp: 'SHA256:41:07:DC:95…:0D:F4' },
  { addr: '100.64.0.1', fp: 'SHA256:C3:52:77:0D…:B6:AA' },
];

export const INITIAL_CONN_LOGS: ConnLog[] = [
  { t: '14:32:07', line: 'relay  heartbeat 210ms · home-nas-01' },
  { t: '14:20:11', line: 'wss    tunnel up · sinan.example.net:443' },
  { t: '14:02:56', line: 'ssh    session open · desk-win-01' },
  { t: '13:58:02', line: 'ci     runner finished · node-linux-01' },
  { t: '昨日 23:41', line: 'relay  timeout · node-linux-02 offline' },
];

export const INITIAL_PAIRING: PairingInfo = {
  code: 'SN-7F3K-9QD2',
  ttl: '5 分钟',
  fingerprint: 'SHA256:9F:2C:AB:74:D1:0E:58:33:B6:AA:41:07:DC:95:1F:6B:E0:28:C3:52:77:0D:F4:19',
  newDevice: 'laptop-linux-06',
  commands: {
    windows: '.\\sinan-probe.exe install -hub https://192.168.1.20:8444 -code SN-7F3K-9QD2 -fp 9F2C…F419',
    linux: 'curl -k https://192.168.1.20:8444/install.sh | bash -s -- -c SN-7F3K-9QD2 -fp 9F2C…F419',
  },
  scriptPreview: {
    linux: `#!/usr/bin/env bash
set -euo pipefail
curl -fsSLk "$HUB/ca.crt" -o /tmp/sinan-ca.crt
echo "$EXPECTED_FP  /tmp/sinan-ca.crt" | sha256sum -c -
curl -fsSL --cacert /tmp/sinan-ca.crt "$HUB/dl/sinan-probe-linux-amd64" -o ~/.local/bin/sinan-probe
chmod +x ~/.local/bin/sinan-probe
sinan-probe pair -hub "$HUB" -code "$CODE" --install-service`,
    windows: `$caPath = "$env:LOCALAPPDATA\\Sinan\\ca.crt"
Invoke-WebRequest "$Hub/ca.crt" -OutFile $caPath
.\\sinan-probe.exe pair -hub $Hub -code $Code -ca $caPath`,
  },
};

export const QUICK_PROMPTS = ['查看状态', '运行测试', '总结改动'];

export const REPLY_SCRIPTS = [
  {
    match: /状态|status|心跳|在线/,
    steps: [
      {
        agent: '在线 4/5 · LAN 2ms / Tunnel 38ms / 公网 85ms / Relay 210ms\nnode-linux-02 离线。',
      },
    ],
  },
  {
    match: /测试|test/,
    steps: [
      {
        tool: {
          name: 'Bash',
          cmd: 'go test ./internal/... -count=1',
          ms: '38.2s',
          out: 'ok  \tsinan/internal/hub    2.1s\nok  \tsinan/internal/pair   1.4s\nok  \tsinan/internal/store  3.8s\nALL PASS (38 tests)',
        },
      },
      { agent: '38 个测试全部通过。' },
    ],
  },
  {
    match: /总结|summar|改动|diff/,
    steps: [
      {
        tool: {
          name: 'Bash',
          cmd: 'git diff --stat HEAD~3',
          ms: '0.2s',
          out: ' internal/hub/hub.go      | 42 +++++---\n internal/pair/ca.go      | 18 +++--\n 2 files changed, 60 insertions(+), 19 deletions(-)',
        },
      },
      {
        agent: '1. hub 心跳去抖收紧至 10s\n2. pair 抽出 CA 接口并补充重放测试',
      },
    ],
  },
];

/* ---------- Chat 供应商与协议 ---------- */
export const INITIAL_PROVIDERS: ApiProviderConfig[] = DEFAULT_SEEDED_PROVIDERS;

export const INITIAL_PRESETS: PromptPreset[] = [
  { id: 'general', name: '默认', prompt: '回答直接、精炼、结构清晰。' },
  { id: 'code-review', name: '代码审查', prompt: '排查边界条件、并发安全、错误处理和性能瓶颈。' },
  { id: 'ops-debug', name: '排障', prompt: '给出排查命令、判据与下一步操作。' },
];

export const INITIAL_STANDALONE_SESSIONS: StandaloneSession[] = [
  {
    id: 'chat-01',
    title: 'WSS 半开连接排查',
    providerId: 'prov-deepseek',
    modelId: 'deepseek-reasoner',
    presetId: 'general',
    deepThinking: true,
    webSearch: false,
    updatedAt: '5 分钟前',
    messages: [
      {
        id: 'm-1',
        role: 'user',
        content: 'Wi-Fi 切 4G 时 WSS 半开十几秒才断，怎么处理？',
        createdAt: '14:25',
      },
      {
        id: 'm-2',
        role: 'assistant',
        providerId: 'prov-deepseek',
        providerName: 'DeepSeek',
        modelId: 'deepseek-reasoner',
        durationMs: 2100,
        reasoning:
          '移动切网后旧网卡失效，TCP Keepalive 周期过长。需服务端应用层心跳 + 客户端网络切换事件主动探测。',
        content:
          '1. 服务端 15s 应用层心跳，30s 超时判离线。\n2. 客户端监听网络变化，切换时立即重建探测。\n\n```go\nconn.SetReadDeadline(time.Now().Add(30 * time.Second))\n```',
        createdAt: '14:25',
      },
    ],
  },
  {
    id: 'chat-02',
    title: 'Go argv 直 exec 校验',
    providerId: 'prov-anthropic',
    modelId: 'claude-sonnet-4-5',
    presetId: 'general',
    deepThinking: false,
    webSearch: false,
    updatedAt: '昨天',
    messages: [
      {
        id: 'm-3',
        role: 'user',
        content: 'exec.CommandContext 如何防路径穿越？',
        createdAt: '21:10',
      },
      {
        id: 'm-4',
        role: 'assistant',
        providerId: 'prov-anthropic',
        providerName: 'Anthropic',
        modelId: 'claude-sonnet-4-5',
        durationMs: 1200,
        content:
          '- 不经 shell，直接传 `argv`\n- `filepath.EvalSymlinks` 解引用后用 `filepath.Rel` 校验白名单根\n- 限制输出上限并设超时',
        createdAt: '21:10',
      },
    ],
  },
];

export const INITIAL_NETWORK_CHANNELS: NetworkChannelConfig[] = [
  {
    id: 'net-lan',
    name: '局域网',
    kind: 'direct',
    endpoint: 'http://192.168.1.10:3000',
    enabled: true,
    status: 'connected',
    latencyMs: 2,
    builtin: true,
  },
  {
    id: 'net-tailscale',
    name: 'Tailscale',
    kind: 'mesh',
    endpoint: 'http://desk.tailnet-name.ts.net:3000',
    enabled: true,
    status: 'connected',
    latencyMs: 36,
    builtin: true,
  },
  {
    id: 'net-relay',
    name: 'frp 隧道',
    kind: 'reverse',
    endpoint: 'https://hub.example.com',
    enabled: true,
    status: 'connected',
    latencyMs: 88,
  },
];
