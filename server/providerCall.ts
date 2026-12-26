import type { ApiProviderConfig } from '../src/types/sinan.ts';
import { assertSafeExternalUrl } from './crypto.ts';
import { anthropicAuthHeaders } from './gateway.ts';
import { fetchUpstream } from './upstream.ts';

export interface ProviderTextOptions {
  maxTokens?: number;
  timeoutMs?: number;
  chatTimeoutMs?: number;
  /** Responses API 未指定模型时的默认值。 */
  responsesDefaultModel?: string;
  /** 非 2xx 时抛错（后台任务）而不是返回空串（可选摘要）。 */
  throwOnHttpError?: boolean;
  tries?: number;
}

function emptyOrThrow(status: number, throwOnHttpError: boolean): string {
  if (throwOnHttpError) throw new Error(`HTTP ${status}`);
  return '';
}

/**
 * 用用户自己配置的 provider 发一次单轮文本请求，覆盖
 * anthropic-messages / gemini-native / openai-responses / openai-chat 四种协议。
 */
export async function providerText(
  provider: ApiProviderConfig,
  modelId: string,
  system: string,
  user: string,
  opts: ProviderTextOptions = {},
): Promise<string> {
  const {
    maxTokens = 2000,
    timeoutMs = 30000,
    chatTimeoutMs = timeoutMs,
    responsesDefaultModel = '',
    throwOnHttpError = false,
    tries = 3,
  } = opts;
  const base = (await assertSafeExternalUrl(provider.baseUrl)).toString().replace(/\/+$/, '');
  const jsonHeaders = (auth: Record<string, string>): Record<string, string> => ({
    'content-type': 'application/json',
    ...auth,
  });

  if (provider.protocol === 'anthropic-messages') {
    const root = base.replace(/\/v1$/, '');
    const resp = await fetchUpstream(
      `${root}/v1/messages`,
      {
        method: 'POST',
        headers: jsonHeaders(anthropicAuthHeaders(provider.apiKey)),
        body: JSON.stringify({
          model: modelId || 'claude-haiku-5-5',
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
      tries,
    );
    if (!resp.ok) return emptyOrThrow(resp.status, throwOnHttpError);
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
        headers: jsonHeaders({}),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
      tries,
    );
    if (!resp.ok) return emptyOrThrow(resp.status, throwOnHttpError);
    const data = (await resp.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  }

  if (provider.protocol === 'openai-responses') {
    const root = /\/(v1|v4)$/.test(base) ? base : `${base}/v1`;
    const resp = await fetchUpstream(
      `${root}/responses`,
      {
        method: 'POST',
        headers: jsonHeaders({ authorization: `Bearer ${provider.apiKey}` }),
        body: JSON.stringify({
          model: modelId || responsesDefaultModel,
          instructions: system,
          input: user,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
      tries,
    );
    if (!resp.ok) return emptyOrThrow(resp.status, throwOnHttpError);
    const data = (await resp.json()) as { output_text?: string };
    return (data.output_text || '').trim();
  }

  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const resp = await fetchUpstream(
    url,
    {
      method: 'POST',
      headers: jsonHeaders({ Authorization: `Bearer ${provider.apiKey}` }),
      body: JSON.stringify({
        model: modelId || 'deepseek-chat',
        temperature: 0.2,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
      signal: AbortSignal.timeout(chatTimeoutMs),
    },
    tries,
  );
  if (!resp.ok) return emptyOrThrow(resp.status, throwOnHttpError);
  const data = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
  return (data.choices?.[0]?.message?.content || '').trim();
}
