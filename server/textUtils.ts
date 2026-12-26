import type { ChatAttachment } from '../src/types/sinan.ts';

export function modelContextTokens(modelId: string, override?: number): number {
  if (override && override > 0) return Math.floor(override);
  const id = (modelId || '').toLowerCase();
  if (id.includes('gemini')) return 1_000_000;
  if (id.includes('gpt-6') || id.includes('gpt-5.6') || id.includes('-1m')) return 1_000_000;
  if (id.includes('claude')) return 200_000;
  if (id.includes('gpt-5')) return 400_000;
  if (id.includes('glm-5')) return 200_000;
  if (id.includes('glm')) return 128_000;
  if (id.includes('deepseek')) return 128_000;
  if (id.includes('qwen')) return 128_000;
  return 128_000;
}

export function estimateTokens(text: string): number {
  // CJK 约 1 字 1 token，其余约 4 字 1 token
  const cjk = (text.match(/[㐀-鿿　-〿＀-￯]/g) || []).length;
  const rest = text.length - cjk;
  return Math.max(0, Math.round(cjk + rest / 4));
}

export function parseImageAttachments(attachments: ChatAttachment[]): { mime: string; data: string }[] {
  const out: { mime: string; data: string }[] = [];
  for (const a of attachments) {
    if (a.kind !== 'image' || !a.previewUrl) continue;
    const m = a.previewUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (m) out.push({ mime: m[1], data: m[2] });
  }
  return out.slice(0, 4); // shortcut: max 4 images per turn, raise if users hit it
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
