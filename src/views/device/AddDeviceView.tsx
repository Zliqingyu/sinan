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
  onCopy: (text: string, msg?: string) => void;
  onRefreshPairingCode: (opts?: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean; permanent?: boolean }) => void;
}

type CodeKind = 'temp' | 'day' | 'long' | 'custom';

export const AddDeviceView: React.FC<AddDeviceViewProps> = ({
  lang,
  pairing,
  onBack,
  onOpenHosts,
  onCopy,
  onRefreshPairingCode,
}) => {
  const en = lang === 'en';
  const [codeSheet, setCodeSheet] = useState(false);
  const [customHours, setCustomHours] = useState('12');
  const card = 'rounded-2xl border p-4 space-y-3';
  const cardStyle = { background: 'var(--raised)', borderColor: 'var(--divider)' };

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
            <div className="text-[15px] font-semibold" style={{ color: 'var(--fg)' }}>
              {en ? 'SSH-reachable computers appear automatically' : '能 SSH 到的电脑会自动出现'}
            </div>
            <div className="text-[12.5px] leading-5" style={{ color: 'var(--fg-2)' }}>
              {en
                ? 'Same LAN or Tailscale, and ssh <host> works.'
                : '同一个局域网或 Tailscale，并且 ssh <主机> 能登录。'}
            </div>
            <button
              type="button"
              onClick={onOpenHosts}
              className="min-h-[40px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {en ? 'Open Hosts' : '打开 Hosts'}
            </button>
          </div>

          <div className={card} style={cardStyle}>
            <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
              {en ? 'Pairing code' : '配对码'}
            </div>
            <button
              type="button"
              onClick={() => setCodeSheet(true)}
              className="w-full min-h-[56px] rounded-xl border border-dashed flex items-center justify-between px-4 cursor-pointer"
              style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}
            >
              <span className="font-mono-tabular text-[20px] font-bold tracking-wider" style={{ color: 'var(--fg)' }}>
                {pairing?.code || '—'}
              </span>
              <span className="text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                {pairing?.ttl || (en ? 'Click to choose' : '点击选择')}
              </span>
            </button>
            <div className="text-[11.5px] leading-5" style={{ color: 'var(--fg-3)' }}>
              {en
                ? 'For a computer that cannot be reached by SSH: enter this code in its Sinan agent.'
                : 'SSH 到不了的电脑：在这个码选择有效期，然后在它的 Sinan Agent 里填入。'}
            </div>
            {pairing && (
              <button
                type="button"
                onClick={() => onCopy(pairing.code, en ? 'Pairing code copied' : '配对码已复制')}
                className="min-h-[36px] px-3 rounded-xl border text-[12px] inline-flex items-center gap-1.5 cursor-pointer self-start"
                style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                <Copy className="w-3.5 h-3.5" />
                {en ? 'Copy code' : '复制配对码'}
              </button>
            )}
          </div>
        </div>
      </div>

      <BottomSheet
        open={codeSheet}
        title={en ? 'Pairing code' : '配对码'}
        lang={lang}
        onClose={() => setCodeSheet(false)}
      >
        <div className="space-y-2.5 pb-2">
          <div className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Choose a validity, a new code is generated.' : '选择有效期，会生成一个新码。'}
          </div>
          {(
            [
              ['temp', en ? 'Temporary · 30 min · single use' : '临时码 · 30 分钟 · 仅一次'],
              ['day', en ? 'One day' : '一日码 · 24 小时'],
              ['long', en ? 'Long-term · permanent' : '长期码 · 永久'],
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
              {en ? 'Custom' : '自定义时间码'}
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
