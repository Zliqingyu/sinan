import React, { useState } from 'react';
import { Copy } from 'lucide-react';
import { BottomSheet } from '../../components/ModalSheets';
import { AppHeader } from '../../components/UiPrimitives';
import type { Lang } from '../../i18n/translations';
import type { PairingInfo } from '../../types/sinan';

export interface AddDeviceViewProps {
  lang: Lang;
  pairing: PairingInfo | null;
  onBack: () => void;
  onOpenHosts: () => void;
  onConnectHub?: () => void;
  onCopy: (text: string, msg?: string) => void;
  onRefreshPairingCode: (opts?: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean; permanent?: boolean }) => void;
}

type CodeKind = 'temp' | 'day' | 'long' | 'custom';

export const AddDeviceView: React.FC<AddDeviceViewProps> = ({
  lang,
  pairing,
  onBack,
  onOpenHosts,
  onConnectHub,
  onCopy,
  onRefreshPairingCode,
}) => {
  const en = lang === 'en';
  const [codeSheet, setCodeSheet] = useState(false);
  const [customHours, setCustomHours] = useState('12');
  const card = 'rounded-2xl border p-4 space-y-3';
  const cardStyle = { background: 'var(--raised)', borderColor: 'var(--divider)' };

  const ttlLabel = (p: PairingInfo | null) => {
    if (!p) return en ? 'Choose' : '选择';
    if (p.ttl.includes('永久')) return en ? 'Permanent' : '永久';
    const m = p.ttl.match(/(\d+(?:\.\d+)?)\s*(分钟|小时|天)/);
    if (!m) return p.ttl;
    const unit = en
      ? ({ 分钟: 'm', 小时: 'h', 天: 'd' } as Record<string, string>)[m[2]]
      : m[2];
    return en ? `${m[1]}${unit}` : `${m[1]} ${unit}`;
  };

  const apply = (kind: CodeKind) => {
    if (kind === 'temp') onRefreshPairingCode({ ttlMinutes: 30, reusable: false });
    if (kind === 'day') onRefreshPairingCode({ ttlDays: 1, reusable: true });
    if (kind === 'long') onRefreshPairingCode({ permanent: true });
    if (kind === 'custom') {
      const hours = Math.max(1, Math.min(8760, Number(customHours) || 12));
      onRefreshPairingCode({ ttlMinutes: hours * 60, reusable: true });
    }
    setCodeSheet(false);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader title={en ? 'Add Device' : '添加设备'} lang={lang} onBack={onBack} />
      <div className="sn-scroll flex-1 px-4 md:px-6 py-4">
        <div className="max-w-xl mx-auto w-full space-y-3">
          <div className={card} style={cardStyle}>
            <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
              {en ? 'Pairing code' : '配对码'}
            </div>
            <button
              type="button"
              onClick={() => setCodeSheet(true)}
              className="w-full min-h-[56px] rounded-xl border border-dashed flex items-center justify-between gap-2 px-4 cursor-pointer"
              style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}
            >
              <span className="font-mono-tabular text-[20px] font-bold tracking-wider" style={{ color: 'var(--fg)' }}>
                {pairing?.code || '—'}
              </span>
              <span className="text-[11.5px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                {ttlLabel(pairing)}
              </span>
            </button>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Enter it in the other Sinan' : '在另一台 Sinan 里填入'}
              </span>
              {pairing && (
                <button
                  type="button"
                  onClick={() => onCopy(pairing.code, en ? 'Copied' : '已复制')}
                  className="min-h-[32px] px-3 rounded-lg border text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                >
                  <Copy className="w-3.5 h-3.5" />
                  {en ? 'Copy' : '复制'}
                </button>
              )}
            </div>
          </div>

          {onConnectHub && (
            <button
              type="button"
              onClick={onConnectHub}
              className="w-full min-h-[52px] px-4 rounded-2xl border flex items-center justify-between gap-2 text-left cursor-pointer"
              style={{ ...cardStyle, borderColor: 'var(--accent)' }}
            >
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'Connect to another Sinan' : '连接到另一台 Sinan'}
                </span>
                <span className="block text-[11px]" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Auto-discover hub, only enter the pairing code' : '自动发现 hub，只填配对码'}
                </span>
              </span>
              <span className="text-[12px] font-semibold shrink-0" style={{ color: 'var(--accent)' }}>
                {en ? 'Connect' : '连接'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenHosts}
            className="w-full min-h-[52px] px-4 rounded-2xl border flex items-center justify-between gap-2 text-left cursor-pointer"
            style={cardStyle}
          >
            <span className="text-[13.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'SSH hosts' : 'SSH 主机'}
            </span>
            <span className="text-[12px] font-semibold" style={{ color: 'var(--accent)' }}>
              {en ? 'Manage' : '管理'}
            </span>
          </button>

          <p className="text-[11.5px] leading-5 m-0 px-1" style={{ color: 'var(--fg-3)' }}>
            {en ? 'Desktop and server editions both include the agent.' : '桌面版、服务器版都内置 Agent。'}
          </p>
        </div>
      </div>

      <BottomSheet
        open={codeSheet}
        title={en ? 'Pairing code' : '配对码'}
        lang={lang}
        onClose={() => setCodeSheet(false)}
      >
        <div className="space-y-2.5 pb-2">
          {(
            [
              ['temp', en ? '30 min · single use' : '30 分钟 · 仅一次'],
              ['day', en ? '1 day' : '1 天'],
              ['long', en ? 'Permanent' : '永久'],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              onClick={() => apply(kind)}
              className="w-full min-h-[42px] px-3 rounded-xl border text-[13px] text-left cursor-pointer"
              style={{ borderColor: 'var(--divider)', background: 'var(--input)', color: 'var(--fg)' }}
            >
              {label}
            </button>
          ))}
          <div className="rounded-xl border p-3 space-y-2" style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}>
            <div className="text-[13px]" style={{ color: 'var(--fg)' }}>
              {en ? 'Custom' : '自定义'}
            </div>
            <div className="flex items-center gap-2">
              <input
                value={customHours}
                onChange={(e) => setCustomHours(e.target.value.replace(/\D/g, '').slice(0, 4))}
                inputMode="numeric"
                className="w-24 min-h-[36px] px-3 rounded-lg border font-mono-tabular text-[13px] outline-none"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <span className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
                {en ? 'hours' : '小时'}
              </span>
              <button
                type="button"
                onClick={() => apply('custom')}
                className="ml-auto min-h-[36px] px-3 rounded-lg text-[12.5px] font-semibold cursor-pointer"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                {en ? 'Generate' : '生成'}
              </button>
            </div>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
};
