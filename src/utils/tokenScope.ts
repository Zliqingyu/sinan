/** token 按 hub 源隔离，切到别的 hub 不会把 A 的凭据带给 B。 */
export function scopedTokenKey(hubBase: string, origin: string): string {
  return `sinan:token:${hubBase || origin}`;
}
