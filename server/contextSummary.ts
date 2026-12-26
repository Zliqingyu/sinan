import type { ApiProviderConfig, StandaloneMessage } from '../src/types/sinan.ts';
import { providerText } from './providerCall.ts';

const SUMMARY_PROMPT = `你在为一段对话做上下文压缩，输出结构化摘要，供另一个模型继续工作。只输出摘要本身。
## 目标
## 约束与偏好
## 已完成
## 关键决定（含理由）
## 重要事实（路径、命令、错误信息、数据）
## 待办
每节保持简短；保留精确的文件路径、命令和报错原文。`;

const SUMMARY_UPDATE_PROMPT = `${SUMMARY_PROMPT}

你会收到 <previous-summary> 和新的对话消息。把新信息合并进已有摘要：
- 保留旧摘要里的全部关键信息
- 已完成的事项移到「已完成」；新决定补进「关键决定」
- 不要丢掉仍未完成的待办`;

export async function summarizeForContext(
  provider: ApiProviderConfig,
  modelId: string,
  messages: StandaloneMessage[],
  previousSummary?: string,
): Promise<string> {
  const transcript = messages.map((m) => `${m.role}: ${m.content}`).join('\n').slice(-32000);
  const user = previousSummary
    ? `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n新消息：\n${transcript}`
    : transcript;
  return providerText(provider, modelId, previousSummary ? SUMMARY_UPDATE_PROMPT : SUMMARY_PROMPT, user);
}
