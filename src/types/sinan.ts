export type TabId = 'devices' | 'sinan' | 'chat' | 'settings';

export type WorkspaceMode = 'agents' | 'chat';

export type DeviceChannel =
  | 'LAN'
  | 'Tunnel'
  | 'Tailscale'
  | '公网'
  | 'Relay'
  | 'SSH'
  | 'direct'
  | 'mesh'
  | 'reverse'
  | '离线';
/**
 * 通道只按「手机怎么找到这台电脑」分类：
 * direct  直连——局域网 IP 或公网地址 + 端口
 * mesh    组网——Tailscale / Headscale / ZeroTier 这类覆盖网络
 * reverse 反向隧道——frp / cloudflared / ngrok / ssh -R，电脑主动连出去
 */
export type NetworkChannelKind = 'direct' | 'mesh' | 'reverse';
export type DeviceStatus = 'online' | 'offline';
export type HostProtocol = 'SSH' | 'Mosh' | 'Telnet' | 'Serial';
export type HostAuthType = 'key' | 'password' | 'identity';

export interface NetworkChannelConfig {
  id: string;
  name: string;
  kind: NetworkChannelKind;
  endpoint: string;
  authToken?: string;
  enabled: boolean;
  status: 'connected' | 'disconnected' | 'degraded';
  latencyMs?: number;
  builtin?: boolean;
}

export interface FileEntry {
  name: string;
  size: string;
  mtime: string;
}

export interface DirNode {
  name: string;
  dirs: DirNode[];
  files: FileEntry[];
}

export interface DetectedAgent {
  name: string;
  ver: string;
  path: string;
  state: 'ok' | 'update' | 'unknown';
}

export interface DeviceSecurity {
  extExec: boolean;
  roOutside: boolean;
  revoked: boolean;
}

export interface DeviceEndpoint {
  label: string;
  url: string;
  channel: DeviceChannel;
  active: boolean;
  latencyMs?: number;
}

export interface Device {
  id: string;
  machineId: string;
  name: string;
  os: 'Windows' | 'Linux' | 'macOS';
  arch: string;
  channel: DeviceChannel;
  latency: number | null;
  status: DeviceStatus;
  ip: string;
  lastActive: string;
  user: string;
  port: string;
  keyId: string;
  keyPath?: string;
  remoteHostname?: string;
  tunnelPort?: number;
  agentRemote?: boolean;
  stdioAgent?: boolean;
  nodePath?: string;
  workdirs: string[];
  manual?: boolean;
  isReal?: boolean;
  agentConnected?: boolean;
  agentVer: string;
  uptime: string;
  diag: string;
  heartbeat: number[];
  agents: DetectedAgent[];
  sec: DeviceSecurity;
  files: DirNode | null;
  endpoints: DeviceEndpoint[];
  /* Termius-style host connection options */
  protocol?: HostProtocol;
  group?: string;
  tags?: string[];
  authType?: HostAuthType;
  password?: string;
  hasPassword?: boolean;
  totpSecret?: string;
  hasTotp?: boolean;
  jumpHost?: string;
  agentForwarding?: boolean;
  keepAliveSec?: number;
  startupSnippet?: string;
  envVars?: string;
  charset?: string;
}

export interface AgentDef {
  id: string;
  name: string;
  color: 'accent' | 'ok' | 'run' | 'warn';
  short: string;
}

export type SessionStatus = 'running' | 'idle' | 'waiting' | 'stopped' | 'error';

export type SessionMessage =
  | { t: 'sys'; text: string }
  | { t: 'user'; text: string }
  | { t: 'agent'; tag: string; text: string }
  | {
      t: 'tool';
      id?: string;
      name: string;
      cmd: string;
      state: 'done' | 'running' | 'wait' | 'fail';
      ms: string;
      out: string;
    };

