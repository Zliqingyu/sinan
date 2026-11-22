import React from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Lang } from '../i18n/translations';
import type { DeviceChannel, DeviceStatus, SessionStatus } from '../types/sinan';

export const CH_LABEL: Record<string, string> = {
  LAN: '局域网',
  Tunnel: '隧道 / 内网穿透',
  Tailscale: 'Tailscale',
  公网: '公网',
  Relay: '中继',
  SSH: 'SSH',
  离线: '离线',
};

export function channelBadgeStyle(ch: DeviceChannel | string): { bg: string; fg: string } {
  if (ch === 'LAN' || ch === 'Tunnel' || ch === 'Tailscale' || ch === 'direct' || ch === 'mesh') return { bg: 'var(--ok-weak)', fg: 'var(--ok)' };
  if (ch === '公网' || ch === 'Relay' || ch === 'reverse') return { bg: 'var(--warn-weak)', fg: 'var(--warn)' };
  if (ch === 'SSH') return { bg: 'var(--accent-weak)', fg: 'var(--accent)' };
  return { bg: 'var(--offline-weak)', fg: 'var(--offline)' };
}

export function sessionStatusMeta(status: SessionStatus): { text: string; bg: string; fg: string } {
  switch (status) {
    case 'running':
      return { text: '运行中', bg: 'var(--running-weak)', fg: 'var(--running)' };
    case 'waiting':
      return { text: '等待确认', bg: 'var(--warn-weak)', fg: 'var(--warn)' };
    case 'stopped':
      return { text: '已停止', bg: 'var(--offline-weak)', fg: 'var(--offline)' };
    case 'error':
      return { text: '错误', bg: 'var(--err-weak)', fg: 'var(--err)' };
    default:
      return { text: '空闲', bg: 'var(--input)', fg: 'var(--fg-2)' };
  }
}

export const AppHeader: React.FC<{
  title: React.ReactNode;
  sub?: React.ReactNode;
  mono?: boolean;
  lang?: Lang;
  onBack?: () => void;
  right?: React.ReactNode;
}> = ({ title, sub, mono, lang = 'zh', onBack, right }) => (
  <header
    className="flex items-center gap-1.5 min-h-[52px] px-2 shrink-0 border-b"
    style={{ background: 'var(--bg)', borderColor: 'var(--divider)' }}
  >
    {onBack && (
      <button
        type="button"
        onClick={onBack}
        aria-label={lang === 'en' ? 'Back' : '返回'}
        className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-xl active:scale-95 transition-transform cursor-pointer"
        style={{ color: 'var(--fg-2)' }}
      >
        <ArrowLeft className="w-[21px] h-[21px]" />
      </button>
    )}
    <div className={`flex-1 min-w-0 ${onBack ? '' : 'pl-2'}`}>
      <div
        className={`text-[17px] font-semibold tracking-tight truncate ${mono ? 'font-mono-tabular' : ''}`}
        style={{ color: 'var(--fg)' }}
      >
        {title}
      </div>
      {sub && (
        <div className="text-[12px] truncate font-mono-tabular mt-0.5" style={{ color: 'var(--fg-2)' }}>
          {sub}
        </div>
      )}
    </div>
    {right && <div className="flex items-center gap-1 shrink-0">{right}</div>}
  </header>
);

export const SignalBars: React.FC<{ status: DeviceStatus; latency: number | null; lang?: Lang }> = ({
  status,
  latency,
  lang = 'zh',
}) => {
  const lvl = status === 'offline' ? 0 : latency !== null && latency <= 30 ? 3 : latency !== null && latency <= 120 ? 2 : 1;
  const colorFor = (barIdx: number) => {
    if (lvl === 0) return 'var(--divider)';
    if (lvl === 1) return barIdx === 1 ? 'var(--warn)' : 'var(--divider)';
    if (lvl === 2) return barIdx <= 2 ? 'var(--ok)' : 'var(--divider)';
    return 'var(--ok)';
  };
  return (
    <span
      className="inline-flex items-end gap-[2px] h-[14px] shrink-0"
      role="img"
      aria-label={lang === 'en' ? `Signal ${lvl}/3` : `信号 ${lvl}/3`}
    >
      <i className="w-[4px] h-[5px] rounded-[1.5px]" style={{ background: colorFor(1) }} />
      <i className="w-[4px] h-[9px] rounded-[1.5px]" style={{ background: colorFor(2) }} />
      <i className="w-[4px] h-[13px] rounded-[1.5px]" style={{ background: colorFor(3) }} />
    </span>
  );
};

export const HeartbeatStrip: React.FC<{ values: number[]; tall?: boolean; lang?: Lang }> = ({
  values,
  tall,
  lang = 'zh',
}) => (
  <div
    className="flex gap-[2px] w-full items-stretch"
    style={{ height: tall ? '20px' : '4px' }}
    role="img"
    aria-label={lang === 'en' ? '24h heartbeat' : '24 小时心跳'}
  >
    {values.map((v, i) => (
      <i
        key={i}
        className="flex-1 min-w-0 rounded-[2px]"
        style={{
          background: v === 2 ? 'var(--ok)' : v === 1 ? 'var(--warn)' : 'var(--divider)',
          opacity: v === 2 ? 0.82 : 1,
        }}
      />
    ))}
  </div>
);

export const ToggleSwitch: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (next: boolean) => void;
}> = ({ checked, disabled, label, onChange }) => (
  <label className={`relative inline-block w-[48px] h-[28px] shrink-0 ${disabled ? 'opacity-40' : 'cursor-pointer'}`}>
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      aria-label={label}
      className="peer sr-only"
    />
    <span
      className="absolute inset-0 rounded-full transition-colors duration-200"
      style={{ background: checked ? 'var(--ok)' : 'var(--offline)', opacity: checked ? 0.92 : 0.52 }}
    />
    <span
      className="absolute top-[2px] left-[2px] w-6 h-6 rounded-full transition-transform duration-200 shadow-sm"
      style={{
        background: 'var(--knob)',
        transform: checked ? 'translateX(20px)' : 'translateX(0)',
      }}
    />
  </label>
);
