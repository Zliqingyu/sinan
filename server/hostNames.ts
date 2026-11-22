/** "example-host.local." -> "example-host"；用于把 agent hostname 和 SSH 条目对上。 */
export function normalizeHostName(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\.local$/, '')
    .split('.')[0]
    .replace(/[^a-z0-9-]/g, '');
}

/** 稳定的设备 id 片段；首尾的符号会被去掉。 */
export function deviceSlug(name: string): string {
  return (
    String(name || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'host'
  );
}
