import React, { useCallback, useEffect, useState } from 'react';
import { Check, Link2, RefreshCw } from 'lucide-react';
import { AppHeader } from '../../components/UiPrimitives';
import type { Lang } from '../../i18n/translations';
import { apiFetch } from '../../utils/apiClient';

interface AgentStatus {
  available: boolean;
  connected: boolean;
  hub: string;
  pid: number;
}

interface ConnectCandidate {
  url: string;
  host: string;
  port: number;
  name: string;
  source: 'tailscale' | 'lan';
  configured?: boolean;
  version?: string;
}

export interface ConnectHubViewProps {
  lang: Lang;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

const normalizeHubInput = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/+$/, '');
  return `http://${trimmed.replace(/\/+$/, '')}`;
};

export const ConnectHubView: React.FC<ConnectHubViewProps> = ({ lang, onBack, onToast }) => {
  const en = lang === 'en';
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [candidates, setCandidates] = useState<ConnectCandidate[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [selectedUrl, setSelectedUrl] = useState('');
  const [manualHub, setManualHub] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const s = await apiFetch<AgentStatus>('/api/desktop/agent');
      setStatus(s);
      if (s.hub) setManualHub(s.hub);
    } catch {
      setStatus({ available: false, connected: false, hub: '', pid: 0 });
    }
  }, []);

  const loadCandidates = useCallback(async () => {
    setScanning(true);
    setScanError('');
    try {
      const res = await apiFetch<{ candidates?: ConnectCandidate[] }>('/api/connect/candidates');
      const list = res.candidates || [];
      setCandidates(list);
      setSelectedUrl((prev) => (prev && list.some((c) => c.url === prev) ? prev : list[0]?.url || ''));
    } catch (e) {
      setCandidates([]);
      setScanError(e instanceof Error ? e.message : en ? 'Scan failed' : '扫描失败');
    } finally {
      setScanning(false);
    }
  }, [en]);

  useEffect(() => {
    void loadStatus();
    void loadCandidates();
  }, [loadStatus, loadCandidates]);

  const activeHub = selectedUrl || normalizeHubInput(manualHub);

  const connect = async () => {
    const hub = activeHub;
    const trimmedCode = code.trim();
    if (!hub) {
      setErr(en ? 'Choose a discovered Sinan or enter a hub address.' : '请选择一个已发现的 Sinan，或手动填写地址。');
      return;
    }
    if (!trimmedCode) {
      setErr(en ? 'Enter the pairing code from the other Sinan.' : '请输入对方 Sinan 的配对码。');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const next = await apiFetch<AgentStatus>('/api/desktop/agent', {
        method: 'POST',
        body: JSON.stringify({ hub, code: trimmedCode }),
      });
      setStatus(next);
      setCode('');
      onToast(en ? 'Connecting…' : '正在连接…');
    } catch (e) {
      const msg = e instanceof Error ? e.message : en ? 'Connect failed' : '连接失败';
      setErr(msg);
      onToast(msg, 'err');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setErr('');
    try {
      const next = await apiFetch<AgentStatus>('/api/desktop/agent', { method: 'DELETE' });
      setStatus(next);
      onToast(en ? 'Disconnected' : '已断开');
    } catch (e) {
      const msg = e instanceof Error ? e.message : en ? 'Disconnect failed' : '断开失败';
      setErr(msg);
      onToast(msg, 'err');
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
      <AppHeader title={en ? 'Connect to Another Sinan' : '连接到另一台 Sinan'} lang={lang} onBack={onBack} />
      <div className="sn-scroll flex-1 px-4 md:px-6 py-4">
        <div className="max-w-xl mx-auto w-full space-y-3">
          {status && !status.available && (
            <div className={card} style={cardStyle}>
              <div className="text-[13px]" style={{ color: 'var(--fg-2)' }}>
                {en
                  ? 'This build has no built-in agent. Install Sinan Desktop or Server on the controlled computer first.'
                  : '这个版本没有内置 Agent。请先在需要被控的电脑上安装 Sinan 桌面版或服务器版。'}
              </div>
            </div>
          )}

          {status?.available && (
            <>
              <div className={card} style={cardStyle}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold inline-flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                    <Link2 className="w-4 h-4" style={{ color: status.connected ? 'var(--ok)' : 'var(--fg-2)' }} />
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
                    ? 'Make this computer a controlled endpoint of another Sinan hub.'
                    : '把本机作为被控端接入另一台 Sinan hub；填的是对方的配对码。'}
                </div>
              </div>

              <div className={card} style={cardStyle}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                      {en ? 'Discovered Sinan hubs' : '自动发现可连接的 Sinan'}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                      {en ? 'Same Tailscale tailnet / LAN' : '同一 Tailscale 或局域网，自动扫描常见端口'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadCandidates()}
                    disabled={scanning}
                    aria-label={en ? 'Rescan' : '重新扫描'}
                    className="min-h-[34px] px-2.5 rounded-lg border text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                    {en ? 'Rescan' : '重新扫描'}
                  </button>
                </div>

                {scanning && candidates.length === 0 && (
                  <div className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
                    {en ? 'Scanning…' : '正在扫描…'}
                  </div>
                )}
                {!scanning && candidates.length === 0 && (
                  <div className="text-[12px] leading-5" style={{ color: 'var(--fg-3)' }}>
                    {scanError ||
                      (en
                        ? 'No Sinan hub found. Make sure the other computer is running Sinan on the same tailnet / LAN, or enter its address manually.'
                        : '没发现可连接的 Sinan。确认对方电脑正开着 Sinan 且在同一 tailnet / 局域网，或手动输入地址。')}
                  </div>
                )}
                {candidates.length > 0 && (
                  <div className="space-y-2">
                    {candidates.map((c) => {
                      const active = selectedUrl === c.url;
                      return (
                        <button
                          key={c.url}
                          type="button"
                          onClick={() => {
                            setSelectedUrl(c.url);
                            setManualHub('');
                            setShowManual(false);
                            setErr('');
                          }}
                          className="w-full min-h-[54px] px-3 rounded-xl border flex items-center gap-3 text-left cursor-pointer"
                          style={{
                            borderColor: active ? 'var(--accent)' : 'var(--divider)',
                            background: active ? 'var(--accent-weak)' : 'var(--input)',
                          }}
                        >
                          <span
                            className="w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 border"
                            style={{
                              borderColor: active ? 'var(--accent)' : 'var(--divider)',
                              background: active ? 'var(--accent)' : 'transparent',
                              color: 'var(--on-accent)',
                            }}
                          >
                            {active && <Check className="w-3.5 h-3.5" />}
                          </span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-[13.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                              {c.name}
                            </span>
                            <span className="block text-[11.5px] font-mono-tabular truncate" style={{ color: 'var(--fg-2)' }}>
                              {c.host}:{c.port}
                              {c.version ? ` · ${c.version}` : ''}
                            </span>
                          </span>
                          <span
                            className="text-[10.5px] px-2 py-0.5 rounded-md shrink-0"
                            style={{
                              background: c.source === 'tailscale' ? 'var(--ok-weak)' : 'var(--raised)',
                              color: c.source === 'tailscale' ? 'var(--ok)' : 'var(--fg-2)',
                            }}
                          >
                            {c.source === 'tailscale' ? 'Tailscale' : en ? 'LAN' : '局域网'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className={card} style={cardStyle}>
                <label className="block space-y-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Pairing code of the selected hub (not your login device/verification code)'
                      : '所选 hub 的配对码（对方 Sinan 设备页顶部「配对码」，不是本机识别码/验证码）'}
                  </span>
                  <input
                    value={code}
                    onChange={(e) => {
                      setCode(e.target.value.toUpperCase());
                      setErr('');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void connect();
                    }}
                    placeholder="SN-XXXX-XXXX"
                    autoComplete="off"
                    autoFocus
                    className={`${input} uppercase tracking-wider`}
                    style={inputStyle}
                  />
                </label>

                {!showManual && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowManual(true);
                      setSelectedUrl('');
                    }}
                    className="text-[11.5px] cursor-pointer underline-offset-2 hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    {en ? 'Discovered nothing? Enter address manually' : '没发现？手动输入地址'}
                  </button>
                )}
                {showManual && (
                  <label className="block space-y-1">
                    <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                      {en ? 'Hub address' : 'Hub 地址'}
                    </span>
                    <input
                      value={manualHub}
                      onChange={(e) => {
                        setManualHub(e.target.value);
                        setErr('');
                      }}
                      placeholder="http://100.64.0.10:3000"
                      className={input}
                      style={inputStyle}
                    />
                  </label>
                )}

                {err && (
                  <div className="text-[11.5px]" style={{ color: 'var(--danger, #e5484d)' }}>
                    {err}
                  </div>
                )}

                <div className="text-[11.5px] font-mono-tabular" style={{ color: 'var(--fg-3)' }}>
                  {activeHub ? (en ? `Target: ${activeHub}` : `目标：${activeHub}`) : en ? 'Target: not selected' : '目标：未选择'}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void connect()}
                    disabled={busy || !activeHub || !code.trim()}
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
