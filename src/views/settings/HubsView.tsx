import React, { useEffect, useState } from 'react';
import { Check, Globe, Plus, Server, Trash2 } from 'lucide-react';
import { AppHeader } from '../../components/UiPrimitives';
import type { Lang } from '../../i18n/translations';
import { normalizeHubUrl, probeHub } from '../../utils/apiClient';
import {
  addHub,
  currentHubUrl,
  hubLabel,
  loadHubs,
  localHubUrl,
  removeHub,
  switchHub,
  type SavedHub,
} from '../../utils/hubs';

export interface HubsViewProps {
  lang: Lang;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

export const HubsView: React.FC<HubsViewProps> = ({ lang, onBack, onToast }) => {
  const en = lang === 'en';
  const [hubs, setHubs] = useState<SavedHub[]>(() => loadHubs());
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const current = currentHubUrl();
  const local = localHubUrl();

  useEffect(() => {
    // 本机和当前连接的 hub 自动出现在列表里，用户不用先手动添加。
    if (local) addHub(local, en ? 'This machine' : '本机');
    if (current && current !== local) addHub(current);
    setHubs(loadHubs());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = async () => {
    const target = normalizeHubUrl(url);
    if (!target) {
      setErr(en ? 'Enter an address' : '请输入地址');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const probe = await probeHub(target);
      if (!probe.ok) {
        setErr(probe.error || (en ? 'Unreachable' : '连不上'));
        return;
      }
      setHubs(addHub(target, name));
      setUrl('');
      setName('');
      onToast(en ? 'Hub added' : '已添加 Hub');
    } finally {
      setBusy(false);
    }
  };

  const remove = (hub: SavedHub) => {
    setHubs(removeHub(hub.url));
    onToast(en ? 'Hub removed' : '已移除 Hub');
  };

  const inputStyle = {
    background: 'var(--input)',
    borderColor: 'var(--divider)',
    color: 'var(--fg)',
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader title={en ? 'Hubs' : 'Hub 列表'} lang={lang} onBack={onBack} />
      <div className="sn-scroll flex-1 px-4 md:px-6 py-4">
        <div className="max-w-xl mx-auto w-full space-y-3">
          <div className="rounded-2xl border p-4" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
            <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Current' : '当前'}
            </div>
            <div className="flex items-center gap-2.5">
              <Server className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                  {current ? (current === local ? (en ? 'This machine' : '本机') : current.replace(/^https?:\/\//, '')) : '—'}
                </div>
                <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                  {current || (en ? 'Not connected' : '未连接')}
                </div>
              </div>
              <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--ok)' }} />
            </div>
          </div>

          <div className="rounded-2xl border overflow-hidden divide-y" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
            {hubs.length === 0 && (
              <div className="px-4 py-6 text-center text-[12.5px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'No saved hubs yet' : '还没有保存的 Hub'}
              </div>
            )}
            {hubs.map((hub) => {
              const active = hub.url === current;
              return (
                <div key={hub.url} className="min-h-[56px] px-3 py-2.5 flex items-center gap-2.5">
                  <Globe className="w-4 h-4 shrink-0" style={{ color: active ? 'var(--accent)' : 'var(--fg-2)' }} />
                  <button
                    type="button"
                    disabled={active}
                    onClick={() => switchHub(hub.url)}
                    className="flex-1 min-w-0 text-left cursor-pointer disabled:cursor-default"
                  >
                    <div className="text-[14px] truncate" style={{ color: 'var(--fg)' }}>
                      {hubLabel(hub)}
                      {active && (
                        <span className="ml-1.5 text-[10.5px] font-normal" style={{ color: 'var(--accent)' }}>
                          {en ? 'active' : '当前'}
                        </span>
                      )}
                    </div>
                    <div className="font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                      {hub.url}
                    </div>
                  </button>
                  {!active && (
                    <button
                      type="button"
                      onClick={() => remove(hub)}
                      aria-label={en ? 'Remove hub' : '移除 Hub'}
                      className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                      style={{ color: 'var(--fg-3)' }}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="rounded-2xl border p-3.5 space-y-2.5" style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}>
            <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
              {en ? 'Add hub' : '添加 Hub'}
            </div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={en ? 'Name (optional)' : '名称（可选）'}
              className="w-full min-h-[40px] px-3 rounded-xl border text-[13px] outline-none"
              style={inputStyle}
            />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://100.x.x.x:8420"
              inputMode="url"
              className="w-full min-h-[40px] px-3 rounded-xl border text-[13px] font-mono-tabular outline-none"
              style={inputStyle}
            />
            {err && <div className="text-[12px]" style={{ color: 'var(--err)' }}>{err}</div>}
            <button
              type="button"
              disabled={busy || !url.trim()}
              onClick={() => void add()}
              className="w-full min-h-[40px] rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              <Plus className="w-4 h-4" />
              {busy ? '…' : en ? 'Add' : '添加'}
            </button>
          </div>

          <p className="text-[11.5px] leading-5 m-0 px-1" style={{ color: 'var(--fg-3)' }}>
            {en
              ? 'Open any machine’s hub from here. Sessions and files stay on that machine; switching back later continues where you left off.'
              : '从这里打开任意电脑的 hub。会话和文件保存在那台机器上，换到别的节点再切回来可以接着操作。'}
          </p>
        </div>
      </div>
    </div>
  );
};
