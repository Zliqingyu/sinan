import type { ApiProtocol } from '../src/types/sinan.ts';
import { assertSafeExternalUrl } from './crypto.ts';

export interface ModelListInput {
  protocol: ApiProtocol;
  baseUrl: string;
  apiKey: string;
}

function trimBase(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

/**
 * Ask the provider for its model list.
 * Shape per protocol; failures bubble up so the UI can fall back to manual entry.
 */
export async function listProviderModels(input: ModelListInput): Promise<string[]> {
  const key = input.apiKey.trim();
  if (!key) throw new Error('缺少 API Key');
  const base = trimBase((await assertSafeExternalUrl(input.baseUrl)).toString());
  const signal = AbortSignal.timeout(15000);
  const clean = (v: string | undefined) => (v || '').replace(/^models\//, '').trim();

  if (input.protocol === 'gemini-native') {
    const root = base.replace(/\/(v1beta|v1)$/, '');
    const resp = await fetch(`${root}/v1beta/models?key=${encodeURIComponent(key)}`, { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as {
      models?: { name?: string; supportedGenerationMethods?: string[] }[];
    };
    return (data.models || [])
      .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => clean(m.name))
      .filter(Boolean);
  }

  if (input.protocol === 'anthropic-messages') {
    const root = base.replace(/\/v1$/, '');
    const auth: Record<string, string> = { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
    if (!key.startsWith('sk-ant-')) auth.authorization = `Bearer ${key}`;
    const resp = await fetch(`${root}/v1/models`, { headers: auth, signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { data?: { id?: string }[] };
    return (data.data || []).map((m) => clean(m.id)).filter(Boolean);
  }

  // OpenAI-compatible chat / responses
  const root = base.replace(/\/chat\/completions$/, '');
  const url = /\/(v1|v4)$/.test(root) ? `${root}/models` : `${root}/v1/models`;
  const resp = await fetch(url, { headers: { authorization: `Bearer ${key}` }, signal });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as { data?: { id?: string }[] };
  return (data.data || []).map((m) => clean(m.id)).filter(Boolean);
}
