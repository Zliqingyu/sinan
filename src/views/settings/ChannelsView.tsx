import React, { useState } from 'react';
import { Check, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { BottomSheet } from '../../components/ModalSheets';
import { AppHeader, ToggleSwitch, channelBadgeStyle } from '../../components/UiPrimitives';
import type {
  Device,
  DeviceChannel,
  DeviceEndpoint,
  NetworkChannelConfig,
  NetworkChannelKind,
} from '../../types/sinan';
import { matchesKind } from '../../utils/channels';
import { chLabel, lz } from '../../i18n/translations';
import type { Lang } from '../../i18n/translations';

export interface ChannelsViewProps {
  lang: Lang;
  devices: Device[];
  networkChannels: NetworkChannelConfig[];
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onAddNetworkChannel: (ch: Omit<NetworkChannelConfig, 'id' | 'status'>) => void;
  onToggleNetworkChannel: (id: string, enabled: boolean) => void;
  onProbeNetworkChannel: (id: string) => void;
  onDeleteNetworkChannel: (id: string) => void;
  onAddEndpoint: (devId: string, endpoint: DeviceEndpoint) => void;
  onSelectEndpoint: (devId: string, epIdx: number) => void;
  onProbeEndpoint: (devId: string, epIdx: number) => void;
  onDeleteEndpoint: (devId: string, epIdx: number) => void;
}

export const ChannelsView: React.FC<ChannelsViewProps> = ({
  lang,
  devices,
  networkChannels,
  onBack,
  onToast,
  onAddNetworkChannel,
  onToggleNetworkChannel,
  onProbeNetworkChannel,
  onDeleteNetworkChannel,
  onAddEndpoint,
  onSelectEndpoint,
  onProbeEndpoint,
  onDeleteEndpoint,
}) => {
  const en = lang === 'en';
// Layer-1 Network Channel modal state
const [netAddOpen, setNetAddOpen] = useState(false);
const [netKind, setNetKind] = useState<NetworkChannelKind>('direct');
const [netName, setNetName] = useState('');
const [netEndpoint, setNetEndpoint] = useState('');
const [netAuthToken, setNetAuthToken] = useState('');
const [netEnabled, setNetEnabled] = useState(true);
const [netErr, setNetErr] = useState('');

// Layer-2 Device Endpoint modal state
const [epAddOpen, setEpAddOpen] = useState(false);
const [epDevId, setEpDevId] = useState('');
const [epChannel, setEpChannel] = useState<DeviceChannel>('direct');
const [epLabel, setEpLabel] = useState('');
const [epUrl, setEpUrl] = useState('');
const [epMakeActive, setEpMakeActive] = useState(true);
const [epErr, setEpErr] = useState('');

const openAddNet = () => {
  setNetKind('direct');
  setNetName('');
  setNetEndpoint('');
  setNetAuthToken('');
  setNetEnabled(true);
  setNetErr('');
  setNetAddOpen(true);
};

const openAddEp = (presetDevId?: string) => {
  setEpDevId(presetDevId || devices[0]?.id || '');
  setEpChannel('direct');
  setEpLabel('');
  setEpUrl('');
  setEpMakeActive(true);
  setEpErr('');
  setEpAddOpen(true);
};

const netEndpointLabel: Record<NetworkChannelKind, string> = {
  direct: en ? 'Address' : '地址',
  mesh: en ? 'Address (MagicDNS)' : '地址（MagicDNS）',
  reverse: en ? 'Public entry' : '公网入口',
};

const netEndpointPlaceholder: Record<NetworkChannelKind, string> = {
  direct: 'http://192.168.1.10:3000',
  mesh: 'http://my-pc.tailnet-name.ts.net:3000',
  reverse: en
    ? 'https://hub.example.com (frp / cloudflared / ngrok / ssh -R)'
    : 'https://hub.example.com（frp / cloudflared / ngrok / ssh -R）',
};

const statusText = (ch: NetworkChannelConfig, peerCount: number) => {
  if (!ch.enabled) return en ? 'Off' : '已关闭';
  if (ch.kind === 'direct') {
    return peerCount
      ? en ? `Direct · ${peerCount} devices` : `直连 · ${peerCount} 台`
      : en ? 'Direct' : '直连';
  }
  if (ch.kind === 'mesh') {
    return peerCount
      ? en ? `Mesh · ${peerCount} nodes` : `组网 · ${peerCount} 个节点`
      : en ? 'On the mesh' : '已组网';
  }
  return peerCount
    ? en ? `Tunnel · ${peerCount} devices` : `隧道 · ${peerCount} 台`
    : en ? 'Tunnel up' : '隧道在线';
};

return (
  <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
    <AppHeader
      title={en ? 'Channels' : '通道管理'}
      lang={lang}
      onBack={onBack}
      right={
        <button
          type="button"
          onClick={openAddNet}
          aria-label={en ? 'Add channel' : '添加通道'}
          className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
          style={{ color: 'var(--accent)' }}
        >
          <Plus className="w-[22px] h-[22px]" />
        </button>
      }
    />

    <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
      <div className="max-w-3xl mx-auto w-full space-y-3">
      <div className="text-[12px] font-semibold px-1" style={{ color: 'var(--fg-2)' }}>
        {en ? 'Networks' : '网络'}
      </div>

      <div
        className="rounded-2xl border overflow-hidden divide-y"
        style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
      >
        {networkChannels.map((ch) => {
          const badge = channelBadgeStyle(ch.kind);
          const peerCount = ch.enabled
            ? devices.filter(
                (d) =>
                  d.status === 'online' &&
                  (matchesKind(d.channel, ch.kind) ||
                    d.endpoints.some(
                      (ep) => matchesKind(ep.channel, ch.kind) && (ep.active || ep.latencyMs !== undefined),
                    )),
              ).length
            : 0;
          return (
            <div key={ch.id} className="px-3.5 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      background: !ch.enabled
                        ? 'var(--offline)'
                        : ch.status === 'connected'
                          ? 'var(--ok)'
                          : 'var(--warn)',
                    }}
                  />
                  <span
                    className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] font-semibold shrink-0"
                    style={{ background: badge.bg, color: badge.fg }}
                  >
                    {chLabel(lang, ch.kind)}
                  </span>
                  <span className="text-[13.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                    {lz(lang, ch.name)}
                  </span>
                </div>

                <ToggleSwitch
                  checked={ch.enabled}
                  label={en ? `Enable ${ch.name}` : `启用 ${ch.name}`}
                  onChange={(next) => onToggleNetworkChannel(ch.id, next)}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pl-4">
                <div className="min-w-0 flex-1">
                  <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                    {ch.endpoint}
                  </div>
                  <div className="font-mono-tabular text-[11px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                    {statusText(ch, peerCount)}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onProbeNetworkChannel(ch.id)}
                    aria-label={en ? `Probe ${ch.name}` : `测速 ${ch.name}`}
                    className="px-2 py-1 rounded-lg border font-mono-tabular text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    style={{
                      background: 'var(--input)',
                      borderColor: 'var(--divider)',
                      color: ch.enabled && ch.latencyMs ? 'var(--ok)' : 'var(--fg-2)',
                    }}
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{ch.enabled && ch.latencyMs ? `${ch.latencyMs}ms` : (en ? 'Probe' : '测速')}</span>
                  </button>

                  {!ch.builtin && (
                    <button
                      type="button"
                      onClick={() => onDeleteNetworkChannel(ch.id)}
                      aria-label={en ? `Delete ${ch.name}` : `删除 ${ch.name}`}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                      style={{ color: 'var(--fg-3)' }}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {networkChannels.length === 0 && (
          <div className="px-4 py-7 text-center space-y-2">
            <div className="text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
              {en ? 'No channels yet' : '还没有通道'}
            </div>
            <div className="text-[11.5px] leading-4 max-w-sm mx-auto" style={{ color: 'var(--fg-3)' }}>
              {en
                ? 'Three ways to reach this computer: direct (LAN or public address), mesh (Tailscale), or a reverse tunnel (frp / cloudflared / ngrok).'
                : '手机找到这台电脑只有三种方式：直连（局域网或公网地址）、组网（Tailscale）、反向隧道（frp / cloudflared / ngrok）。'}
            </div>
            <button
              type="button"
              onClick={openAddNet}
              className="min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold cursor-pointer"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {en ? 'Add channel' : '添加通道'}
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between px-1 pt-2">
        <span className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Device Endpoints' : '设备端点'}
        </span>
        <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
          {en ? `${devices.length} devices` : `${devices.length} 台`}
        </span>
      </div>

      {devices.map((d) => {
        const off = d.status === 'offline';
        return (
          <div
            key={d.id}
            className="rounded-2xl border overflow-hidden"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
          >
            <div
              className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b"
              style={{ borderColor: 'var(--divider)' }}
            >
              <div className="min-w-0 flex items-center gap-2">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ background: off ? 'var(--offline)' : 'var(--ok)' }}
                />
                <span className="font-mono-tabular text-[13.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                  {d.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openAddEp(d.id)}
                className="px-2 py-1 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{en ? 'Add endpoint' : '添加端点'}</span>
              </button>
            </div>

            <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
              {d.endpoints.length ? (
                d.endpoints.map((ep, idx) => {
                  const badge = channelBadgeStyle(ep.channel);
                  return (
                    <div key={`${ep.label}-${idx}`} className="px-3.5 py-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectEndpoint(d.id, idx)}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <span
                          className="w-5 h-5 rounded-full border grid place-items-center shrink-0"
                          style={{
                            borderColor: ep.active ? 'var(--accent)' : 'var(--divider)',
                            background: ep.active ? 'var(--accent-weak)' : 'transparent',
                          }}
                        >
                          {ep.active && <Check className="w-3 h-3" style={{ color: 'var(--accent)' }} />}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] font-semibold shrink-0"
                              style={{ background: badge.bg, color: badge.fg }}
                            >
                              {chLabel(lang, ep.channel)}
                            </span>
                            <span className="text-[13px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                              {lz(lang, ep.label)}
                            </span>
                          </div>
                          <div className="font-mono-tabular text-[11px] truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                            {ep.url}
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => onProbeEndpoint(d.id, idx)}
                        aria-label={en ? `Probe ${ep.label}` : `测速 ${ep.label}`}
                        className="px-2 py-1 rounded-lg border font-mono-tabular text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        style={{
                          background: 'var(--input)',
                          borderColor: 'var(--divider)',
                          color: ep.latencyMs ? 'var(--ok)' : 'var(--fg-2)',
                        }}
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>{ep.latencyMs ? `${ep.latencyMs}ms` : (en ? 'Probe' : '测速')}</span>
                      </button>

                      {d.endpoints.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteEndpoint(d.id, idx)}
                          aria-label={en ? `Delete ${ep.label}` : `删除 ${ep.label}`}
                          className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              ) : (
                <div className="px-3.5 py-4 text-[12px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'No endpoints' : '暂无端点'}
                </div>
              )}
            </div>
          </div>
        );
      })}
      </div>
    </div>

    <BottomSheet open={netAddOpen} title={en ? 'Add Channel' : '添加通道'} lang={lang} onClose={() => setNetAddOpen(false)}>
      <div className="space-y-3">
        <div>
          <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Type' : '类型'}
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(['direct', 'mesh', 'reverse'] as const).map((k) => {
              const active = netKind === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setNetKind(k);
                    setNetErr('');
                  }}
                  className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--divider)',
                    background: active ? 'var(--accent-weak)' : 'var(--input)',
                    color: active ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {chLabel(lang, k)}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Name' : '名称'}
          </label>
          <input
            value={netName}
            onChange={(e) => {
              setNetName(e.target.value);
              setNetErr('');
            }}
            placeholder={
              netKind === 'direct'
                ? (en ? 'e.g. Home LAN' : '如 家里局域网')
                : netKind === 'mesh'
                  ? (en ? 'e.g. Tailscale' : '如 Tailscale')
                  : (en ? 'e.g. frp tunnel' : '如 frp 隧道')
            }
            className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
        </div>

        <div>
          <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
            {netEndpointLabel[netKind]}
          </label>
          <input
            value={netEndpoint}
            onChange={(e) => {
              setNetEndpoint(e.target.value);
              setNetErr('');
            }}
            placeholder={netEndpointPlaceholder[netKind]}
            className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
        </div>

        {netKind === 'reverse' && (
          <div>
            <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Token (optional)' : 'Token（可选）'}
            </label>
            <input
              value={netAuthToken}
              onChange={(e) => {
                setNetAuthToken(e.target.value);
                setNetErr('');
              }}
              placeholder={en ? 'relay token, if any' : '中继要求的 token，没有就留空'}
              className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
          </div>
        )}
        {netKind === 'mesh' && (
          <p className="text-[11px] leading-4 px-1" style={{ color: 'var(--fg-3)' }}>
            {en
              ? 'Tailscale is installed and signed in on the computer itself; here you only record its address.'
              : 'Tailscale 是装在那台电脑上的，这里只记录它的地址。'}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 py-1">
          <span className="text-[13.5px]" style={{ color: 'var(--fg)' }}>
            {en ? 'Enable now' : '立即启用'}
          </span>
          <ToggleSwitch checked={netEnabled} label={en ? 'Enable now' : '立即启用'} onChange={setNetEnabled} />
        </div>

        {netErr && (
          <div className="text-[12px]" style={{ color: 'var(--err)' }}>
            {netErr}
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            const endpoint = netEndpoint.trim();
            if (!endpoint) {
              setNetErr(en ? 'Address is required' : '请填写地址');
              return;
            }
            onAddNetworkChannel({
              name: netName.trim() || chLabel(lang, netKind),
              kind: netKind,
              endpoint,
              authToken: netAuthToken.trim() || undefined,
              enabled: netEnabled,
            });
            setNetAddOpen(false);
          }}
          className="w-full min-h-[44px] rounded-xl font-semibold text-[14px] cursor-pointer"
          style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
        >
          {en ? 'Save' : '保存'}
        </button>
      </div>
    </BottomSheet>

    {/* Bind device endpoint */}
    <BottomSheet open={epAddOpen} title={en ? 'Bind Endpoint' : '绑定设备端点'} lang={lang} onClose={() => setEpAddOpen(false)}>
      <div className="space-y-3">
        <div>
          <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Target Device' : '目标设备'}
          </label>
          <select
            value={epDevId}
            onChange={(e) => setEpDevId(e.target.value)}
            className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px]"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Network Type' : '所属网络类型'}
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(['direct', 'mesh', 'reverse'] as const).map((ch) => {
              const active = epChannel === ch;
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setEpChannel(ch)}
                  className="min-h-[34px] rounded-xl border text-[11.5px] font-medium cursor-pointer"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--divider)',
                    background: active ? 'var(--accent-weak)' : 'var(--input)',
                    color: active ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {chLabel(lang, ch)}
                </button>
              );
            })}
          </div>
        </div>

        <input
          value={epLabel}
          onChange={(e) => {
            setEpLabel(e.target.value);
            setEpErr('');
          }}
          placeholder={en ? 'Label (e.g. Home tunnel / LAN direct)' : '端点名称（如 家里隧道 / 内网直连）'}
          className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px] outline-none"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
        />

        <input
          value={epUrl}
          onChange={(e) => {
            setEpUrl(e.target.value);
            setEpErr('');
          }}
          placeholder={en ? 'Endpoint URL (e.g. https://100.72.0.14:8444)' : '连接地址（如 https://100.72.0.14:8444）'}
          className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
        />

        <div className="flex items-center justify-between gap-2 py-1">
          <span className="text-[13.5px]" style={{ color: 'var(--fg)' }}>
            {en ? 'Set as preferred endpoint' : '设为该设备首选端点'}
          </span>
          <ToggleSwitch checked={epMakeActive} label={en ? 'Set as preferred' : '设为首选'} onChange={setEpMakeActive} />
        </div>

        {epErr && (
          <div className="text-[12px]" style={{ color: 'var(--err)' }}>
            {epErr}
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            if (!epDevId || !epUrl.trim()) {
              setEpErr(en ? 'Device and URL are required' : '设备与连接地址必填');
              return;
            }
            onAddEndpoint(epDevId, {
              label: epLabel.trim() || epChannel,
              url: epUrl.trim(),
              channel: epChannel,
              active: epMakeActive,
              latencyMs: epChannel === 'LAN' ? 6 : epChannel === 'Tunnel' ? 35 : 88,
            });
            setEpAddOpen(false);
          }}
          className="w-full min-h-[44px] rounded-xl font-semibold text-[14px] cursor-pointer"
          style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
        >
          {en ? 'Save Endpoint' : '保存端点'}
        </button>
      </div>
    </BottomSheet>
  </div>
);
};
