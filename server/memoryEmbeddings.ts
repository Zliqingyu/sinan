import fs from 'node:fs';
import path from 'node:path';
import { countMemoryVectors, listMemoryVectors, replaceMemoryVectors } from './db.ts';
import { getKv, setKv } from './db.ts';
import { getProviderInternal, listProvidersMasked } from './db.ts';

export interface EmbeddingConfig {
  providerId: string;
  modelId: string;
  updatedAt?: string;
}

export interface SemanticHit {
  file: string;
  line: number;
  text: string;
  score: number;
}

const CONFIG_KEY = 'memoryEmbeddingConfig';
const DEFAULT_MODEL = 'text-embedding-3-small';
const BATCH = 64;

export function getEmbeddingConfig(): EmbeddingConfig | null {
  const cfg = getKv<EmbeddingConfig>(CONFIG_KEY);
  if (!cfg || !cfg.providerId) return null;
  return cfg;
}

/**
 * 解析出真正要用的向量化目标。
 * 默认（providerId = 'auto' 或没配置）就跟着聊天用的那家 API 走——
 * 用户只填一次 key，不该为了记忆检索再配一遍。
 */
export interface ResolvedEmbedding {
  providerId: string;
  providerName: string;
  modelId: string;
  auto: boolean;
}

function defaultEmbeddingModel(baseUrl: string): string {
  const url = baseUrl.toLowerCase();
  if (url.includes('googleapis') || url.includes('generativelanguage')) return 'text-embedding-004';
  if (url.includes('bigmodel') || url.includes('z.ai')) return 'embedding-3';
  if (url.includes('dashscope')) return 'text-embedding-v3';
  if (url.includes('siliconflow')) return 'BAAI/bge-m3';
  return DEFAULT_MODEL;
}

export function resolveEmbeddingConfig(): ResolvedEmbedding | null {
  const cfg = getEmbeddingConfig();
  if (cfg && cfg.providerId !== 'auto') {
    const provider = getProviderInternal(cfg.providerId);
    return {
      providerId: cfg.providerId,
      providerName: provider?.name || cfg.providerId,
      modelId: cfg.modelId || DEFAULT_MODEL,
      auto: false,
    };
  }
  // 自动：优先能走 OpenAI 兼容 /embeddings 的那家
  const usable = listProvidersMasked().filter((p) => p.enabled && p.hasKey);
  const pick =
    usable.find((p) => p.protocol === 'openai-chat') ||
    usable.find((p) => p.protocol === 'openai-responses');
  if (!pick) return null;
  return {
    providerId: pick.id,
    providerName: pick.name,
    modelId: cfg?.modelId?.trim() || defaultEmbeddingModel(pick.baseUrl),
    auto: true,
  };
}

export function setEmbeddingConfig(providerId: string, modelId: string): EmbeddingConfig {
  const cfg: EmbeddingConfig = {
    providerId,
    modelId: modelId.trim() || DEFAULT_MODEL,
    updatedAt: new Date().toISOString(),
  };
  setKv(CONFIG_KEY, cfg);
  return cfg;
}

export function embeddingStatus(): {
  config: EmbeddingConfig | null;
  resolved: ResolvedEmbedding | null;
  indexed: number;
} {
  return { config: getEmbeddingConfig(), resolved: resolveEmbeddingConfig(), indexed: countMemoryVectors() };
}

function embeddingsUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  return /\/(v1|v4)$/.test(base) ? `${base}/embeddings` : `${base}/v1/embeddings`;
}

async function embedBatch(
  providerId: string,
  modelId: string,
  inputs: string[],
): Promise<number[][]> {
  const provider = getProviderInternal(providerId);
  if (!provider || !provider.apiKey.trim()) throw new Error('Embedding provider missing or has no key');
  // 用户自己填的 provider 地址（可能指向本机 Ollama 之类），只校验协议，不做私网拦截
  const parsedBase = new URL(provider.baseUrl);
  if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
    throw new Error('Unsupported embedding base URL');
  }
  const url = embeddingsUrl(parsedBase.toString());
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({ model: modelId, input: inputs }),
    signal: AbortSignal.timeout(30000),
  });
  if (!resp.ok) throw new Error(`Embeddings HTTP ${resp.status}`);
  const data = (await resp.json()) as { data?: { embedding?: number[] }[] };
  const vectors = (data.data || []).map((d) => d.embedding || []);
  if (vectors.length !== inputs.length) throw new Error('Embeddings response size mismatch');
  return vectors;
}

/** Walk Brain/ and MemoryPack/ for markdown, one vector per meaningful line. */
function collectChunks(home: string): Array<{ file: string; line: number; text: string }> {
  const out: Array<{ file: string; line: number; text: string }> = [];
  const roots = ['Brain', 'MemoryPack'];
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.name.endsWith('.md')) continue;
      let text: string;
      try {
        text = fs.readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      const rel = path.relative(home, full).replace(/\\/g, '/');
      text.split(/\r?\n/).forEach((raw, idx) => {
        const line = raw.trim();
        if (line.length < 8) return;
        if (line.startsWith('#')) return;
        out.push({ file: rel, line: idx + 1, text: line.slice(0, 500) });
      });
    }
  };
  for (const root of roots) walk(path.join(home, root));
  return out;
}

export async function buildMemoryIndex(home: string): Promise<{ indexed: number }> {
  const cfg = resolveEmbeddingConfig();
  if (!cfg) throw new Error('先配置一个可用的模型 API（语义检索复用聊天的 key）');
  const chunks = collectChunks(home);
  if (!chunks.length) {
    replaceMemoryVectors([]);
    return { indexed: 0 };
  }
  const rows: Array<{ path: string; line: number; text: string; vec: Buffer }> = [];
  for (let i = 0; i < chunks.length; i += BATCH) {
    const batch = chunks.slice(i, i + BATCH);
    const vectors = await embedBatch(cfg.providerId, cfg.modelId, batch.map((c) => c.text));
    batch.forEach((chunk, j) => {
      const vec = vectors[j];
      if (vec && vec.length) {
        rows.push({
          path: chunk.file,
          line: chunk.line,
          text: chunk.text,
          vec: Buffer.from(new Float32Array(vec).buffer),
        });
      }
    });
  }
  replaceMemoryVectors(rows);
  return { indexed: rows.length };
}

function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

export async function semanticRecall(query: string, limit = 6): Promise<SemanticHit[]> {
  const cfg = resolveEmbeddingConfig();
  if (!cfg) return [];
  const rows = listMemoryVectors();
  if (!rows.length) return [];
  const [queryVec] = await embedBatch(cfg.providerId, cfg.modelId, [query]);
  if (!queryVec || !queryVec.length) return [];
  const q = new Float32Array(queryVec);
  const scored = rows.map((row) => ({
    file: row.path,
    line: row.line,
    text: row.text,
    score: cosine(q, new Float32Array(row.vec.buffer, row.vec.byteOffset, row.vec.byteLength / 4)),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).filter((h) => h.score > 0.15);
}
