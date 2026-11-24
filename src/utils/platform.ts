import { useEffect, useState } from 'react';

export type ClientPlatform = 'mobile' | 'pc';

export function isMobileClient(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    __TAURI_INTERNALS__?: unknown;
    __TAURI__?: unknown;
  };
  if (w.Capacitor?.isNativePlatform?.()) return true;
  if (w.__TAURI_INTERNALS__ || w.__TAURI__) return false;
  if (typeof navigator !== 'undefined' && /electron/i.test(navigator.userAgent)) return false;
  if (typeof navigator !== 'undefined' && /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)) return true;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches) return true;
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth < 768;
}

/** 原生 App（Capacitor）里 WebView 没有下载器，得走系统 DownloadManager */
export function isDesktopApp(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /electron/i.test(navigator.userAgent);
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  return Boolean(w.Capacitor?.isNativePlatform?.());
}

export function getClientPlatform(): ClientPlatform {
  return isMobileClient() ? 'mobile' : 'pc';
}

export function useIsMobileClient(): boolean {
  const [mobile, setMobile] = useState<boolean>(() => isMobileClient());

  useEffect(() => {
    const update = () => setMobile(isMobileClient());
    update();
    const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 767px)') : null;
    mq?.addEventListener?.('change', update);
    window.addEventListener('resize', update);
    return () => {
      mq?.removeEventListener?.('change', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return mobile;
}
