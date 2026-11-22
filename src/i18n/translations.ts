import type { DeviceChannel, HostProtocol, SessionStatus } from '../types/sinan';

export type Lang = 'zh' | 'en';

const SEED_ZH_TO_EN: Record<string, string> = {
  // Network channels & endpoints
  '局域网 mDNS': 'LAN mDNS',
  'WSS 中继': 'WSS Relay',
  '内网直连': 'LAN Direct',
  '公网': 'Public',
  '自建 Relay': 'Self-hosted Relay',

  // Devices diag & uptime
  '正常 · 证书余 86 天': 'Healthy · Cert 86d left',
  '正常 · 证书余 90 天': 'Healthy · Cert 90d left',
  '离线 · 中继不可达': 'Offline · Relay unreachable',
  'Relay · 延迟偏高': 'Relay · High latency',
  '正常 · Tunnel': 'Healthy · Tunnel',
  '未知': 'Unknown',

  // Sessions
  '修复 CI 测试超时': 'Fix CI test timeout',
  '整理下载目录': 'Archive downloads',
  '周报数据汇总': 'Weekly uptime report',
  '部署前安全检查': 'Pre-deploy security check',
  '重构存储层': 'Refactor storage layer',
  '日志噪音排查': 'Debug TLS retry logs',
  '家庭照片去重': 'Deduplicate photos',
  '新对话': 'New Chat',
  'WSS 半开连接排查': 'WSS half-open socket check',
  'Go argv 直 exec 校验': 'Go argv exec path validation',
  '上下文已清空': 'Context cleared',

  // Presets
  '默认': 'Default',
  '回答直接、精炼、结构清晰。': 'Direct, concise, well-structured.',
  '代码审查': 'Code Review',
  '排查边界条件、并发安全、错误处理和性能瓶颈。': 'Check edge cases, concurrency, error handling, and bottlenecks.',
  '排障': 'Debug',
  '给出排查命令、判据与下一步操作。': 'Provide diagnostic commands, criteria, and next steps.',

  // Audits
  '允许扩展执行': 'Extended exec enabled',
  '移动 17 个文件至归档': 'Archived 17 files',
  '读取 CI 日志': 'Read CI runner logs',
  '证书指纹校验通过': 'CA fingerprint verified',
  '心跳超时 · 离线': 'Heartbeat timeout · Offline',
  '超出白名单 · 已拦截': 'Outside whitelist · Blocked',

  // Snippets & PF
  '磁盘巡检': 'Disk & Memory',
  '查端口占用': 'Check Port 7420',
  'docker 清理': 'Docker Prune',
  'agent 日志': 'Agent Logs',
  '巡检': 'Inspect',
  '网络': 'Network',
  '容器': 'Docker',
  '日志': 'Logs',
  '本地调试 NAS': 'Local NAS Debug',
  '暴露文件服务': 'Expose File Service',
  'SOCKS5 代理': 'SOCKS5 Proxy',

  // Quick prompts
  '查看状态': 'Check status',
  '运行测试': 'Run tests',
  '总结改动': 'Summarize diff',
};

export function lz(lang: Lang, text: string): string {
  if (lang === 'zh' || !text) return text;
  if (SEED_ZH_TO_EN[text]) return SEED_ZH_TO_EN[text];
  // Dynamic patterns
  return text
    .replace(/^(\d+)\s*天\s*(\d+)\s*小时$/, '$1d $2h')
    .replace(/^(\d+)\s*分钟前$/, '$1m ago')
    .replace(/^(\d+)\s*小时前$/, '$1h ago')
    .replace(/^今天\s*/, 'Today ')
    .replace(/^昨天\s*/, 'Yesterday ')
    .replace(/^刚刚恢复$/, 'Recovered just now')
    .replace(/^刚刚$/, 'Just now')
    .replace(/^昨天$/, 'Yesterday')
    .replace(/^正常 · /, 'Healthy · ')
    .replace(/^通道已关闭 · /, 'Channel off · ')
    .replace(/^通道已移除 · /, 'Channel removed · ')
    .replace(/^离线 · 令牌已吊销$/, 'Offline · Token revoked')
    .replace(/主机$/, 'Host')
    .replace(/^经\s+/, 'via ');
}

export function chLabel(lang: Lang, ch: DeviceChannel | string): string {
  if (lang === 'zh') {
    const map: Record<string, string> = {
      LAN: '局域网',
      direct: '直连',
      mesh: '组网',
      reverse: '反向隧道',
      Tunnel: '隧道 / 内网穿透',
      公网: '公网',
      Relay: '中继',
      SSH: 'SSH',
      离线: '离线',
    };
    return map[ch] || ch;
  }
  const map: Record<string, string> = {
    LAN: 'LAN',
    direct: 'Direct',
    mesh: 'Mesh',
    reverse: 'Reverse tunnel',
    Tunnel: '隧道 / 内网穿透',
    公网: 'Public',
    Relay: 'Relay',
    SSH: 'SSH',
    离线: 'Offline',
  };
  return map[ch] || ch;
}

export function sesStatusMeta(lang: Lang, status: SessionStatus): { text: string; bg: string; fg: string } {
  const zh = lang === 'zh';
  switch (status) {
    case 'running':
      return { text: zh ? '运行中' : 'Running', bg: 'var(--running-weak)', fg: 'var(--running)' };
    case 'waiting':
      return { text: zh ? '等待确认' : 'Waiting', bg: 'var(--warn-weak)', fg: 'var(--warn)' };
    case 'stopped':
      return { text: zh ? '已停止' : 'Stopped', bg: 'var(--offline-weak)', fg: 'var(--offline)' };
    case 'error':
      return { text: zh ? '错误' : 'Error', bg: 'var(--err-weak)', fg: 'var(--err)' };
    default:
      return { text: zh ? '空闲' : 'Idle', bg: 'var(--input)', fg: 'var(--fg-2)' };
  }
}

export function protoBadge(proto?: HostProtocol): string {
  return proto || 'SSH';
}
