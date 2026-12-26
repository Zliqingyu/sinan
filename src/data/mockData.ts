import type { AgentDef, PromptPreset } from '../types/sinan';

export const INITIAL_AGENTS: AgentDef[] = [
  { id: 'claude', name: 'Claude Code', color: 'accent', short: 'CC' },
  { id: 'pi', name: 'pi', color: 'ok', short: 'pi' },
  { id: 'codex', name: 'Codex', color: 'run', short: 'CX' },
  { id: 'gemini', name: 'Gemini CLI', color: 'warn', short: 'G' },
];

export const QUICK_PROMPTS = ['查看状态', '运行测试', '总结改动'];

export const INITIAL_PRESETS: PromptPreset[] = [
  { id: 'general', name: '默认', prompt: '回答直接、精炼、结构清晰。' },
  { id: 'code-review', name: '代码审查', prompt: '排查边界条件、并发安全、错误处理和性能瓶颈。' },
  { id: 'ops-debug', name: '排障', prompt: '给出排查命令、判据与下一步操作。' },
];
