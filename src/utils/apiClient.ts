import { getClientPlatform } from './platform';
import { scopedTokenKey } from './tokenScope';

let memoryToken = '';

// 打包成手机/桌面 App 时，界面不再和服务端同源，需要记住 hub 地址
export function getHubBase(): string {
  try {
    return (localStorage.getItem('sinan:hub') || '').replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setHubBase(url: string) {
  try {
    localStorage.setItem('sinan:hub', url.trim().replace(/\/+$/, ''));
  } catch {
    // ignore storage errors
  }
}

/** token 按 hub 源隔离，切到别的 hub 不会把 A 的凭据带给 B。 */
export function tokenKey(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return scopedTokenKey(getHubBase(), origin);
}

/**
 * 打包成 App（Capacitor / Tauri / file://）后界面不再与 hub 同源，
 * 必须先让用户填一次 hub 地址。
 */
export function needsHubSetup(): boolean {
  if (getHubBase()) return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    __TAURI_INTERNALS__?: unknown;
    __TAURI__?: unknown;
  };
  if (w.Capacitor?.isNativePlatform?.()) return true;
  if (w.__TAURI_INTERNALS__ || w.__TAURI__) return true;
  return window.location.protocol !== 'http:' && window.location.protocol !== 'https:';
}

export function normalizeHubUrl(input: string): string {
  let url = input.trim().replace(/\/+$/, '');
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  return url;
}

/** 探活：能读到 /api/auth/status 才算连对 hub。 */
export async function probeHub(input: string): Promise<{ ok: boolean; error?: string }> {
  const base = normalizeHubUrl(input);
  if (!base) return { ok: false, error: '请输入地址' };
  try {
    const res = await fetch(`${base}/api/auth/status`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { configured?: boolean };
    if (typeof data.configured !== 'boolean') return { ok: false, error: '这个地址不是司南 hub' };
    return { ok: true };
  } catch {
    return { ok: false, error: '连不上，检查地址和端口' };
  }
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${getHubBase()}${path}`;
}
let onUnauthHandler: (() => void) | null = null;

export function setAuthToken(token: string) {
  memoryToken = token;
}

export function getAuthToken(): string {
  return memoryToken;
}

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthHandler = fn;
}

function shouldAttachAuth(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return true;
  try {
    const target = new URL(url);
    const hub = getHubBase();
    if (hub && target.origin === new URL(hub).origin) return true;
    return target.origin === window.location.origin;
  } catch {
    return false;
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (memoryToken && shouldAttachAuth(apiUrl(url))) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!headers.has('X-Sinan-Platform')) {
    headers.set('X-Sinan-Platform', getClientPlatform());
  }
  if (init.body && !headers.has('Content-Type') && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(apiUrl(url), { ...init, headers });
  if (res.status === 401 && url !== '/api/auth/login' && url !== '/api/auth/claim') {
    memoryToken = '';
    onUnauthHandler?.();
    throw new Error('Unauthorized');
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // ignore json parse errors
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export function buildWsUrl(pathname: string): string {
  const hub = getHubBase();
  if (hub) {
    const u = new URL(hub);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}${pathname}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${pathname}`;
}

export function connectClientWs(onEvent: (evt: { type: string; payload: unknown }) => void): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closed || !memoryToken) return;
    ws = new WebSocket(buildWsUrl('/ws/client'));
    ws.onopen = () => {
      ws?.send(JSON.stringify({ type: 'auth', token: memoryToken }));
    };
    ws.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as { type?: string; payload?: unknown };
        if (parsed.type) {
          onEvent({ type: parsed.type, payload: parsed.payload });
        }
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      if (!closed && memoryToken) {
        retryTimer = window.setTimeout(connect, 2500);
      }
    };
  };

  connect();
  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    ws?.close();
  };
}

export function openSshSocket(deviceId: string, cols: number, rows: number): WebSocket {
  const ws = new WebSocket(buildWsUrl('/ws/ssh'));
  ws.addEventListener('open', () => {
    ws.send(JSON.stringify({ type: 'auth', token: memoryToken, deviceId, cols, rows }));
  });
  return ws;
}

/** 外部链接：Electron 会交给系统浏览器，浏览器按新标签页打开。 */
export function openExternal(url: string) {
  if (!/^https?:\/\//i.test(url)) return;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
