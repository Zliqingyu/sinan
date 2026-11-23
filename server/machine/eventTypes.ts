export type EventActorType = 'user' | 'agent' | 'system';
export type EventSource = 'server' | 'agent' | 'user';
export type EventTrust = 'verified' | 'reported';
export type EventSeverity = 'info' | 'notice' | 'warning' | 'critical';
export type EventRiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type EventExecutionResult = 'success' | 'failed' | 'denied' | 'unknown';
export type EventCategory =
  | 'identity'
  | 'connection'
  | 'session'
  | 'execution'
  | 'approval'
  | 'file'
  | 'tunnel'
  | 'agent'
  | 'maintenance';

export interface EventTypeSpec {
  category: EventCategory;
  sources: EventSource[];
  fields: string[];
  defaultSeverity?: EventSeverity;
  allowRisk?: boolean;
}

const SERVER: EventSource[] = ['server'];
const USER_OR_SERVER: EventSource[] = ['user', 'server'];
const AGENT: EventSource[] = ['agent'];
const SERVER_OR_AGENT: EventSource[] = ['server', 'agent'];

export const EVENT_TYPES: Record<string, EventTypeSpec> = {
  'identity.paired': {
    category: 'identity',
    sources: SERVER,
    fields: ['transport', 'agentVer', 'hostname'],
  },
  'identity.revoked': {
    category: 'identity',
    sources: USER_OR_SERVER,
    fields: ['reason'],
  },
  'identity.connection_linked': {
    category: 'identity',
    sources: SERVER,
    fields: ['linkSource', 'hostname'],
  },
  'connection.online': {
    category: 'connection',
    sources: SERVER,
    fields: ['transport', 'connectionId', 'reason'],
  },
  'connection.offline': {
    category: 'connection',
    sources: SERVER,
    fields: ['transport', 'connectionId', 'reason'],
    defaultSeverity: 'notice',
  },
  'connection.error': {
    category: 'connection',
    sources: SERVER,
    fields: ['transport', 'code', 'message'],
    defaultSeverity: 'warning',
  },
  'session.created': {
    category: 'session',
    sources: USER_OR_SERVER,
    fields: ['sessionId', 'agent', 'cwd'],
  },
  'session.started': {
    category: 'session',
    sources: USER_OR_SERVER,
    fields: ['sessionId', 'agent', 'cwd'],
  },
  'session.stop_requested': {
    category: 'session',
    sources: USER_OR_SERVER,
    fields: ['sessionId', 'reason'],
  },
  'session.ended': {
    category: 'session',
    sources: SERVER_OR_AGENT,
    fields: ['sessionId', 'result'],
  },
  'execution.command.requested': {
    category: 'execution',
    sources: SERVER,
    fields: ['operation', 'cwd'],
    allowRisk: true,
  },
  'execution.command.completed': {
    category: 'execution',
    sources: SERVER,
    fields: ['operation', 'cwd', 'exitCode', 'durationMs'],
    allowRisk: true,
  },
  'execution.agent.requested': {
    category: 'execution',
    sources: SERVER,
    fields: ['agent', 'cwd'],
    allowRisk: true,
  },
  'execution.agent.completed': {
    category: 'execution',
    sources: SERVER,
    fields: ['agent', 'cwd', 'exitCode', 'durationMs'],
    allowRisk: true,
  },
  'execution.file.requested': {
    category: 'execution',
    sources: SERVER,
    fields: ['operation', 'path', 'size'],
    allowRisk: true,
  },
  'execution.file.completed': {
    category: 'execution',
    sources: SERVER,
    fields: ['operation', 'path', 'exitCode', 'durationMs'],
    allowRisk: true,
  },
  'approval.proposed': {
    category: 'approval',
    sources: AGENT,
    fields: ['toolId', 'toolName', 'wait'],
  },
  'approval.requested': {
    category: 'approval',
    sources: SERVER,
    fields: ['operation', 'cwd', 'path'],
    allowRisk: true,
  },
  'approval.answered': {
    category: 'approval',
    sources: USER_OR_SERVER,
    fields: ['toolId', 'approve'],
    allowRisk: true,
  },
  'file.uploaded': { category: 'file', sources: USER_OR_SERVER, fields: ['path', 'size', 'transport'] },
  'file.downloaded': { category: 'file', sources: USER_OR_SERVER, fields: ['path', 'size', 'transport'] },
  'file.renamed': { category: 'file', sources: USER_OR_SERVER, fields: ['from', 'to', 'transport'] },
  'file.deleted': {
    category: 'file',
    sources: USER_OR_SERVER,
    fields: ['path', 'isDir', 'transport'],
    allowRisk: true,
    defaultSeverity: 'notice',
  },
  'file.mkdir': { category: 'file', sources: USER_OR_SERVER, fields: ['path', 'transport'] },
  'file.chmod': {
    category: 'file',
    sources: USER_OR_SERVER,
    fields: ['path', 'mode', 'transport'],
    allowRisk: true,
    defaultSeverity: 'notice',
  },
  'tunnel.forward.started': {
    category: 'tunnel',
    sources: USER_OR_SERVER,
    fields: ['kind', 'bindHost', 'bindPort', 'destHost', 'destPort', 'via'],
    allowRisk: true,
  },
  'tunnel.forward.stopped': {
    category: 'tunnel',
    sources: USER_OR_SERVER,
    fields: ['kind', 'bindHost', 'bindPort', 'destHost', 'destPort', 'via'],
  },
  'tunnel.forward.error': {
    category: 'tunnel',
    sources: USER_OR_SERVER,
    fields: ['kind', 'bindHost', 'bindPort', 'destHost', 'destPort', 'error'],
    defaultSeverity: 'warning',
  },
  'terminal.opened': {
    category: 'connection',
    sources: USER_OR_SERVER,
    fields: ['transport', 'connectionId', 'cols', 'rows'],
  },
  'terminal.closed': {
    category: 'connection',
    sources: SERVER,
    fields: ['connectionId', 'durationMs'],
  },
  'agent.tool.started': {
    category: 'agent',
    sources: AGENT,
    fields: ['toolName', 'toolId'],
  },
  'agent.tool.finished': {
    category: 'agent',
    sources: AGENT,
    fields: ['toolName', 'toolId', 'state', 'durationMs'],
  },
  'system.events_cleared': {
    category: 'maintenance',
    sources: SERVER,
    fields: ['deleted', 'beforeMs'],
    defaultSeverity: 'notice',
  },
};

