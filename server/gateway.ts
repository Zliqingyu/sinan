// 第三方网关（opencode）额外的头：Bearer + 会话 id；官方端点不需要
export function gatewaySessionHeaders(url: string, sessionId?: string): Record<string, string> {
  if (!url.includes('opencode.ai')) return {};
  return { 'x-opencode-session': sessionId || crypto.randomUUID() };
}

export function gatewayBearer(url: string, apiKey: string): Record<string, string> {
  return url.includes('opencode.ai') ? { authorization: `Bearer ${apiKey}` } : {};
}

// 第三方 Anthropic 兼容网关（如 opencode）认 Authorization: Bearer；官方 Anthropic 只认 x-api-key
export function anthropicAuthHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
  };
  if (!apiKey.startsWith('sk-ant-')) headers.authorization = `Bearer ${apiKey}`;
  return headers;
}

export function normalizeBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}
