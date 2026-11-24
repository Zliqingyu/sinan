import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import type { ApiProviderConfig, WebSource } from '../src/types/sinan.ts';
import { assertSafeExternalUrl, VALIDATED_ADDRESS } from './crypto.ts';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function normalizeSearchUrl(rawHref: string): string | null {
  try {
    let href = decodeHtmlEntities(rawHref.trim());
    if (href.startsWith('//')) href = `https:${href}`;
    if (href.includes('duckduckgo.com/l/?') || href.startsWith('/l/?')) {
      const parsed = new URL(href.startsWith('/') ? `https://duckduckgo.com${href}` : href);
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) href = uddg;
    }
    const u = new URL(href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export async function searchInternet(query: string, limit = 5): Promise<WebSource[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const cap = Math.max(1, Math.min(8, limit));

  const results: WebSource[] = [];

  // 1. DuckDuckGo HTML endpoint (no API key required)
  try {
    const target = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleanQuery)}`;
    await assertSafeExternalUrl(target);
    const resp = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SinanCompanion/1.0)',
        Accept: 'text/html',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (resp.ok) {
      const html = await resp.text();
      const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      const snipRe = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

      const links: Array<{ url: string; title: string }> = [];
      let m: RegExpExecArray | null;
      while ((m = linkRe.exec(html)) !== null && links.length < cap) {
        const normalized = normalizeSearchUrl(m[1]);
        const title = stripTags(m[2]);
        if (normalized && title) {
          links.push({ url: normalized, title });
        }
      }

      const snippets: string[] = [];
      while ((m = snipRe.exec(html)) !== null && snippets.length < cap) {
        snippets.push(stripTags(m[1] || m[2] || ''));
      }

      links.forEach((item, idx) => {
        results.push({
          title: item.title,
          url: item.url,
          snippet: snippets[idx] || undefined,
        });
      });
    }
  } catch {
    // fallback below
  }

  // 2. Fallback to DuckDuckGo Instant Answer API if HTML returned empty
  if (results.length === 0) {
    try {
      const apiUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`;
      await assertSafeExternalUrl(apiUrl);
      const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(7000) });
      if (resp.ok) {
        const data = (await resp.json()) as {
          AbstractText?: string;
          AbstractURL?: string;
          Heading?: string;
          RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
        };
        if (data.AbstractURL && data.AbstractText) {
          const valid = normalizeSearchUrl(data.AbstractURL);
          if (valid) {
            results.push({
              title: data.Heading || cleanQuery,
              url: valid,
              snippet: data.AbstractText.slice(0, 320),
            });
          }
        }
        for (const topic of data.RelatedTopics || []) {
          if (results.length >= cap) break;
          if (topic.FirstURL && topic.Text) {
            const valid = normalizeSearchUrl(topic.FirstURL);
            if (valid) {
              results.push({
                title: topic.Text.split(' - ')[0].slice(0, 80),
                url: valid,
                snippet: topic.Text.slice(0, 260),
              });
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return results.slice(0, cap);
}

const MAX_PAGE_BYTES = 512 * 1024;

async function readLimited(resp: Response, max: number): Promise<string> {
  const body = resp.body;
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < max) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const take = value.subarray(0, max - total);
      chunks.push(take);
      total += take.length;
      if (total >= max) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

// global fetch 会重新解析域名；用校验过的 IP 直接连接，TLS SNI/Host 仍用原域名
async function fetchPinnedUrl(url: URL, init: RequestInit): Promise<Response> {
  const address = (url as URL & { [VALIDATED_ADDRESS]?: string })[VALIDATED_ADDRESS];
  if (!address || !net.isIP(address)) return fetch(url.toString(), init);
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        ...init,
        servername: url.hostname,
        lookup: (_hostname, options, cb) => {
          const entry = { address, family: net.isIPv6(address) ? 6 : 4 };
          if (options.all) (cb as (err: null, entries: typeof entry[]) => void)(null, [entry]);
          else (cb as (err: null, ip: string, family: number) => void)(null, address, entry.family);
        },
      } as http.RequestOptions,
      (res) => {
        resolve(
          new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>, {
            status: res.statusCode ?? 0,
            headers: res.headers as unknown as HeadersInit,
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

export async function fetchWebPageText(rawUrl: string, lookup: typeof dns.lookup = dns.lookup): Promise<{
  url: string;
  title: string;
  text: string;
}> {
  let safeUrl = await assertSafeExternalUrl(rawUrl.trim(), lookup);
  const signal = AbortSignal.timeout(10000);
  let resp: Response | null = null;
  // 手动跟随重定向：每一跳都重新做 SSRF 校验，默认 follow 会绕过初始检查
  for (let hop = 0; hop < 4; hop++) {
    resp = await fetchPinnedUrl(safeUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SinanCompanion/1.0)',
        Accept: 'text/html, text/plain, application/json',
      },
      redirect: 'manual',
      signal,
    });
    if (![301, 302, 303, 307, 308].includes(resp.status)) break;
    const location = resp.headers.get('location');
    if (!location) throw new Error('Redirect without Location');
    safeUrl = await assertSafeExternalUrl(new URL(location, safeUrl).toString(), lookup);
    resp = null;
  }
  if (!resp) throw new Error('Too many redirects');
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} while fetching page`);
  }
  const ctype = resp.headers.get('content-type') || '';
  const raw = await readLimited(resp, MAX_PAGE_BYTES);

  if (ctype.includes('application/json') || ctype.includes('text/plain') || ctype.includes('text/markdown')) {
    return {
      url: safeUrl.toString(),
      title: safeUrl.hostname,
      text: raw.slice(0, 7500),
    };
  }

  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : safeUrl.hostname;
  const plain = stripTags(raw).slice(0, 7500);
  return {
    url: safeUrl.toString(),
    title,
    text: plain,
  };
}

// ── 用用户自己的 API key 做联网搜索 (Gemini grounding / Anthropic web_search) ──
// 不支持自带搜索的协议返回空数组, 由调用方回退到 DuckDuckGo。

function providerBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '').replace(/\/(v1beta|v1)$/, '');
}

export async function searchWithProvider(
  provider: ApiProviderConfig,
  modelId: string,
  query: string,
  limit = 5,
): Promise<WebSource[]> {
  const key = provider.apiKey.trim();
  if (!key || !query.trim()) return [];
  try {
    if (provider.protocol === 'gemini-native') {
      return await geminiGroundedSearch(providerBase(provider.baseUrl), key, modelId, query, limit);
    }
    if (provider.protocol === 'anthropic-messages') {
      return await anthropicWebSearch(providerBase(provider.baseUrl), key, modelId, query, limit);
    }
  } catch {
    // 任何失败都静默回退, 不打断对话
  }
  return [];
}

async function geminiGroundedSearch(
  base: string,
  key: string,
  modelId: string,
  query: string,
  limit: number,
): Promise<WebSource[]> {
  const url = `${base}/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: query }] }],
      tools: [{ google_search: {} }],
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    candidates?: { groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
  };
  const chunks = data.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const out: WebSource[] = [];
  for (const c of chunks) {
    const web = c.web;
    if (!web?.uri || out.some((s) => s.url === web.uri)) continue;
    out.push({ title: web.title || web.uri, url: web.uri });
    if (out.length >= limit) break;
  }
  return out;
}

async function anthropicWebSearch(
  base: string,
  key: string,
  modelId: string,
  query: string,
  limit: number,
): Promise<WebSource[]> {
  const resp = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: modelId,
      max_tokens: 1024,
      messages: [{ role: 'user', content: query }],
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: Math.min(Math.max(limit, 1), 5) }],
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    content?: { type?: string; content?: { type?: string; url?: string; title?: string }[] }[];
  };
  const out: WebSource[] = [];
  for (const block of data.content ?? []) {
    if (block.type !== 'web_search_tool_result') continue;
    for (const r of block.content ?? []) {
      if (r.type !== 'web_search_result' || !r.url || out.some((s) => s.url === r.url)) continue;
      out.push({ title: r.title || r.url, url: r.url });
      if (out.length >= limit) break;
    }
  }
  return out;
}
