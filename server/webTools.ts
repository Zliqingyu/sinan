import type { WebSource } from '../src/types/sinan.ts';
import { assertSafeExternalUrl } from './crypto.ts';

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

export async function fetchWebPageText(rawUrl: string): Promise<{
  url: string;
  title: string;
  text: string;
}> {
  const safeUrl = await assertSafeExternalUrl(rawUrl.trim());
  const resp = await fetch(safeUrl.toString(), {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; SinanCompanion/1.0)',
      Accept: 'text/html, text/plain, application/json',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} while fetching page`);
  }
  const ctype = resp.headers.get('content-type') || '';
  const raw = (await resp.text()).slice(0, 512 * 1024);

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
