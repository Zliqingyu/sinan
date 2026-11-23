const SECRET_KV_RE =
  /\b(password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|private[_-]?key)\b(\s*[=:]\s*)([^\s,;]+)/gi;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_KEY_RE =
  /(password|passwd|pwd|token|secret|api[_-]?key|authorization|cookie|private[_-]?key)/i;

export const MAX_SUMMARY = 500;
export const MAX_DETAIL_BYTES = 16 * 1024;
const MAX_STRING = 300;

/** 第二道防线：结构化白名单之外，再对可见文本做一次脱敏。 */
export function redactText(input: unknown, max = MAX_SUMMARY): string {
  let text = typeof input === 'string' ? input : String(input ?? '');
  text = text.replace(SECRET_KV_RE, (_m, key: string, sep: string) => `${key}${sep}***`);
  text = text.replace(BEARER_RE, (_m, scheme: string) => `${scheme} ***`);
  if (text.length > max) text = `${text.slice(0, Math.max(0, max - 1))}…`;
  return text;
}

function cleanValue(value: unknown): string | number | boolean | null | Array<string | number | boolean> {
  if (typeof value === 'string') return redactText(value, MAX_STRING);
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'boolean' || value === null) return value;
  if (Array.isArray(value)) {
    const out: Array<string | number | boolean> = [];
    for (const item of value.slice(0, 20)) {
      if (typeof item === 'string') out.push(redactText(item, MAX_STRING));
      else if (typeof item === 'number' && Number.isFinite(item)) out.push(item);
      else if (typeof item === 'boolean') out.push(item);
    }
    return out;
  }
  // 嵌套对象不进入 detail，避免绕过白名单
  return null;
}

/**
 * 第一道防线：只允许事件类型声明的字段；未知字段直接丢弃。
 * 值只接受标量/标量数组；字符串统一脱敏；总大小受 16KB 限制。
 */
export function filterDetail(
  detail: Record<string, unknown> | undefined,
  allowedFields: string[],
): Record<string, unknown> {
  if (!detail || typeof detail !== 'object') return {};
  const allowed = new Set(allowedFields);
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(detail)) {
    if (!allowed.has(key)) continue;
    if (SECRET_KEY_RE.test(key)) {
      out[key] = '***';
      continue;
    }
    const value = cleanValue(raw);
    if (value === null && raw !== null) continue;
    out[key] = value;
    if (Buffer.byteLength(JSON.stringify(out), 'utf8') > MAX_DETAIL_BYTES) {
      delete out[key];
      break;
    }
  }
  return out;
}
