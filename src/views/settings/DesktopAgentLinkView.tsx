import React, { useEffect, useState } from 'react';
import { AppHeader } from '../../components/UiPrimitives';
import type { Lang } from '../../i18n/translations';
import { apiFetch } from '../../utils/apiClient';

interface AgentStatus {
  available: boolean;
  connected: boolean;
  hub: string;
  pid: number;
}

export interface DesktopAgentLinkViewProps {
  lang: Lang;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

export const DesktopAgentLinkView: React.FC<DesktopAgentLinkViewProps> = ({
  lang,
  onBack,
  onToast,
}) => {
  const en = lang === 'en';
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [hub, setHub] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () =>
    apiFetch<AgentStatus>('/api/desktop/agent')
      .then((s) => {
        setStatus(s);
        if (s.hub) setHub(s.hub.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/ws\/agent$/, ''));
      })
      .catch(() => setStatus({ available: false, connected: false, hub: '', pid: 0 }));

  useEffect(() => {
    void load();
  }, []);

  const connect = async () => {
    setBusy(true);
    try {
      const next = await apiFetch<AgentStatus>('/api/desktop/agent', {
        method: 'POST',
        body: JSON.stringify({ hub: hub.trim(), code: code.trim() }),
      });
      setStatus(next);
      setCode('');
      onToast(en ? 'Connecting…' : '正在连接…');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Connect failed' : '连接失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      setStatus(await apiFetch<AgentStatus>('/api/desktop/agent', { method: 'DELETE' }));
      onToast(en ? 'Disconnected' : '已断开');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Disconnect failed' : '断开失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  const card = 'rounded-2xl border p-4 space-y-3';
  const cardStyle = { background: 'var(--raised)', borderColor: 'var(--divider)' };
  const input =
    'w-full min-h-[42px] px-3 rounded-xl border text-[13px] outline-none font-mono-tabular';
  const inputStyle = { background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' };

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader title={en ? 'Connect to another Sinan' : '连接到另一台 Sinan'} lang={lang} onBack={onBack} />
      <div className="sn-scroll flex-1 px-4 md:px-6 py-4">
        <div className="max-w-xl mx-auto w-full space-y-3">
          {status && !status.available && (
            <div className={card} style={cardStyle}>
              <div className="text-[13px]" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Only the desktop app can connect this computer.' : '只有桌面版可以把这台电脑接出去。'}
              </div>
            </div>
          )}

          {status?.available && (
            <>
              <div className={card} style={cardStyle}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {status.connected ? (en ? 'Connected' : '已连接') : en ? 'Not connected' : '未连接'}
                  </span>
                  {status.connected && (
                    <span className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                      {status.hub.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/ws\/agent$/, '')}
                    </span>
                  )}
                </div>
                <div className="text-[12px] leading-5" style={{ color: 'var(--fg-2)' }}>
                  {en
                    ? 'Make this computer controllable by another hub. Commands, files, terminal and facts; no desktop screen.'
                    : '让另一台 hub 控制这台电脑：命令、文件、终端、Facts；不含桌面画面。'}
                </div>
              </div>

              <div className={card} style={cardStyle}>
                <label className="block space-y-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Hub address' : 'Hub 地址'}
                  </span>
                  <input
                    value={hub}
                    onChange={(e) => setHub(e.target.value)}
                    placeholder="http://100.64.0.10:3000"
                    className={input}
                    style={inputStyle}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Pairing code (first time only)' : '配对码（仅首次）'}
                  </span>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="SN-XXXX-XXXX"
                    className={`${input} uppercase`}
                    style={inputStyle}
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void connect()}
                    disabled={busy || !hub.trim()}
                    className="flex-1 min-h-[42px] rounded-xl text-[13px] font-semibold cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                  >
                    {busy ? '…' : en ? 'Connect' : '连接'}
                  </button>
                  {status.connected && (
                    <button
                      type="button"
                      onClick={() => void disconnect()}
                      disabled={busy}
                      className="px-4 min-h-[42px] rounded-xl border text-[13px] cursor-pointer disabled:opacity-50"
                      style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                    >
                      {en ? 'Disconnect' : '断开'}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
