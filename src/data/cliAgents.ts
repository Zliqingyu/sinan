import type { AppPrefs } from '../types/sinan';

export interface CliAgentOption {
  id: string;
  name: string;
  /** 能安全地非交互跑（有 -p 之类的参数）；其余只支持浏览会话 */
  runnable?: boolean;
  /** 官方非交互安装命令（bin 与 id 相同） */
  install?: string;
}

export const LOCAL_HOST_ID = '__local__';

/** 有会话适配器的 CLI；设置里可以只保留常用的几个 */
export const CLI_AGENTS: CliAgentOption[] = [
  { id: 'claude', name: 'Claude Code', runnable: true, install: 'npm install -g @anthropic-ai/claude-code' },
  { id: 'pi', name: 'pi', runnable: true },
  { id: 'codex', name: 'Codex', runnable: true, install: 'npm install -g @openai/codex' },
  { id: 'gemini', name: 'Gemini CLI', runnable: true, install: 'npm install -g @google/gemini-cli' },
  { id: 'opencode', name: 'OpenCode', runnable: true, install: 'curl -fsSL https://opencode.ai/install | bash' },
  { id: 'grok', name: 'Grok Build', runnable: true },
  { id: 'kimi', name: 'Kimi Code', runnable: true },
  { id: 'copilot', name: 'Copilot CLI', runnable: true, install: 'npm install -g @github/copilot' },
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