export interface SinanSession {
  folder?: string;
  id: string;
  name: string;
  device: string;
  agent: string;
  cwd?: string;
  resumeId?: string;
  status: SessionStatus;
  unread: number;
  updated: string;
  messages: SessionMessage[];
}

export interface AuditEntry {
  t: string;
  dev: string;
  act: string;
  res: 'ok' | 'warn' | 'err';
}

export interface KeychainItem {
  id?: string;
  name: string;
  type: string;
  fp: string;
  added: string;
  kind?: 'key' | 'identity' | 'cert';
  username?: string;
  hasSecret?: boolean;
  privateKey?: string;
  passphrase?: string;
  publicKey?: string;
}

export interface PortForwardRule {
  kind: 'Local' | 'Remote' | 'Dynamic';
  name: string;
  map: string;
  via: string;
  enabled?: boolean;
  /** 结构化字段：新规则都会填，老规则只有 map 字符串 */
  bindHost?: string;
  bindPort?: string;
  destHost?: string;
  destPort?: string;
  viaDeviceId?: string;
}

export interface SnippetItem {
  name: string;
  cmd: string;
  group?: string;
}

export interface KnownHost {
  addr: string;
  fp: string;
}

export interface ConnLog {
  t: string;
  line: string;
}

export interface PairingInfo {
  code: string;
  ttl: string;
  expiresAt?: number;
  fingerprint?: string;
  newDevice: string;
  commands: {
    windows: string;
    linux: string;
  };
  scriptPreview: {
    windows: string;
    linux: string;
  };
}

/* ---------- Chat（自定义多 API / 多模型） ---------- */
export type ApiProtocol =
  | 'openai-chat'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'gemini-native';

export interface ApiModelConfig {
  id: string;
  supportsReasoning?: boolean;
  contextWindow?: number;
}

export interface ApiProviderConfig {
  id: string;
  name: string;
  protocol: ApiProtocol;
  baseUrl: string;
  apiKey: string;
  hasKey?: boolean;
  keyPreview?: string;
  enabled: boolean;
  models: ApiModelConfig[];
  lastTested?: string;
  lastTestOk?: boolean;
}

export interface ChatAttachment {
  id: string;
  name: string;
  size: string;
  kind: 'file' | 'image';
  previewUrl?: string;
  textSnippet?: string;
  /** 上传到 hub 后的绝对路径：本机 Agent 和电脑操作工具可以直接读 */
  hubPath?: string;
  /** 发送到远端设备后的路径（本机目标不需要） */
  remotePath?: string;
}

export interface WebSource {
  title: string;
  url: string;
  snippet?: string;
}

export interface ChatToolEvent {
  id: string;
  name: string;
  label: string;
  status: 'running' | 'done' | 'error' | 'awaiting_approval';
  summary?: string;
}

export type MemoryProposalTarget =
  | 'reflection'
  | 'continuity'
  | 'correction'
  | 'decision'
  | 'knowledge'
  | 'living';

export interface MemoryProposal {
  id: string;
  title: string;
  target: MemoryProposalTarget;
  targetPath: string;
  change: string;
  futureEffect: string;
  sourceExcerpt?: string;
  status: 'pending' | 'applied' | 'rejected';
  createdAt: string;
}

export interface PendingDeviceAction {
  id: string;
  deviceId: string;
  deviceName: string;
  kind: 'command' | 'write_file' | 'mkdir' | 'run_agent';
  agent?: string;
  command?: string;
  cwd?: string;
  path?: string;
  preview?: string;
  reason?: string;
  status: 'pending' | 'running' | 'done' | 'failed' | 'rejected';
  riskLevel?: 'low' | 'medium' | 'high' | 'critical';
  output?: string;
  exitCode?: number | null;
  createdAt: string;
}

export interface LivingMemoryConfig {
  agentName: string;
  userName: string;
  enabled: boolean;
  dreamEnabled: boolean;
  dreamHour?: number;
  lastDreamDate?: string;
}

