import { getHubBase, normalizeHubUrl, setAuthToken, setHubBase } from './apiClient';
import { isNativeApp } from './platform';

export interface SavedHub {
  url: string;
  name?: string;
}

const KEY = 'sinan:hubs';

/** 当前这台机器自带的 hub（桌面版/服务器版同源打开时）。手机 App 没有本地 hub。 */
export function localHubUrl(): string {
  if (isNativeApp()) return '';
  const proto = typeof window === 'undefined' ? '' : window.location.protocol;
  return proto === 'http:' || proto === 'https:' ? window.location.origin : '';
}

export function currentHubUrl(): string {
  return getHubBase() || localHubUrl();
}

export function loadHubs(): SavedHub[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x): x is SavedHub => Boolean(x && typeof x === 'object' && typeof (x as SavedHub).url === 'string'))
      .map((x) => ({ url: normalizeHubUrl(x.url), name: x.name?.trim() || undefined }))
      .filter((x) => x.url);
  } catch {
    return [];
  }
}

function persist(list: SavedHub[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

export function addHub(input: string, name?: string): SavedHub[] {
  const url = normalizeHubUrl(input);
  const list = loadHubs();
  if (!url) return list;
  const cleanName = name?.trim() || undefined;
  const existing = list.find((h) => h.url === url);
  if (existing) {
    if (cleanName && existing.name !== cleanName) existing.name = cleanName;
  } else {
    list.push({ url, name: cleanName });
  }
  persist(list);
  return list;
}

export function removeHub(url: string): SavedHub[] {
  const list = loadHubs().filter((h) => h.url !== url);
  persist(list);
  return list;
}

export function switchHub(url: string) {
  const target = normalizeHubUrl(url);
  if (!target) return;
  setAuthToken('');
  setHubBase(target === localHubUrl() ? '' : target);
  window.location.reload();
}

export function hubLabel(hub: SavedHub): string {
  if (hub.name) return hub.name;
  try {
    return new URL(hub.url).host;
  } catch {
    return hub.url;
  }
}
