import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Download, FolderSearch, Plus, Trash2, Upload } from 'lucide-react';
import { ConfirmDialog } from '../components/ModalSheets';
import { AppHeader, ToggleSwitch } from '../components/UiPrimitives';
import type { Lang } from '../i18n/translations';
import { apiFetch } from '../utils/apiClient';
import { isMobileClient, useIsMobileClient } from '../utils/platform';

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

interface ParsedCandidate {
  id?: string;
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  url: string;
  blockedOnMobile?: boolean;
}

interface DiscoveredServer {
  key: string;
  source: string;
  name: string;
  transport: 'stdio' | 'http' | 'sse';
  command: string;
  args: string[];
  url: string;
  envKeys: string[];
  headerKeys: string[];
  alreadyExists: boolean;
}

interface McpServersViewProps {
  lang: Lang;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

const emptyDraft = (mobile: boolean) => ({
  id: '',
  name: '',
  transport: (mobile ? 'http' : 'stdio') as 'stdio' | 'http' | 'sse',
  command: '',
  args: '',
  env: '',
  url: '',
  headers: '',
});

export const McpServersView: React.FC<McpServersViewProps> = ({ lang, onBack, onToast }) => {
  const en = lang === 'en';
  const isMobile = useIsMobileClient();
  const [servers, setServers] = useState<McpServer[]>([]);
  const [mode, setMode] = useState<'manual' | 'import' | 'discover'>('manual');
  const [draft, setDraft] = useState(() => emptyDraft(isMobileClient()));
  const [testingId, setTestingId] = useState<string | null>(null);
  const [toolCounts, setToolCounts] = useState<Record<string, number | string>>({});
  const [deleteTarget, setDeleteTarget] = useState<McpServer | null>(null);

  // Import JSON / Chatbox deep link state
  const [importText, setImportText] = useState('');
  const [importPreview, setImportPreview] = useState<ParsedCandidate[]>([]);
  const [importSelected, setImportSelected] = useState<Record<number, boolean>>({});
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // PC local config discovery state
  const [discovered, setDiscovered] = useState<DiscoveredServer[]>([]);
  const [discoverLoaded, setDiscoverLoaded] = useState(false);
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverSelected, setDiscoverSelected] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (isMobile) {
      setDraft((d) => (d.transport === 'stdio' ? { ...d, transport: 'http' } : d));
      setMode((m) => (m === 'discover' ? 'manual' : m));
    }
  }, [isMobile]);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ servers: McpServer[] }>('/api/mcp/servers');
      setServers(data.servers || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'load failed', 'err');
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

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
    const transport = isMobile && draft.transport === 'stdio' ? 'http' : draft.transport;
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
        onToast(en ? 'Public MCP endpoints must use https' : '公网 MCP 请用 https', 'err');
        return;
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
      setDraft(emptyDraft(isMobile));
      await load();
      onToast(en ? 'MCP server saved' : 'MCP 服务已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'save failed', 'err');
    }
  };

  const previewImport = async (rawOverride?: string) => {
    const raw = (rawOverride ?? importText).trim();
    if (!raw) {
      onToast(en ? 'Paste JSON or chatbox:// link first' : '请先粘贴配置 JSON 或 chatbox:// 链接', 'warn');
      return;
    }
    setImporting(true);
    try {
      const data = await apiFetch<{ candidates: ParsedCandidate[] }>('/api/mcp/import', {
        method: 'POST',
        body: JSON.stringify({ raw, dryRun: true }),
      });
      const list = data.candidates || [];
      setImportPreview(list);
      const sel: Record<number, boolean> = {};
      list.forEach((c, idx) => {
        if (!c.blockedOnMobile) sel[idx] = true;
      });
      setImportSelected(sel);
    } catch (err) {
      setImportPreview([]);
      onToast(err instanceof Error ? err.message : 'parse failed', 'err');
    } finally {
      setImporting(false);
    }
  };

  const commitImport = async () => {
    const selectedIndices = importPreview
      .map((c, idx) => (importSelected[idx] && !c.blockedOnMobile ? idx : -1))
      .filter((idx) => idx >= 0);
    if (!selectedIndices.length) {
      onToast(en ? 'Select at least one item' : '请至少选择一项', 'warn');
      return;
    }
    setImporting(true);
    try {
      const res = await apiFetch<{ servers: McpServer[]; skippedLocal?: string[] }>('/api/mcp/import', {
        method: 'POST',
        body: JSON.stringify({ raw: importText, selectedIndices }),
      });
      const count = res.servers?.length || 0;
      const skipped = res.skippedLocal?.length || 0;
      setImportText('');
      setImportPreview([]);
      setImportSelected({});
      await load();
      onToast(
        skipped
          ? en
            ? `Imported ${count}, skipped ${skipped} PC-only`
            : `已导入 ${count} 个，跳过 ${skipped} 个仅 PC 服务`
          : en
            ? `Imported ${count} MCP servers`
            : `已导入 ${count} 个 MCP 服务`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'import failed', 'err');
    } finally {
      setImporting(false);
    }
  };

  const scanLocal = async () => {
    if (isMobile) return;
    setDiscoverBusy(true);
    try {
      const data = await apiFetch<{ discovered: DiscoveredServer[] }>('/api/mcp/discover');
      const list = data.discovered || [];
      setDiscovered(list);
      setDiscoverLoaded(true);
      const sel: Record<string, boolean> = {};
      list.forEach((item) => {
        if (!item.alreadyExists) sel[item.key] = true;
      });
      setDiscoverSelected(sel);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'scan failed', 'err');
    } finally {
      setDiscoverBusy(false);
    }
  };

  const importDiscovered = async () => {
    const keys = Object.entries(discoverSelected)
      .filter(([, checked]) => checked)
      .map(([k]) => k);
    if (!keys.length) {
      onToast(en ? 'Select at least one server' : '请先勾选要导入的服务', 'warn');
      return;
    }
    setDiscoverBusy(true);
    try {
      const res = await apiFetch<{ servers: McpServer[] }>('/api/mcp/discover/import', {
        method: 'POST',
        body: JSON.stringify({ keys }),
      });
      await load();
      await scanLocal();
      onToast(en ? `Imported ${res.servers?.length || 0}` : `已导入 ${res.servers?.length || 0} 个本机 MCP`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'import failed', 'err');
    } finally {
      setDiscoverBusy(false);
    }
  };

  const test = async (s: McpServer) => {
    const isLocal = s.transport !== 'http' && s.transport !== 'sse';
    if (isMobile && isLocal) {
      onToast(en ? 'Local MCP is only available on PC' : '本地 MCP 仅 PC 端可用', 'warn');
      return;
    }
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

  const toggle = async (s: McpServer) => {
    const isLocal = s.transport !== 'http' && s.transport !== 'sse';
    if (isMobile && isLocal) {
      onToast(en ? 'Local MCP is PC-only' : '本地 MCP 仅 PC 端可用', 'warn');
      return;
    }
    await apiFetch('/api/mcp/servers', {
      method: 'POST',
      body: JSON.stringify({ ...s, enabled: !s.enabled }),
    }).catch(() => {});
    await load();
  };

  const confirmRemove = async () => {
    if (!deleteTarget) return;
    await apiFetch(`/api/mcp/servers/${encodeURIComponent(deleteTarget.id)}`, { method: 'DELETE' }).catch(() => {});
    setDeleteTarget(null);
    await load();
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader
        title={en ? 'MCP servers' : 'MCP 服务器'}
        sub={
          isMobile
            ? en
              ? 'Mobile · HTTP / SSE only'
              : '手机端 · 仅远程 HTTP / SSE'
            : en
              ? 'PC · Local stdio + HTTP / SSE'
              : 'PC 端 · 支持本地 stdio 与远程'
        }
        lang={lang}
        onBack={onBack}
      />

      <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
        <div className="max-w-3xl mx-auto w-full space-y-4">
          {servers.length > 0 && (
            <div
              className="rounded-2xl border overflow-hidden divide-y"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              {servers.map((s) => {
                const isLocal = s.transport !== 'http' && s.transport !== 'sse';
                const disabledOnMobile = isMobile && isLocal;
                return (
                  <div key={s.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-medium truncate" style={{ color: 'var(--fg)' }}>
                          {s.name}
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] shrink-0"
                          style={{
                            background: 'var(--input)',
                            color: disabledOnMobile ? 'var(--warn)' : 'var(--fg-3)',
                          }}
                        >
                          {isLocal ? (disabledOnMobile ? (en ? 'PC only' : '仅 PC') : 'stdio') : s.transport?.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-[11.5px] font-mono-tabular truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                        {isLocal ? `${s.command} ${s.args.join(' ')}` : s.url || ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={disabledOnMobile}
                        onClick={() => void test(s)}
                        className="px-2.5 py-1 rounded-lg border text-[11.5px] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                      >
                        {testingId === s.id
                          ? '…'
                          : toolCounts[s.id] !== undefined
                            ? String(toolCounts[s.id])
                            : en
                              ? 'Test'
                              : '测试'}
                      </button>
                      <ToggleSwitch
                        checked={disabledOnMobile ? false : s.enabled}
                        disabled={disabledOnMobile}
                        label={s.name}
                        onChange={() => void toggle(s)}
                      />
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(s)}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                        style={{ color: 'var(--fg-3)' }}
                        aria-label={en ? 'Delete' : '删除'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Add / Import / Discover Card */}
          <div
            className="rounded-2xl border p-4 space-y-3"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
          >
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['manual', en ? 'Manual' : '手动添加'],
                  ['import', en ? 'JSON / Link' : 'JSON / 链接导入'],
                  ['discover', isMobile ? (en ? 'Scan (PC)' : '扫描 (仅 PC)') : en ? 'Scan Local' : '扫描本机'],
                ] as const
              ).map(([k, label]) => {
                const blocked = isMobile && k === 'discover';
                const active = mode === k;
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={blocked}
                    onClick={() => {
                      setMode(k);
                      if (k === 'discover' && !discoverLoaded && !isMobile) void scanLocal();
                    }}
                    className="min-h-[36px] rounded-xl border text-[12px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--divider)',
                      background: active ? 'var(--accent-weak)' : 'var(--input)',
                      color: active ? 'var(--accent)' : 'var(--fg-2)',
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {mode === 'manual' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['stdio', en ? 'Local (PC)' : '本地 (PC)'],
                      ['http', 'HTTP'],
                      ['sse', 'SSE'],
                    ] as const
                  ).map(([k, label]) => {
                    const blocked = isMobile && k === 'stdio';
                    const active = draft.transport === k && !blocked;
                    return (
                      <button
                        key={k}
                        type="button"
                        disabled={blocked}
                        onClick={() => setDraft((d) => ({ ...d, transport: k }))}
                        className="min-h-[34px] rounded-xl border text-[12px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        style={{
                          borderColor: active ? 'var(--accent)' : 'var(--divider)',
                          background: active ? 'var(--accent-weak)' : 'var(--input)',
                          color: active ? 'var(--accent)' : 'var(--fg-2)',
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder={en ? 'Name' : '名称'}
                  className="w-full min-h-[40px] px-3 rounded-xl border text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                {draft.transport === 'stdio' && !isMobile ? (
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
                      placeholder={en ? 'Env, KEY=VALUE per line (optional)' : '环境变量，每行 KEY=VALUE（可选）'}
                      rows={2}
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
                      placeholder={en ? 'Headers, KEY=VALUE per line (optional)' : '请求头，每行 KEY=VALUE（可选）'}
                      rows={2}
                      className="w-full px-3 py-2 rounded-xl border font-mono-tabular text-[12px] outline-none resize-y"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    />
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void save()}
                  className="w-full min-h-[44px] rounded-xl text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  <Plus className="w-4 h-4" />
                  <span>{en ? 'Add' : '添加'}</span>
                </button>
              </div>
            )}

            {mode === 'import' && (
              <div className="space-y-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const txt = String(reader.result || '');
                      setImportText(txt);
                      void previewImport(txt);
                    };
                    reader.readAsText(file);
                  }}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Supports mcpServers JSON, chatbox://mcp/install?server=… or URL'
                      : '支持 mcpServers JSON、chatbox:// 链接或远程 URL'}
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg border text-[12px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{en ? 'File' : '选文件'}</span>
                  </button>
                </div>
                <textarea
                  value={importText}
                  onChange={(e) => {
                    setImportText(e.target.value);
                    setImportPreview([]);
                  }}
                  rows={5}
                  placeholder={'{\n  "mcpServers": {\n    "docs": { "url": "https://example.com/mcp" }\n  }\n}\n或 chatbox://mcp/install?server=...'}
                  className="w-full p-3 rounded-xl border font-mono-tabular text-[12px] outline-none resize-y"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />

                {importPreview.length > 0 && (
                  <div
                    className="rounded-xl border divide-y overflow-hidden"
                    style={{ background: 'var(--bg)', borderColor: 'var(--divider)' }}
                  >
                    {importPreview.map((item, idx) => {
                      const blocked = Boolean(item.blockedOnMobile);
                      return (
                        <label
                          key={`${item.name}-${idx}`}
                          className={`px-3 py-2 flex items-center gap-2.5 text-[12.5px] ${
                            blocked ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={blocked}
                            checked={Boolean(importSelected[idx]) && !blocked}
                            onChange={(e) =>
                              setImportSelected((prev) => ({ ...prev, [idx]: e.target.checked }))
                            }
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium truncate" style={{ color: 'var(--fg)' }}>
                                {item.name}
                              </span>
                              <span
                                className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px]"
                                style={{
                                  background: 'var(--input)',
                                  color: blocked ? 'var(--warn)' : 'var(--fg-3)',
                                }}
                              >
                                {blocked ? (en ? 'PC only' : '仅 PC · 跳过') : item.transport}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                              {item.transport === 'stdio' ? `${item.command} ${item.args.join(' ')}` : item.url}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void previewImport()}
                    className="flex-1 min-h-[42px] rounded-xl border text-[13px] font-medium cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    {en ? 'Parse' : '解析预览'}
                  </button>
                  <button
                    type="button"
                    disabled={importing || !importPreview.some((c, i) => importSelected[i] && !c.blockedOnMobile)}
                    onClick={() => void commitImport()}
                    className="flex-1 min-h-[42px] rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                    style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                  >
                    <Download className="w-4 h-4" />
                    <span>{en ? 'Import' : '确认导入'}</span>
                  </button>
                </div>
              </div>
            )}

            {mode === 'discover' && !isMobile && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Claude / Cursor / Codex / Gemini / Magpie configs'
                      : '读取本机 Claude / Cursor / Codex / Gemini / Magpie 配置'}
                  </span>
                  <button
                    type="button"
                    disabled={discoverBusy}
                    onClick={() => void scanLocal()}
                    className="px-2.5 py-1.5 rounded-lg border text-[12px] inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    <span>{discoverBusy ? '…' : en ? 'Rescan' : '重新扫描'}</span>
                  </button>
                </div>

                {discovered.length > 0 ? (
                  <div
                    className="rounded-xl border divide-y overflow-hidden"
                    style={{ background: 'var(--bg)', borderColor: 'var(--divider)' }}
                  >
                    {discovered.map((item) => (
                      <label key={item.key} className="px-3 py-2.5 flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(discoverSelected[item.key])}
                          onChange={(e) =>
                            setDiscoverSelected((prev) => ({ ...prev, [item.key]: e.target.checked }))
                          }
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[13px] font-medium truncate" style={{ color: 'var(--fg)' }}>
                              {item.name}
                            </span>
                            <span
                              className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px]"
                              style={{ background: 'var(--input)', color: 'var(--fg-2)' }}
                            >
                              {item.source}
                            </span>
                            <span
                              className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px]"
                              style={{ background: 'var(--input)', color: 'var(--fg-3)' }}
                            >
                              {item.transport}
                            </span>
                            {item.alreadyExists && (
                              <span className="text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
                                {en ? 'Exists' : '已存在'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono-tabular truncate mt-0.5" style={{ color: 'var(--fg-3)' }}>
                            {item.transport === 'stdio' ? `${item.command} ${item.args.join(' ')}` : item.url}
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                ) : (
                  <div className="py-5 text-center text-[12.5px]" style={{ color: 'var(--fg-3)' }}>
                    {discoverBusy
                      ? en
                        ? 'Scanning…'
                        : '扫描中…'
                      : en
                        ? 'No local agent MCP configs found'
                        : '未在本机发现可导入的 Agent MCP 配置'}
                  </div>
                )}

                {discovered.length > 0 && (
                  <button
                    type="button"
                    disabled={discoverBusy || !Object.values(discoverSelected).some(Boolean)}
                    onClick={() => void importDiscovered()}
                    className="w-full min-h-[42px] rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                    style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                  >
                    <Check className="w-4 h-4" />
                    <span>{en ? 'Import selected' : '导入选中服务'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={en ? 'Delete MCP server?' : '删除 MCP 服务？'}
        description={deleteTarget?.name}
        confirmLabel={en ? 'Delete' : '删除'}
        lang={lang}
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmRemove()}
      />
    </div>
  );
};
