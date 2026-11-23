import React, { useEffect, useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { QrMatrix } from '../../components/QrMatrix';
import { BottomSheet } from '../../components/ModalSheets';
import { AppHeader } from '../../components/UiPrimitives';
import { lz, type Lang } from '../../i18n/translations';
import type { PairingInfo } from '../../types/sinan';
import { apiFetch } from '../../utils/apiClient';

export interface AddDeviceViewProps {
  lang: Lang;
  pairing: PairingInfo;
  onBack: () => void;
  onCopy: (text: string, msg?: string) => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onRefreshPairingCode: (opts?: { ttlDays?: number; ttlMinutes?: number; reusable?: boolean }) => void;
  onOpenPairSheet: () => void;
  open: boolean;
}

export const AddDeviceView: React.FC<AddDeviceViewProps> = ({
  lang,
  pairing,
  onBack,
  onCopy,
  onToast,
  onRefreshPairingCode,
  onOpenPairSheet,
  open,
}) => {
  const en = lang === 'en';
const [cmdOs, setCmdOs] = useState<'windows' | 'linux'>('windows');
const [scriptPreviewOpen, setScriptPreviewOpen] = useState(false);
const [inviteUrls, setInviteUrls] = useState<string[]>([]);
const [inviteAddr, setInviteAddr] = useState('');
const [inviteCode, setInviteCode] = useState('');
const [inviteBusy, setInviteBusy] = useState(false);


useEffect(() => {
  if (!open) return;
  let alive = true;
  apiFetch<{ urls: string[] }>('/api/system/addresses')
    .then((r) => {
      if (alive) setInviteUrls(r.urls || []);
    })
    .catch(() => {});
  return () => {
    alive = false;
  };
}, [open]);

const connectByInvite = async () => {
  if (inviteBusy) return;
  setInviteBusy(true);
  try {
    await apiFetch('/api/remote/connect', {
      method: 'POST',
      body: JSON.stringify({ address: inviteAddr.trim(), code: inviteCode.trim().toUpperCase() }),
    });
    onToast(en ? 'Connected. The device will show up shortly.' : '已连接，几秒后对方会出现在列表里');
    setInviteCode('');
    onBack();
  } catch (err) {
    onToast(err instanceof Error ? err.message : en ? 'Connection failed' : '连接失败', 'err');
  } finally {
    setInviteBusy(false);
  }
};

return (
  <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
    <AppHeader title={en ? 'Add Device' : '添加设备'} lang={lang} onBack={onBack} />
    <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
      <div className="max-w-3xl mx-auto w-full space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-[1fr_200px] gap-3">
        <div className="rounded-2xl border p-3.5 flex flex-col justify-center" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <div className="text-[12px] font-medium mb-2" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Pairing Code (temporary)' : '配对码（临时密码）'} · {lz(lang, pairing.ttl)}
          </div>
          <div
            className="flex items-center justify-center gap-2 p-3 rounded-xl border border-dashed font-mono-tabular text-[20px] font-bold tracking-wider"
            style={{
              borderColor: 'var(--accent)',
              background: 'var(--accent-weak)',
              color: 'var(--accent)',
            }}
          >
            <span>{pairing.code}</span>
            <button
              type="button"
              onClick={() => onCopy(pairing.code, en ? 'Pairing code copied' : '配对码已复制')}
              aria-label={en ? 'Copy pairing code' : '复制配对码'}
              className="w-10 h-10 inline-flex items-center justify-center rounded-lg cursor-pointer"
            >
              <Copy className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onRefreshPairingCode()}
              aria-label={en ? 'Refresh pairing code' : '换一个配对码'}
              className="w-10 h-10 inline-flex items-center justify-center rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => onOpenPairSheet()}
            className="mt-2 self-start text-[11.5px] cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            {en ? 'Code options' : '配对码选项'}
          </button>

          <div className="mt-2.5 pt-2.5 border-t space-y-1.5" style={{ borderColor: 'var(--divider)' }}>
            <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
              {en ? 'This computer\'s address' : '这台电脑的地址'}
            </div>
            {(inviteUrls.length ? inviteUrls.slice(0, 3) : ['—']).map((url) => (
              <div key={url} className="flex items-center gap-2">
                <code className="flex-1 min-w-0 text-[11.5px] font-mono-tabular truncate" style={{ color: 'var(--fg-2)' }}>
                  {url.replace(/^https?:\/\//, '')}
                </code>
                {url !== '—' && (
                  <button
                    type="button"
                    onClick={() => onCopy(url.replace(/^https?:\/\//, ''), en ? 'Address copied' : '地址已复制')}
                    className="text-[11px] cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    {en ? 'Copy' : '复制'}
                  </button>
                )}
              </div>
            ))}
            <div className="text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
              {en ? 'Give this address and the code to the other Sinan.' : '把这个地址和上面的码，填到另一台司南里。'}
            </div>
          </div>
        </div>

        <div className="rounded-2xl border p-3 text-center flex flex-col items-center justify-center" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
          <div
            className="mx-auto w-[144px] h-[144px] p-2.5 rounded-xl"
            style={{ background: 'var(--qr-bg)' }}
          >
            <QrMatrix seed={pairing.code} />
          </div>
          <div className="mt-2 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
            {en ? 'Scan to pair' : '扫码配对'}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border p-3 space-y-2" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
        <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg)' }}>
          {en ? 'Connect with a code from another computer' : '用另一台的配对码连接'}
        </div>
        <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
          {en
            ? 'On the other Sinan open Add Device, then enter its address and code here.'
            : '在那台司南打开「添加设备」，把它显示的地址和配对码填到这里。'}
        </div>
        <input
          value={inviteAddr}
          onChange={(e) => setInviteAddr(e.target.value)}
          placeholder={en ? 'Address, e.g. 192.168.1.10:8420' : '地址，如 192.168.1.10:8420'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="w-full min-h-[38px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
        />
        <div className="flex gap-2">
          <input
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
            placeholder={en ? 'Pairing code' : '配对码'}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <button
            type="button"
            disabled={inviteBusy || !inviteAddr.trim() || !inviteCode.trim()}
            onClick={() => void connectByInvite()}
            className="min-h-[38px] px-4 rounded-xl font-semibold text-[12.5px] cursor-pointer disabled:opacity-40"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            {inviteBusy ? (en ? 'Connecting…' : '连接中…') : en ? 'Connect' : '连接'}
          </button>
        </div>
      </div>

      <div className="rounded-2xl border p-3" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'One-line command' : '一行接入命令'}
          </span>
          <button
            type="button"
            onClick={() => setScriptPreviewOpen(true)}
            className="text-[12px] font-medium cursor-pointer underline underline-offset-2"
            style={{ color: 'var(--accent)' }}
          >
            {en ? 'Inspect script' : '先审查安装脚本'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl" style={{ background: 'var(--input)' }}>
          {(['windows', 'linux'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setCmdOs(k)}
              className="min-h-[38px] rounded-lg text-[13px] font-medium cursor-pointer"
              style={{
                background: cmdOs === k ? 'var(--raised)' : 'transparent',
                color: cmdOs === k ? 'var(--fg)' : 'var(--fg-2)',
                boxShadow: cmdOs === k ? 'var(--shadow-1)' : 'none',
              }}
            >
              {k === 'windows' ? 'Windows' : 'Linux'}
            </button>
          ))}
        </div>
        <div
          className="relative mt-2.5 rounded-xl border p-3 pr-12"
          style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)' }}
        >
          <button
            type="button"
            onClick={() => onCopy(pairing.commands[cmdOs], en ? 'Command copied' : '命令已复制')}
            aria-label={en ? 'Copy command' : '复制命令'}
            className="absolute top-1 right-1 w-10 h-10 inline-flex items-center justify-center rounded-lg cursor-pointer"
            style={{ color: 'var(--fg-2)' }}
          >
            <Copy className="w-4 h-4" />
          </button>
          <code className="block text-[12px] leading-relaxed font-mono-tabular break-all" style={{ color: 'var(--code-fg)' }}>
            {pairing.commands[cmdOs]}
          </code>
        </div>
      </div>

      <div className="rounded-2xl border p-3 flex items-center justify-between gap-2" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: 'var(--ok)' }} />
            <span>{en ? 'WSS Hub Online' : 'WSS 网关在线 · 自动接入'}</span>
          </div>
          <div className="text-[11.5px] mt-0.5 truncate" style={{ color: 'var(--fg-3)' }}>
            {en
              ? 'The agent dials out over WebSocket; the device appears in the list once paired.'
              : '目标机器执行命令后会主动连回来，配对成功即出现在设备列表'}
          </div>
        </div>
      </div>
      </div>
    </div>

    <BottomSheet
      open={scriptPreviewOpen}
      title={en ? `Install Script (${cmdOs === 'windows' ? 'PowerShell' : 'Bash'})` : `安装脚本审查 (${cmdOs === 'windows' ? 'PowerShell' : 'Bash'})`}
      lang={lang}
      onClose={() => setScriptPreviewOpen(false)}
      rightSlot={
        <button
          type="button"
          onClick={() => onCopy(pairing.scriptPreview[cmdOs], en ? 'Script copied' : '脚本已复制')}
          className="px-2.5 py-1.5 text-[12px] font-medium rounded-lg cursor-pointer"
          style={{ color: 'var(--accent)' }}
        >
          {en ? 'Copy' : '复制脚本'}
        </button>
      }
    >
      <p className="text-[12.5px] mb-2.5" style={{ color: 'var(--fg-2)' }}>
        {en
          ? 'Review the install script before running it on the target machine.'
          : '先看一眼脚本内容，确认没问题再在目标机器上执行：'}
      </p>
      <pre
        className="rounded-xl border p-3 text-[11.5px] leading-relaxed font-mono-tabular overflow-x-auto"
        style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)', color: 'var(--code-fg)' }}
      >
        {pairing.scriptPreview[cmdOs]}
      </pre>
    </BottomSheet>
  </div>
);
};
