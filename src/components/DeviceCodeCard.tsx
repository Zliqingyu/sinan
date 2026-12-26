import React, { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, RefreshCw } from 'lucide-react';
import { apiFetch, getHubBase } from '../utils/apiClient';

type DeviceIdentityInfo = {
  deviceCode: string;
  deviceCodeDisplay: string;
  verifyCode: string;
};

/**
 * 向日葵/ToDesk 式的本机识别码卡片。只在本机 hub 上显示，
 * 远程客户端登录后不展示也别刷新。
 */
export const DeviceCodeCard: React.FC<{
  en: boolean;
  onToast: (message: string, kind?: 'ok' | 'err' | 'warn') => void;
}> = ({ en, onToast }) => {
  const [identity, setIdentity] = useState<DeviceIdentityInfo | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ identity: DeviceIdentityInfo }>('/api/device-identity');
      setIdentity(res.identity);
    } catch {
      // 旧 hub 或未登录时保持隐藏
    }
  }, []);

  useEffect(() => {
    if (!getHubBase()) void load();
  }, [load]);

  if (getHubBase() || !identity) return null;

  const copy = (value: string, label: string) => {
    if (!navigator.clipboard) {
      onToast(en ? 'Clipboard unavailable' : '剪贴板不可用', 'err');
      return;
    }
    void navigator.clipboard.writeText(value).then(
      () => onToast(en ? `${label} copied` : `${label}已复制`, 'ok'),
      () => onToast(en ? 'Copy failed' : '复制失败', 'err'),
    );
  };

  const refresh = async () => {
    if (!window.confirm(en ? 'Refresh the verification code? Old codes stop working for new logins.' : '刷新验证码？旧验证码将无法再用于新登录。')) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ identity: DeviceIdentityInfo }>('/api/device-identity/refresh', {
        method: 'POST',
      });
      setIdentity(res.identity);
      onToast(en ? 'Verification code refreshed' : '验证码已刷新', 'ok');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="mx-3 md:mx-4 mt-2 rounded-xl border px-3 py-2 flex items-center gap-2 flex-wrap"
      style={{ borderColor: 'var(--divider)', background: 'var(--raised)' }}
    >
      <KeyRound className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
      <button
        type="button"
        onClick={() => copy(identity.deviceCode, en ? 'Device code' : '识别码')}
        className="flex items-baseline gap-1.5 cursor-pointer min-w-0"
        title={en ? 'Copy device code' : '复制识别码'}
      >
        <span className="text-[10px]" style={{ color: 'var(--fg-3)' }}>
          {en ? 'Device code' : '识别码'}
        </span>
        <span className="font-mono-tabular text-[14px] font-bold" style={{ color: 'var(--fg)' }}>
          {identity.deviceCodeDisplay}
        </span>
      </button>
      <button
        type="button"
        onClick={() => copy(identity.verifyCode, en ? 'Verification code' : '验证码')}
        className="flex items-baseline gap-1.5 cursor-pointer"
        title={en ? 'Copy verification code' : '复制验证码'}
      >
        <span className="text-[10px]" style={{ color: 'var(--fg-3)' }}>
          {en ? 'Code' : '验证码'}
        </span>
        <span className="font-mono-tabular text-[14px] font-bold tracking-[0.12em]" style={{ color: 'var(--accent)' }}>
          {identity.verifyCode}
        </span>
      </button>
      <button
        type="button"
        onClick={() => copy(`${identity.deviceCodeDisplay}\n${identity.verifyCode}`, en ? 'Both codes' : '两个码')}
        title={en ? 'Copy both codes' : '复制两个码'}
        className="w-7 h-7 grid place-items-center rounded-md cursor-pointer"
        style={{ background: 'var(--input)', color: 'var(--fg-2)' }}
      >
        <Copy className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void refresh()}
        title={en ? 'Refresh verification code' : '刷新验证码'}
        className="w-7 h-7 grid place-items-center rounded-md cursor-pointer disabled:opacity-40"
        style={{ background: 'var(--input)', color: 'var(--fg-2)' }}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
      </button>
      <span className="w-full text-[10px] leading-4" style={{ color: 'var(--fg-3)' }}>
        {en
          ? 'Login code for phone / browser to open this Sinan (not the pairing code for adding devices).'
          : '手机 / 浏览器登录本机 Sinan 的登录码（不是给另一台 Sinan 配对用的配对码）'}
      </span>
    </div>
  );
};