export const EVENT_KINDS = Object.keys(EVENT_TYPES);
export const EVENT_CATEGORIES: EventCategory[] = [
  'identity',
  'connection',
  'session',
  'execution',
  'approval',
  'file',
  'tunnel',
  'agent',
  'maintenance',
];

export function isKnownEventKind(kind: string): boolean {
  return Object.prototype.hasOwnProperty.call(EVENT_TYPES, kind);
}

export function eventTypeSpec(kind: string): EventTypeSpec | null {
  return EVENT_TYPES[kind] || null;
}

export function trustForSource(source: EventSource): EventTrust {
  return source === 'agent' ? 'reported' : 'verified';
}

const CRITICAL_PATTERNS = [
  /\brm\s+-[a-z]*r[a-z]*f?\s+\/(?:\s|$)/i,
  /\bmkfs(?:\.\w+)?\b/i,
  /\bdd\s+if=/i,
  /\bdrop\s+database\b/i,
  /\bdiskpart\b/i,
];

const HIGH_PATTERNS = [
  /\brm\s+-[a-z]*r/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bpoweroff\b/i,
  /\bdocker\s+system\s+prune/i,
  /\bkill\s+-9\b/i,
  /\buserdel\b/i,
  /\bchmod\s+777\s+\//i,
  />\s*\/etc\//i,
];

const MEDIUM_PATTERNS = [
  /\bsystemctl\s+(restart|stop|disable|mask)\b/i,
  /\bdocker\s+(rm|rmi|stop)\b/i,
  /\b(apt|apt-get|yum|dnf)\s+(remove|purge)\b/i,
  /\biptables\b/i,
  /\brm\s+\S/i,
];

/** 由服务端在创建审批动作时使用；事件层不解析命令字符串。 */
export function classifyActionRisk(
  kind: 'command' | 'write_file' | 'mkdir' | 'run_agent' | 'delete' | 'chmod',
  command?: string,
): EventRiskLevel {
  if (kind === 'run_agent') return 'medium';
  if (kind === 'write_file') return 'medium';
  if (kind === 'delete' || kind === 'chmod') return 'medium';
  if (kind === 'mkdir') return 'low';
  const text = String(command || '');
  if (!text.trim()) return 'low';
  if (CRITICAL_PATTERNS.some((re) => re.test(text))) return 'critical';
  if (HIGH_PATTERNS.some((re) => re.test(text))) return 'high';
  if (MEDIUM_PATTERNS.some((re) => re.test(text))) return 'medium';
  return 'low';
}
