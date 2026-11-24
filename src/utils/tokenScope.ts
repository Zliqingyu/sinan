/** token 按 hub 源隔离，切到别的 hub 不会把 A 的凭据带给 B。 */
export function scopedTokenKey(hubBase: string, origin: string): string {
  return `sinan:token:${hubBase || origin}`;
}

interface TokenStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 老版本只有一个全局 token 键；首次升级时搬到按 hub 隔离的键，避免被锁在登录页外。 */
export function migrateLegacyToken(store: TokenStore, key: string): string {
  const scoped = store.getItem(key) || '';
  if (scoped) return scoped;
  const legacy = store.getItem('sinan:token') || '';
  if (legacy) {
    store.setItem(key, legacy);
    store.removeItem('sinan:token');
  }
  return legacy;
}
