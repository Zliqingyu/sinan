// 429/5xx/网络错误重试两次；不切换供应商（跨协议形状不同，留给以后）
export async function fetchUpstream(url: string, init: RequestInit, tries = 3): Promise<globalThis.Response> {
  let lastErr: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const resp = await fetch(url, init);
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
