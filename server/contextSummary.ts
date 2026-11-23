import type { ApiProviderConfig, StandaloneMessage } from '../src/types/sinan.ts';
import { assertSafeExternalUrl } from './crypto.ts';
import { getProviderInternal } from './db.ts';
import { anthropicAuthHeaders, gatewayBearer, gatewaySessionHeaders, normalizeBase } from './gateway.ts';
import { estimateTokens } from './textUtils.ts';
import { fetchUpstream } from './upstream.ts';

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

async function providerText(
  provider: ApiProviderConfig,
  modelId: string,
  system: string,
  user: string,
): Promise<string> {
  const base = (await assertSafeExternalUrl(provider.baseUrl)).toString().replace(/\/+$/, '');
  if (provider.protocol === 'anthropic-messages') {
    const root = base.replace(/\/v1$/, '');
    const resp = await fetchUpstream(`${root}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...anthropicAuthHeaders(provider.apiKey),
      },
      body: JSON.stringify({
        model: modelId || 'claude-haiku-5-5',
        max_tokens: 2000,
        system,
        messages: [{ role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) return '';
    const data = (await resp.json()) as { content?: { type?: string; text?: string }[] };
    return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('').trim();
  }
  if (provider.protocol === 'gemini-native') {
    const root = base.replace(/\/(v1beta|v1)$/, '');
    const model = modelId || 'gemini-2.5-flash';
    const resp = await fetchUpstream(
      `${root}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(provider.apiKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!resp.ok) return '';
    const data = (await resp.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  }
  if (provider.protocol === 'openai-responses') {
    const root = /\/(v1|v4)$/.test(base) ? base : `${base}/v1`;
    const resp = await fetchUpstream(`${root}/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify({ model: modelId, instructions: system, input: user }),
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) return '';
    const data = (await resp.json()) as { output_text?: string };
    return (data.output_text || '').trim();
  }
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const resp = await fetchUpstream(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}` },
    body: JSON.stringify({
      model: modelId || 'deepseek-chat',
      temperature: 0.2,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) return '';
  const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
  return (data.choices?.[0]?.message?.content || '').trim();
}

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
