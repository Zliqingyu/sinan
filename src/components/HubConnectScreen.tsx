import React, { useState } from 'react';
import { ArrowRight, Loader2, Radar, Server } from 'lucide-react';
import { normalizeHubUrl, probeHub, setHubBase } from '../utils/apiClient';

interface HubConnectScreenProps {
  lang: 'zh' | 'en';
  onConnected: () => void;
}

/**
 * 打包后的 App 第一次启动时显示：App 只是客户端，真正的 hub 跑在电脑上。
 * 填局域网 IP / Tailscale 名字 / 隧道地址都能连，不需要域名。
 */
export const HubConnectScreen: React.FC<HubConnectScreenProps> = ({ lang, onConnected }) => {
  const en = lang === 'en';
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const examples = en
    ? [
        { label: 'This computer', url: 'http://127.0.0.1:3000' },
        { label: 'LAN', url: 'http://192.168.1.10:3000' },
        { label: 'Tailscale', url: 'http://my-pc.tailnet-name.ts.net:3000' },
      ]
    : [
        { label: '这台电脑', url: 'http://127.0.0.1:3000' },
        { label: '局域网', url: 'http://192.168.1.10:3000' },
        { label: 'Tailscale', url: 'http://my-pc.tailnet-name.ts.net:3000' },
      ];

  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const result = await probeHub(value);
    if (!result.ok) {
      setError(
        result.error === '连不上，检查地址和端口'
          ? en
            ? 'Cannot reach the address. Check the IP and port.'
            : '连不上，检查 IP、端口，以及电脑上的司南 hub 是否在运行'
          : result.error || 'failed',
      );
      setBusy(false);
      return;
    }
    setHubBase(normalizeHubUrl(value));
    onConnected();
  };

  return (
    <div
      className="min-h-dvh flex flex-col justify-between p-6 md:p-10"
      style={{ background: 'var(--bg)', color: 'var(--fg)' }}
    >
      <div className="w-full max-w-[440px] mx-auto flex items-center justify-between">
        <span className="font-mono-tabular text-[12px] font-semibold" style={{ color: 'var(--fg-3)' }}>
          SINAN
        </span>
        <span className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
          {en ? 'Client setup' : '客户端首次连接'}
        </span>
      </div>

      <form onSubmit={connect} className="w-full max-w-[440px] mx-auto">
        <div
          className="w-12 h-12 rounded-2xl grid place-items-center mb-6"
          style={{ background: 'var(--accent-soft, var(--input))', color: 'var(--fg)' }}
        >
          <Radar size={22} strokeWidth={1.6} />
        </div>
        <h1 className="text-[22px] font-semibold tracking-tight">
          {en ? 'Connect to your computer' : '连接到你的电脑'}
        </h1>
        <p className="text-[13px] mt-2 leading-relaxed" style={{ color: 'var(--fg-3)' }}>
          {en
            ? 'Sinan runs on your computer. Enter that computer’s address — LAN IP, Tailscale name or tunnel URL. No domain needed.'
            : '司南运行在你的电脑上，这里是手机/桌面客户端。填电脑的地址即可：局域网 IP、Tailscale 名字或隧道地址都行，不需要域名。'}
        </p>

        <label className="block mt-7 text-[11px] font-semibold tracking-wide" style={{ color: 'var(--fg-3)' }}>
          {en ? 'HUB ADDRESS' : 'HUB 地址'}
        </label>
        <div
          className="mt-2 flex items-center gap-2 px-3 rounded-xl"
          style={{ background: 'var(--input)', border: '1px solid var(--line)' }}
        >
          <Server size={15} style={{ color: 'var(--fg-3)' }} />
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError('');
            }}
            autoFocus
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            placeholder="http://192.168.1.10:3000"
            className="flex-1 min-w-0 bg-transparent py-3 text-[14px] outline-none font-mono-tabular"
            style={{ color: 'var(--fg)' }}
          />
        </div>

        <div className="flex flex-wrap gap-1.5 mt-3">
          {examples.map((ex) => (
            <button
              key={ex.label}
              type="button"
              onClick={() => {
                setValue(ex.url);
                setError('');
              }}
              className="px-2.5 py-1 rounded-full text-[11px] cursor-pointer"
              style={{ background: 'var(--input)', color: 'var(--fg-3)' }}
            >
              {ex.label}
            </button>
          ))}
        </div>

        {error && (
          <p className="mt-4 text-[12px]" style={{ color: 'var(--danger, #e5484d)' }}>
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="mt-6 w-full h-11 rounded-xl flex items-center justify-center gap-2 text-[14px] font-semibold cursor-pointer disabled:opacity-50"
          style={{ background: 'var(--fg)', color: 'var(--bg)' }}
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : null}
          {busy ? (en ? 'Connecting…' : '连接中…') : en ? 'Connect' : '连接'}
          {!busy && <ArrowRight size={16} />}
        </button>
      </form>

      <p className="w-full max-w-[440px] mx-auto text-[11px] leading-relaxed" style={{ color: 'var(--fg-3)' }}>
        {en
          ? 'The address is shown in Sinan on your computer: Settings → Network channels, or the pairing panel.'
          : '地址在电脑上的司南里能看到：设置 → 网络通道，或设备页的配对面板。'}
      </p>
    </div>
  );
};
