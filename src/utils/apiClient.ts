let memoryToken = '';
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

export async function apiFetch<T = unknown>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (init.body && !headers.has('Content-Type') && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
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
