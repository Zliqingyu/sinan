import React from 'react';
import { AppHeader } from '../../components/UiPrimitives';
import type { Lang } from '../../i18n/translations';

export interface AddDeviceViewProps {
  lang: Lang;
  onBack: () => void;
  onOpenHosts: () => void;
}

export const AddDeviceView: React.FC<AddDeviceViewProps> = ({ lang, onBack, onOpenHosts }) => {
  const en = lang === 'en';
  const card = 'rounded-2xl border p-4 space-y-3';
  const cardStyle = { background: 'var(--raised)', borderColor: 'var(--divider)' };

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
                ? 'Same LAN or Tailscale, and ssh <host> works. No code, no install.'
                : '同一个局域网或 Tailscale，并且 ssh <主机> 能登录。不用配对码，也不用安装东西。'}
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
              {en ? 'Not showing up?' : '没有出现？'}
            </div>
            <div className="text-[12.5px] leading-5" style={{ color: 'var(--fg-2)' }}>
              {en
                ? 'Add the SSH host manually in Vault → Hosts. For remote machines, put both sides on Tailscale first.'
                : '在 设置 → Vault → Hosts 手动加 SSH 主机。跨网络时先把两台机器放进同一个 Tailscale。'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
