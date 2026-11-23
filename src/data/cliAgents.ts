import type { AppPrefs } from '../types/sinan';

export interface CliAgentOption {
  id: string;
  name: string;
  /** 能安全地非交互跑（有 -p 之类的参数）；其余只支持浏览会话 */
  runnable?: boolean;
}

export const LOCAL_HOST_ID = '__local__';

/** 有会话适配器的 CLI；设置里可以只保留常用的几个 */
export const CLI_AGENTS: CliAgentOption[] = [
  { id: 'claude', name: 'Claude Code', runnable: true },
  { id: 'pi', name: 'pi', runnable: true },
  { id: 'codex', name: 'Codex', runnable: true },
  { id: 'gemini', name: 'Gemini CLI', runnable: true },
  { id: 'opencode', name: 'OpenCode', runnable: true },
  { id: 'grok', name: 'Grok Build', runnable: true },
  { id: 'kimi', name: 'Kimi Code', runnable: true },
  { id: 'copilot', name: 'Copilot CLI', runnable: true },
  { id: 'dsh', name: 'DSH', runnable: true },
  { id: 'omp', name: 'Oh My Pi', runnable: true },
  { id: 'agy', name: 'Antigravity CLI', runnable: true },
  { id: 'mcode', name: 'MiniMax Code', runnable: true },
  { id: 'hermes', name: 'Hermes', runnable: true },
];

export const DEFAULT_ENABLED_AGENTS = ['claude', 'pi', 'codex', 'gemini'];

export function getEnabledAgentsForDevice(
  prefs: Pick<AppPrefs, 'enabledAgents' | 'enabledAgentsByDevice' | 'localEnabledAgents'> | undefined,
  deviceId?: string,
): string[] {
  if (!prefs) return DEFAULT_ENABLED_AGENTS;
  if (deviceId === LOCAL_HOST_ID && Array.isArray(prefs.localEnabledAgents) && prefs.localEnabledAgents.length) {
    return prefs.localEnabledAgents;
  }
  if (deviceId && prefs.enabledAgentsByDevice?.[deviceId]?.length) {
    return prefs.enabledAgentsByDevice[deviceId];
  }
  return prefs.enabledAgents?.length ? prefs.enabledAgents : DEFAULT_ENABLED_AGENTS;
}