export interface LivingMemoryOverview {
  config: LivingMemoryConfig;
  identity: string;
  relationship: string;
  coreValues: string;
  voice: string;
  today: string;
  todayDate: string;
  reflection: string;
  livingRecent: string;
  proposals: MemoryProposal[];
  archives: string[];
  stats: {
    totalFiles: number;
    todayNotesCount: number;
    pendingProposals: number;
  };
}

export interface StandaloneMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  reasoning?: string;
  attachments?: ChatAttachment[];
  sources?: WebSource[];
  toolEvents?: ChatToolEvent[];
  memoryProposals?: MemoryProposal[];
  deviceActions?: PendingDeviceAction[];
  providerId?: string;
  providerName?: string;
  modelId?: string;
  durationMs?: number;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number; estimated?: boolean };
  notice?: { kind: 'context-limit'; summary: string; title: string };
  error?: string;
  createdAt: string;
}

export interface StandaloneSession {
  folder?: string;
  localAgent?: string;
  agentSessionId?: string;
  id: string;
  contextSummary?: { text: string; uptoMessageId: string };
  compactionCount?: number;
  title: string;
  providerId: string;
  modelId: string;
  presetId: string;
  deepThinking: boolean;
  webSearch: boolean;
  companionMode?: boolean;
  targetDeviceId?: string;
  machineId?: string;
  temperature?: number;
  updatedAt: string;
  messages: StandaloneMessage[];
}

export interface PromptPreset {
  id: string;
  name: string;
  prompt: string;
}

export interface AppPrefs {
  theme: 'system' | 'dark' | 'light';
  font: 's' | 'm' | 'l';
  density: 'cozy' | 'compact';
  memFilters: boolean;
  lang: 'zh' | 'en';
  allowChatDeviceControl?: boolean;
  notifyHidden?: boolean;
  chatControlMode?: 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions' | 'readonly' | 'full';
  autoRotateChat?: boolean;
  /** 界面上展示/可选用的 CLI，默认 claude/pi/codex/gemini */
  enabledAgents?: string[];
  /** 按设备单独配置的启用智能体 */
  enabledAgentsByDevice?: Record<string, string[]>;
  /** 电脑端本机启用的本地智能体 */
  localEnabledAgents?: string[];
}

export type VaultKind = 'hosts' | 'keychain' | 'pf' | 'snippets' | 'known' | 'logs';
export type DetailSection = 'over' | 'agents' | 'sessions' | 'files' | 'sec' | 'machine';

export type RouteState =
  | { tab: 'devices'; view: 'list' }
  | { tab: 'devices'; view: 'add' }
  | { tab: 'devices'; view: 'connect' }
  | { tab: 'devices'; view: 'detail'; id: string; section?: DetailSection }
  | { tab: 'devices'; view: 'term'; id: string }
  | { tab: 'sinan'; view: 'list' }
  | { tab: 'sinan'; view: 'chat'; id: string }
  | { tab: 'chat'; view: 'chat'; id: string }
  | { tab: 'settings'; view: 'list' }
  | { tab: 'settings'; view: 'hubs' }
  | { tab: 'settings'; view: 'providers' }
  | { tab: 'settings'; view: 'channels' }
  | { tab: 'settings'; view: 'mcp' }
  | { tab: 'settings'; view: 'skills' }
  | { tab: 'settings'; view: 'agents' }
  | { tab: 'settings'; view: 'local-agents' }
  | { tab: 'settings'; view: 'agent-link' }
  | { tab: 'settings'; view: 'vault'; kind: VaultKind };

export interface SkillItem {
  id: string;
  name: string;
  description: string;
  content: string;
  enabled: boolean;
  source: 'local' | 'custom';
  origin?: string;
  path?: string;
}

export interface ToastItem {
  id: string;
  text: string;
  kind?: 'ok' | 'err' | 'warn';
}
