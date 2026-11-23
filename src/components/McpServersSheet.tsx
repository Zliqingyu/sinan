import React, { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { BottomSheet, ConfirmDialog } from './ModalSheets';
import { apiFetch } from '../utils/apiClient';
import type { Lang } from '../i18n/translations';

interface McpServer {
  id: string;
  name: string;
  transport?: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  env: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled: boolean;
}

interface Props {
  lang: Lang;
  open: boolean;
  onClose: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

const emptyDraft = () => ({ id: '', name: '', transport: 'stdio' as 'stdio' | 'http' | 'sse', command: '', args: '', env: '', url: '', headers: '' });

export const McpServersSheet: React.FC<Props> = ({ lang, open, onClose, onToast }) => {
  const en = lang === 'en';
  const [servers, setServers] = useState<McpServer[]>([]);
  const [draft, setDraft] = useState(emptyDraft());
  const [testingId, setTestingId] = useState<string | null>(null);
  const [toolCounts, setToolCounts] = useState<Record<string, number | string>>({});
  const [pendingDelete, setPendingDelete] = useState<McpServer | null>(null);
  const nativeOnlyRemote = Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ servers: McpServer[] }>('/api/mcp/servers');
      setServers(data.servers || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'load failed', 'err');
    }
  }, [onToast]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const parseEnv = (text: string): Record<string, string> =>
    Object.fromEntries(
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#') && line.includes('='))
        .map((line) => {
          const i = line.indexOf('=');
          return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
        }),
    );

  const save = async () => {
    const name = draft.name.trim();
    const transport = nativeOnlyRemote ? (draft.transport === 'sse' ? 'sse' : 'http') : draft.transport;
    const command = draft.command.trim();
    const url = draft.url.trim();
    if (!name || (transport === 'stdio' ? !command : !url)) {
      onToast(
        en
          ? transport === 'stdio'
            ? 'Name and command are required'
            : 'Name and URL are required'
          : transport === 'stdio'
            ? '名称和命令必填'
            : '名称和 URL 必填',
        'err',
      );
      return;
    }
    if (transport !== 'stdio') {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        onToast(en ? 'Invalid MCP URL' : 'MCP 地址格式不对', 'err');
        return;
      }
      const privateHost =
        /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/.test(parsed.hostname) ||
        parsed.hostname.endsWith('.local');
      if (parsed.protocol !== 'https:' && !privateHost) {
        onToast(en ? 'Public MCP endpoints must use https' : '公网 MCP 请用 https，避免明文发送密钥', 'err');
        return;
      }
      if (parsed.protocol === 'http:' && Object.keys(parseEnv(draft.headers)).length > 0) {
        onToast(
          en ? 'Headers are sent unencrypted over LAN http' : '局域网 http 下请求头是明文的，注意不要放敏感 Key',
          'warn',
        );
      }
    }
    const id = draft.id || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    try {
      await apiFetch('/api/mcp/servers', {
        method: 'POST',
        body: JSON.stringify({
          id,
          name,
          transport,
          command: transport === 'stdio' ? command : '',
          args: transport === 'stdio' && draft.args.trim() ? draft.args.trim().split(/\s+/) : [],
          env: transport === 'stdio' ? parseEnv(draft.env) : {},
          url: transport === 'stdio' ? '' : url,
          headers: transport === 'stdio' ? {} : parseEnv(draft.headers),
          enabled: true,
        }),
      });
      setDraft(emptyDraft());
      await load();
      onToast(en ? 'MCP server saved' : 'MCP 服务已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'save failed', 'err');
    }
  };

  const test = async (s: McpServer) => {
    setTestingId(s.id);
    try {
      const data = await apiFetch<{ tools: { name: string }[] }>(
        `/api/mcp/servers/${encodeURIComponent(s.id)}/tools`,
        { method: 'POST', body: '{}' },
      );
      setToolCounts((prev) => ({ ...prev, [s.id]: data.tools.length }));
      onToast(en ? `Connected · ${data.tools.length} tools` : `连接成功 · ${data.tools.length} 个工具`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'failed';
      setToolCounts((prev) => ({ ...prev, [s.id]: msg }));
      onToast(msg, 'err');
    } finally {
      setTestingId(null);
    }
  };

  const remove = (s: McpServer) => setPendingDelete(s);

  const confirmRemove = async () => {
    if (!pendingDelete) return;
    await apiFetch(`/api/mcp/servers/${encodeURIComponent(pendingDelete.id)}`, { method: 'DELETE' }).catch(() => {});
    setPendingDelete(null);
    await load();
  };

  const toggle = async (s: McpServer) => {
    await apiFetch('/api/mcp/servers', {
      method: 'POST',
      body: JSON.stringify({ ...s, enabled: !s.enabled }),
    }).catch(() => {});
    await load();
  };

  return (
    <>
    <BottomSheet open={open} title={en ? 'MCP servers' : 'MCP 服务器'} lang={lang} onClose={onClose}>
      <div className="p-4 space-y-3">
        <p className="text-[11.5px] leading-4" style={{ color: 'var(--fg-3)' }}>
          {en
            ? 'Local MCP runs on the hub; HTTP / SSE connect to remote MCP servers. Phones can only use remote ones. Only add servers you trust.'
            : '本地 MCP 在 hub 电脑上运行；HTTP / SSE 可以接远程 MCP。手机端只能用远程。只添加你信任的服务。'}
        </p>

        <div className="space-y-2">
          {servers.map((s) => (
            <div
              key={s.id}
              className="rounded-xl border p-3"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium truncate" style={{ color: 'var(--fg)' }}>
                    {s.name}
                  </div>
                  <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                    {s.transport === 'http' || s.transport === 'sse'
                      ? `${s.transport.toUpperCase()} · ${s.url || ''}`
                      : `${s.command} ${s.args.join(' ')}`}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void test(s)}
                    className="px-2 py-1 rounded-lg text-[11px] cursor-pointer"
                    style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
                  >
                    {testingId === s.id ? '…' : toolCounts[s.id] !== undefined ? String(toolCounts[s.id]) : en ? 'Test' : '测试'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggle(s)}
                    className="px-2 py-1 rounded-lg text-[11px] cursor-pointer"
                    style={{
                      background: s.enabled ? 'var(--accent-weak)' : 'var(--raised)',
                      color: s.enabled ? 'var(--accent)' : 'var(--fg-3)',
                    }}
                  >
                    {s.enabled ? (en ? 'On' : '启用') : en ? 'Off' : '停用'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(s)}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                    style={{ color: 'var(--fg-3)' }}
                    aria-label={en ? 'Delete' : '删除'}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
          {servers.length === 0 && (
            <div className="text-[12px] text-center py-4" style={{ color: 'var(--fg-3)' }}>
              {en ? 'No MCP servers yet.' : '还没有 MCP 服务器。'}
            </div>
          )}
        </div>

        <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--divider)' }}>
          <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Add server' : '添加服务器'}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['stdio', en ? 'Local' : '本地'],
                ['http', 'HTTP'],
                ['sse', 'SSE'],
              ] as const
            )
              .filter(([k]) => !nativeOnlyRemote || k !== 'stdio')
              .map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, transport: k }))}
                  className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer"
                  style={{
                    borderColor: draft.transport === k ? 'var(--accent)' : 'var(--divider)',
                    background: draft.transport === k ? 'var(--accent-weak)' : 'var(--input)',
                    color: draft.transport === k ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {label}
                </button>
              ))}
          </div>
          <input
            value={draft.name}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
            placeholder={en ? 'Name' : '名称'}
            className="w-full min-h-[40px] px-3 rounded-xl border text-[13px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          {draft.transport === 'stdio' ? (
            <>
              <input
                value={draft.command}
                onChange={(e) => setDraft((d) => ({ ...d, command: e.target.value }))}
                placeholder={en ? 'Command (e.g. npx)' : '命令（例如 npx）'}
                className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <input
                value={draft.args}
                onChange={(e) => setDraft((d) => ({ ...d, args: e.target.value }))}
                placeholder={en ? 'Arguments (space separated)' : '参数（空格分隔）'}
                className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <textarea
                value={draft.env}
                onChange={(e) => setDraft((d) => ({ ...d, env: e.target.value }))}
                placeholder={en ? 'Env, one KEY=VALUE per line (optional)' : '环境变量，每行 KEY=VALUE（可选）'}
                rows={3}
                className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px] outline-none resize-y"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </>
          ) : (
            <>
              <input
                value={draft.url}
                onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
                placeholder={en ? 'MCP URL (https://…/mcp)' : 'MCP 地址（https://…/mcp）'}
                className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
              <textarea
                value={draft.headers}
                onChange={(e) => setDraft((d) => ({ ...d, headers: e.target.value }))}
                placeholder={en ? 'Headers, one KEY=VALUE per line (optional)' : '请求头，每行 KEY=VALUE（可选）'}
                rows={3}
                className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px] outline-none resize-y"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </>
          )}
          <button
            type="button"
            onClick={() => void save()}
            className="w-full min-h-[44px] rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            <Plus className="w-4 h-4" />
            {en ? 'Add' : '添加'}
          </button>
        </div>
      </div>
    </BottomSheet>
    <ConfirmDialog
      open={Boolean(pendingDelete)}
      title={en ? 'Delete MCP server?' : '删除 MCP 服务器？'}
      confirmLabel={en ? 'Delete' : '删除'}
      lang={lang}
      onCancel={() => setPendingDelete(null)}
      onConfirm={() => void confirmRemove()}
    >
      <p className="text-[13px] break-words" style={{ color: 'var(--fg-2)' }}>
        {pendingDelete?.name}
      </p>
    </ConfirmDialog>
    </>
  );
};
