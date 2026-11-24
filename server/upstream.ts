import { assertSafeExternalUrl } from './crypto.ts';

// 手动跟随重定向：每一跳都重新做 SSRF 校验，默认 follow 会绕过初始检查
async function fetchSafeRedirects(url: string, init: RequestInit): Promise<globalThis.Response> {
  let current = url;
  let currentInit: RequestInit = { ...init, redirect: 'manual' };
  for (let hop = 0; hop < 4; hop++) {
    const resp = await fetch(current, currentInit);
    if (![301, 302, 303, 307, 308].includes(resp.status)) return resp;
    const location = resp.headers.get('location');
    if (!location) throw new Error('Redirect without Location');
    current = (await assertSafeExternalUrl(new URL(location, current).toString())).toString();
    if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && currentInit.method === 'POST')) {
      currentInit = { ...currentInit, method: 'GET', body: undefined };
    }
  }
  throw new Error('Too many redirects');
}

// 429/5xx/网络错误重试两次；不切换供应商（跨协议形状不同，留给以后）
export async function fetchUpstream(url: string, init: RequestInit, tries = 3): Promise<globalThis.Response> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const resp = await fetchSafeRedirects(url, init);
      if ((resp.status === 429 || resp.status >= 500) && i < tries - 1) {
        await new Promise((r) => setTimeout(r, 400 * (i + 1)));
        continue;
      }
      return resp;
    } catch (err) {
      if (init.signal?.aborted) throw err;
      lastErr = err;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('upstream failed');
}
