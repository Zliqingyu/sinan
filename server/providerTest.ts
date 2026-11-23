import type { ApiProviderConfig } from '../src/types/sinan.ts';
import { getProviderInternal, upsertProvider } from './db.ts';
import { assertSafeExternalUrl } from './crypto.ts';
import {
  anthropicAuthHeaders,
  gatewayBearer,
  gatewaySessionHeaders,
  normalizeBase,
} from './gateway.ts';

export async function testProviderConnection(
  provider: ApiProviderConfig,
  lang: 'zh' | 'en' = 'zh',
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const en = lang === 'en';
  const stored = getProviderInternal(provider.id);
  const apiKey = provider.apiKey?.trim() || stored?.apiKey || '';
  const baseUrl = normalizeBase(provider.baseUrl || stored?.baseUrl || '');

  if (!baseUrl) {
    return { ok: false, latencyMs: 0, message: en ? 'Missing Base URL' : '缺少 Base URL' };
  }
  if (!apiKey) {
    return {
      ok: false,
      latencyMs: 0,
      message: en ? 'Enter API key to run live check' : '请先填写 API Key 再执行连通测试',
    };
  }

  try {
    await assertSafeExternalUrl(baseUrl);
  } catch (err) {
    return {
      ok: false,
      latencyMs: 0,
      message: err instanceof Error ? err.message : 'Unsafe URL',
    };
  }

  const start = performance.now();
  try {
    let url = '';
    const headers: Record<string, string> = {};
    let method: 'GET' | 'POST' = 'GET';
    let body: string | undefined;

    if (provider.protocol === 'openai-chat' || provider.protocol === 'openai-responses') {
      url = `${baseUrl}/models`;
      headers.Authorization = `Bearer ${apiKey}`;
      Object.assign(headers, gatewaySessionHeaders(url));
    } else if (provider.protocol === 'anthropic-messages') {
      url = baseUrl.endsWith('/messages')
        ? baseUrl
        : baseUrl.endsWith('/v1')
          ? `${baseUrl}/messages`
          : `${baseUrl}/v1/messages`;
      method = 'POST';
      headers['Content-Type'] = 'application/json';
      Object.assign(headers, anthropicAuthHeaders(apiKey));
      Object.assign(headers, gatewaySessionHeaders(url));
      body = JSON.stringify({
        model: provider.models[0]?.id || 'claude-sonnet-4-5',
        max_tokens: 4,
        messages: [{ role: 'user', content: 'ping' }],
      });
    } else {
      // Gemini 没有稳定的 models 列表接口（自建网关常见 404），用一次 1 token 的生成请求探活
      const model = provider.models[0]?.id || 'gemini-2.5-flash';
      url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      method = 'POST';
      headers['Content-Type'] = 'application/json';
      Object.assign(headers, gatewayBearer(url, apiKey));
      Object.assign(headers, gatewaySessionHeaders(url));
      body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 1 } });
    }

    await assertSafeExternalUrl(url);
    const res = await fetch(url, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      upsertProvider({ id: provider.id, lastTested: `${latencyMs}ms`, lastTestOk: false });
      return {
        ok: false,
        latencyMs,
        message: `HTTP ${res.status} ${txt.slice(0, 120)}`.trim(),
      };
    }
    upsertProvider({ id: provider.id, lastTested: `${latencyMs}ms`, lastTestOk: true });
    return {
      ok: true,
      latencyMs,
      message: en ? `Connected · ${latencyMs}ms` : `连接成功 · ${latencyMs}ms`,
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - start);
    upsertProvider({ id: provider.id, lastTested: 'ERR', lastTestOk: false });
    return {
      ok: false,
      latencyMs,
      message: err instanceof Error ? err.message : en ? 'Connection failed' : '连接失败',
    };
  }
}
