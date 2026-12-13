import { tokenKey } from './apiClient';

export type PendingPair = {
  requestId: string;
  secret: string;
  code: string;
  name: string;
  createdAt: number;
};

const PENDING_TTL_MS = 10 * 60 * 1000;
const DEVICE_ID_KEY = 'sinan:device-id';

export function buildSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `sk_${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

export function buildSixDigitCode(): string {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return String(100000 + (value[0] % 900000));
}

export function getDeviceId(): string {
  try {
    const saved = localStorage.getItem(DEVICE_ID_KEY);
    if (saved) return saved;
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const id = `dev_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
    return id;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

export function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android 手机';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows 电脑';
  if (/Linux/i.test(ua)) return 'Linux 电脑';
  return '浏览器';
}

function storageKey(): string {
  return `${tokenKey()}:pending-pair`;
}

export function loadPendingPair(): PendingPair | null {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingPair;
    if (
      !parsed?.requestId ||
      !parsed?.secret ||
      !parsed?.code ||
      Date.now() - Number(parsed.createdAt || 0) > PENDING_TTL_MS
    ) {
      localStorage.removeItem(storageKey());
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePendingPair(pair: PendingPair) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(pair));
  } catch {
    // ignore storage errors
  }
}

export function clearPendingPair() {
  try {
    localStorage.removeItem(storageKey());
  } catch {
    // ignore storage errors
  }
}
