import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { BottomSheet, ConfirmDialog } from '../components/ModalSheets';
import { AppHeader, ToggleSwitch } from '../components/UiPrimitives';
import {
  PROVIDER_CATALOG,
  PROVIDER_CATEGORY_LABELS,
  type ProviderCategory,
} from '../data/providerCatalog';
import type { Lang } from '../i18n/translations';
import type { ApiModelConfig, ApiProtocol, ApiProviderConfig } from '../types/sinan';
import { testApiProvider } from '../utils/llmClient';
import { apiFetch } from '../utils/apiClient';

interface ProvidersManagerProps {
  lang: Lang;
  providers: ApiProviderConfig[];
  onBack: () => void;
  onAddProvider: (p: ApiProviderConfig) => void;
  onUpdateProvider: (id: string, patch: Partial<ApiProviderConfig>) => void;
  onDeleteProvider: (id: string) => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

const PROTOCOL_OPTIONS: Array<{ value: ApiProtocol; label: string }> = [
  { value: 'openai-chat', label: 'OpenAI Chat' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
  { value: 'gemini-native', label: 'Gemini Native' },
];

const PROTOCOL_LABEL: Record<ApiProtocol, string> = {
  'openai-chat': 'OpenAI Chat',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'gemini-native': 'Gemini Native',
};

const CATEGORY_ORDER: Array<ProviderCategory | 'all'> = [
  'all',
  'official',
  'cn',
  'gateway',
  'cloud',
  'local',
];

function inferCategory(p: ApiProviderConfig): ProviderCategory {
  const catalogHit = PROVIDER_CATALOG.find(
    (c) => c.id === p.id || c.baseUrl.replace(/\/+$/, '') === p.baseUrl.replace(/\/+$/, ''),
  );
  if (catalogHit) return catalogHit.category;
  if (/127\.0\.0\.1|localhost|azure/i.test(p.baseUrl)) return 'local';
  return 'gateway';
}

export const ProvidersManager: React.FC<ProvidersManagerProps> = ({
  lang,
  providers,
  onBack,
  onAddProvider,
  onUpdateProvider,
  onDeleteProvider,
  onToast,
}) => {
  const en = lang === 'en';
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [newModelInput, setNewModelInput] = useState('');
  const [newModelReasoning, setNewModelReasoning] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchModelError, setFetchModelError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ProviderCategory | 'all'>('all');

  const [addOpen, setAddOpen] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState('custom');
  const [draftName, setDraftName] = useState('');
  const [draftProtocol, setDraftProtocol] = useState<ApiProtocol>('openai-chat');
  const [draftUrl, setDraftUrl] = useState('');
  const [draftKey, setDraftKey] = useState('');
  const [draftModels, setDraftModels] = useState('deepseek-chat, deepseek-reasoner');
  const [draftErr, setDraftErr] = useState('');
  const [discoveredModels, setDiscoveredModels] = useState<string[] | null>(null);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ApiProviderConfig | null>(null);

  const editingProvider = providers.find((p) => p.id === editingId) ?? null;

  const missingPresets = useMemo(() => {
    const existingIds = new Set(providers.map((p) => p.id));
    return PROVIDER_CATALOG.filter((spec) => !existingIds.has(spec.id));
  }, [providers]);

  const filteredProviders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return providers.filter((p) => {
      if (category !== 'all' && inferCategory(p) !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.baseUrl.toLowerCase().includes(q) ||
        p.protocol.toLowerCase().includes(q) ||
        p.models.some((m) => m.id.toLowerCase().includes(q))
      );
    });
  }, [providers, category, query]);

  // 还没添加的模板：空列表时直接以卡片展示，别让用户对着"没有匹配的供应商"发呆
  const catalogMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PROVIDER_CATALOG.filter((spec) => {
      if (category !== 'all' && spec.category !== category) return false;
      if (!q) return true;
      return (
        spec.name.zh.toLowerCase().includes(q) ||
        spec.name.en.toLowerCase().includes(q) ||
        spec.baseUrl.toLowerCase().includes(q) ||
        spec.models.some((m) => m.id.toLowerCase().includes(q))
      );
    }).filter((spec) => !providers.some((p) => p.id === spec.id));
  }, [providers, category, query]);

  const applyPresetToDraft = (presetId: string) => {
    setSelectedPresetId(presetId);
    setDraftErr('');
    if (presetId === 'custom') {
      setDraftName(en ? 'Custom API' : '自定义 API');
      setDraftProtocol('openai-chat');
      setDraftUrl('');
      setDraftKey('');
      setDraftModels('gpt-4o');
      return;
    }
    const spec = PROVIDER_CATALOG.find((c) => c.id === presetId);
    if (!spec) return;
    setDraftName(spec.name[lang]);
    setDraftProtocol(spec.protocol);
    setDraftUrl(spec.baseUrl);
    setDraftKey('');
    setDraftModels(spec.models.map((m) => m.id).join(', '));
  };

  const detectProtocol = (url: string): ApiProtocol => {
    const u = url.toLowerCase();
    if (u.includes('anthropic')) return 'anthropic-messages';
    if (u.includes('googleapis') || u.includes('generativelanguage')) return 'gemini-native';
    return 'openai-chat';
  };

  const deriveName = (url: string, presetId: string): string => {
    const spec = PROVIDER_CATALOG.find((c) => c.id === presetId);
    if (spec) return spec.name[lang];
    try {
      const host = new URL(url.startsWith('http') ? url : `https://${url}`).hostname;
      return host.replace(/^api\./, '').replace(/^www\./, '');
    } catch {
      return en ? 'Custom API' : '自定义 API';
    }
  };

  const fetchModels = async () => {
    const url = draftUrl.trim();
    if (!url) {
      setDraftErr(en ? 'Enter Base URL first' : '先填 Base URL');
      return;
    }
    setDiscovering(true);
    setDraftErr('');
    try {
      const data = await apiFetch<{ models: string[] }>('/api/providers/models', {
        method: 'POST',
        body: JSON.stringify({ protocol: detectProtocol(url), baseUrl: url, apiKey: draftKey.trim() }),
      });
      const list = Array.isArray(data.models) ? data.models : [];
      setDiscoveredModels(list);
      setSelectedModels(list.slice(0, 1));
      if (!list.length) setDraftErr(en ? 'No models returned' : '这个地址没有返回模型，检查 URL 和 Key');
    } catch (err) {
      setDraftErr(err instanceof Error ? err.message : 'failed');
    } finally {
      setDiscovering(false);
    }
  };

  const openAddDialog = (presetId = 'custom') => {
    setDiscoveredModels(null);
    setSelectedModels([]);
    applyPresetToDraft(presetId);
    setAddOpen(true);
  };

  const handleTest = async (p: ApiProviderConfig) => {
    setTestingId(p.id);
    const res = await testApiProvider(p, lang);
    setTestingId(null);
    onUpdateProvider(p.id, {
      lastTested: res.ok ? (en ? 'Passed just now' : '刚刚通过') : en ? 'Test failed' : '测试失败',
      lastTestOk: res.ok,
    });
    onToast(res.detail, res.ok ? 'ok' : 'err');
    if (res.ok && res.discoveredModels?.length) {
      const existingIds = new Set(p.models.map((m) => m.id));
      const added = res.discoveredModels
        .filter((id) => !existingIds.has(id))
        .slice(0, 4)
        .map((id) => ({ id, supportsReasoning: /r1|reason|o3|o1|think|pro/i.test(id) }));
      if (added.length) {
        onUpdateProvider(p.id, { models: [...p.models, ...added] });
      }
    }
  };

  const configuredKeyCount = providers.filter((p) => p.hasKey || p.apiKey.trim()).length;

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader
        title={en ? 'API & Models' : 'API 与模型'}
        sub={
          en
            ? `${providers.length} providers · ${configuredKeyCount} keyed · ${providers.reduce((n, p) => n + p.models.length, 0)} models`
            : `${providers.length} 个供应商 · ${configuredKeyCount} 已配 Key · ${providers.reduce((n, p) => n + p.models.length, 0)} 个模型`
        }
        lang={lang}
        onBack={onBack}
        right={
          <button
            type="button"
            onClick={() => openAddDialog('custom')}
            aria-label={en ? 'Add API' : '添加 API'}
            className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <Plus className="w-[22px] h-[22px]" />
          </button>
        }
      />

      <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
        <div className="max-w-4xl mx-auto w-full space-y-3">
          {/* Search + Category Filter */}
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
            <div
              className="flex-1 min-h-[38px] px-3 rounded-xl border flex items-center gap-2"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={en ? 'Search providers, base URL, or model ID…' : '搜索供应商、Base URL 或模型 ID…'}
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13px]"
                style={{ color: 'var(--fg)' }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={en ? 'Clear search' : '清空搜索'}
                  className="p-0.5 cursor-pointer"
                  style={{ color: 'var(--fg-3)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
            {CATEGORY_ORDER.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className="min-h-[32px] px-3 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  style={{
                    borderColor: active ? 'var(--accent)' : 'var(--divider)',
                    background: active ? 'var(--accent-weak)' : 'var(--raised)',
                    color: active ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {PROVIDER_CATEGORY_LABELS[cat][lang]}
                </button>
              );
            })}
          </div>

          {/* Quick-add strip for unconfigured templates & Custom */}
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5">
            {missingPresets.slice(0, 6).map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => openAddDialog(tpl.id)}
                className="min-h-[32px] px-2.5 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer"
                style={{ borderColor: 'var(--divider)', background: 'var(--input)', color: 'var(--fg)' }}
              >
                <Plus className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>{tpl.name[lang]}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => openAddDialog('custom')}
              className="min-h-[32px] px-2.5 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer"
              style={{ borderColor: 'var(--divider)', background: 'var(--input)', color: 'var(--fg)' }}
            >
              <Plus className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
              <span>{en ? 'Custom / Preset' : '新增 / 自定义'}</span>
            </button>
          </div>

          {filteredProviders.length === 0 ? (
            catalogMatches.length > 0 ? (
              <div className="space-y-2">
                <div className="text-[12px] px-1" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'Nothing added yet — pick a template to add:' : '还没有添加供应商，从下面的模板里选一个：'}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {catalogMatches.map((spec) => (
                    <button
                      key={spec.id}
                      type="button"
                      onClick={() => openAddDialog(spec.id)}
                      className="rounded-2xl border px-3.5 py-2.5 text-left cursor-pointer"
                      style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                          {spec.name[lang]}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11.5px] shrink-0" style={{ color: 'var(--accent)' }}>
                          <Plus className="w-3.5 h-3.5" />
                          {en ? 'Add' : '添加'}
                        </span>
                      </div>
                      <div className="font-mono-tabular text-[11px] truncate mt-1" style={{ color: 'var(--fg-3)' }}>
                        {spec.baseUrl}
                      </div>
                      <div className="text-[11px] mt-1" style={{ color: 'var(--fg-3)' }}>
                        {PROVIDER_CATEGORY_LABELS[spec.category][lang]} · {spec.models.length} {en ? 'models' : '个模型'}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div
                className="rounded-2xl border py-10 text-center space-y-2"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
              >
                <div className="text-[13.5px]" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'No matching providers' : '没有匹配的供应商'}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setCategory('all');
                  }}
                  className="min-h-[34px] px-3.5 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                >
                  {en ? 'Reset filters' : '重置筛选'}
                </button>
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {filteredProviders.map((p) => {
                const hasKey = Boolean(p.hasKey || p.apiKey.trim());
                const visibleModels = p.models.slice(0, 3);
                const extraCount = p.models.length - visibleModels.length;
                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border px-3.5 py-2.5 space-y-2"
                    style={{
                      background: 'var(--raised)',
                      borderColor: 'var(--divider)',
                      opacity: p.enabled ? 1 : 0.65,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setNewModelInput('');
                          setNewModelReasoning(false);
                          setEditingId(p.id);
                        }}
                        className="flex-1 min-w-0 text-left flex items-center gap-2 cursor-pointer"
                      >
                        <Globe className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                        <div className="min-w-0">
                          <div className="text-[14.5px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                            {p.name}
                          </div>
                          <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                            {PROTOCOL_LABEL[p.protocol]} · {p.baseUrl}
                          </div>
                        </div>
                      </button>
                      <ToggleSwitch
                        checked={p.enabled}
                        label={en ? `Enable ${p.name}` : `启用 ${p.name}`}
                        onChange={(next) => onUpdateProvider(p.id, { enabled: next })}
                      />
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {visibleModels.map((m) => (
                        <span
                          key={m.id}
                          className="px-2 py-0.5 rounded-md font-mono-tabular text-[11px] border max-w-full truncate"
                          style={{
                            background: 'var(--input)',
                            borderColor: 'var(--divider)',
                            color: 'var(--fg-2)',
                          }}
                        >
                          {m.id}
                        </span>
                      ))}
                      {extraCount > 0 && (
                        <span
                          className="px-2 py-0.5 rounded-md font-mono-tabular text-[11px] border"
                          style={{
                            background: 'var(--input)',
                            borderColor: 'var(--divider)',
                            color: 'var(--fg-3)',
                          }}
                        >
                          +{extraCount}
                        </span>
                      )}
                    </div>

                    <div
                      className="pt-2 border-t flex items-center justify-between gap-2 text-[12px]"
                      style={{ borderColor: 'var(--divider)' }}
                    >
                      <span className="font-mono-tabular" style={{ color: hasKey ? 'var(--ok)' : 'var(--fg-3)' }}>
                        {hasKey
                          ? p.keyPreview
                            ? `${en ? 'Key' : '已配'} ${p.keyPreview}`
                            : en
                              ? 'Key set'
                              : '已配 Key'
                          : en
                            ? 'No key'
                            : '未填 Key'}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={testingId === p.id}
                          onClick={() => handleTest(p)}
                          className="min-h-[32px] px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                        >
                          <RefreshCw className={`w-3 h-3 ${testingId === p.id ? 'sn-spin' : ''}`} />
                          <span>{en ? 'Test' : '测试'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewModelInput('');
                            setNewModelReasoning(false);
                            setEditingId(p.id);
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-0.5 cursor-pointer"
                          style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                        >
                          <span>{en ? 'Edit' : '编辑'}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Edit API & Models */}
      <BottomSheet
        open={!!editingProvider}
        title={editingProvider ? editingProvider.name : ''}
        lang={lang}
        onClose={() => setEditingId(null)}
        rightSlot={
          editingProvider && providers.length > 1 ? (
            <button
              type="button"
              onClick={() => setDeleteTarget(editingProvider)}
              aria-label={en ? 'Delete provider' : '删除接口'}
              className="w-9 h-9 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--err)' }}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          ) : null
        }
      >
        {editingProvider && (
          <div className="space-y-3">
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Name' : '名称'}
              </label>
              <input
                value={editingProvider.name}
                onChange={(e) => onUpdateProvider(editingProvider.id, { name: e.target.value })}
                className="w-full min-h-[42px] px-3 rounded-xl border text-[14px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Protocol' : '接口协议'}
              </label>
              <select
                value={editingProvider.protocol}
                onChange={(e) => onUpdateProvider(editingProvider.id, { protocol: e.target.value as ApiProtocol })}
                className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px]"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                {PROTOCOL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                Base URL
              </label>
              <input
                value={editingProvider.baseUrl}
                onChange={(e) => onUpdateProvider(editingProvider.id, { baseUrl: e.target.value })}
                placeholder="https://api.deepseek.com/v1"
                className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                API Key
              </label>
              <div className="flex items-center gap-2">
                <div
                  className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl border flex items-center gap-2"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                >
                  <KeyRound className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                  <input
                    type={showKeys[editingProvider.id] ? 'text' : 'password'}
                    value={editingProvider.apiKey}
                    onChange={(e) => onUpdateProvider(editingProvider.id, { apiKey: e.target.value })}
                    placeholder={
                      editingProvider.hasKey
                        ? editingProvider.keyPreview || (en ? 'Saved (enter to replace)' : '已加密保存（留空保留）')
                        : 'sk-…'
                    }
                    className="flex-1 min-w-0 bg-transparent border-0 outline-none font-mono-tabular text-[13px]"
                    style={{ color: 'var(--fg)' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setShowKeys((prev) => ({ ...prev, [editingProvider.id]: !prev[editingProvider.id] }))
                  }
                  aria-label={en ? 'Toggle key visibility' : '显示或隐藏 Key'}
                  className="w-11 h-11 rounded-xl border grid place-items-center cursor-pointer"
                  style={{ borderColor: 'var(--divider)', background: 'var(--input)', color: 'var(--fg-2)' }}
                >
                  {showKeys[editingProvider.id] ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="pt-1 border-t" style={{ borderColor: 'var(--divider)' }}>
              <div className="flex items-center justify-between mb-2">
                <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                  {en ? `Models (${editingProvider.models.length})` : `模型（${editingProvider.models.length}）`}
                </div>
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={async () => {
                    setFetchingModels(true);
                    setFetchModelError('');
                    try {
                      const res = await apiFetch<{ models: string[] }>('/api/providers/models', {
                        method: 'POST',
                        body: JSON.stringify({
                          protocol: editingProvider.protocol,
                          baseUrl: editingProvider.baseUrl,
                          apiKey: editingProvider.apiKey,
                          providerId: editingProvider.id,
                        }),
                      });
                      const known = new Set(editingProvider.models.map((m) => m.id));
                      const added = res.models.filter((id) => !known.has(id)).map((id) => ({ id }));
                      if (added.length) {
                        onUpdateProvider(editingProvider.id, {
                          models: [...editingProvider.models, ...added],
                        });
                        onToast(en ? `Fetched ${added.length} models` : `拉取到 ${added.length} 个模型`);
                      } else {
                        onToast(en ? 'No new models' : '没有新模型');
                      }
                    } catch (err) {
                      setFetchModelError(err instanceof Error ? err.message : 'fetch failed');
                    } finally {
                      setFetchingModels(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingModels ? 'animate-spin' : ''}`} />
                  {en ? 'Fetch models' : '拉取模型'}
                </button>
              </div>
              {fetchModelError && (
                <div className="text-[11.5px] mb-2" style={{ color: 'var(--err, #e5534b)' }}>
                  {fetchModelError}
                </div>
              )}
              <div className="space-y-1.5 mb-2.5">
                {editingProvider.models.map((m, idx) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                  >
                    <span className="font-mono-tabular text-[13px] truncate" style={{ color: 'var(--fg)' }}>
                      {m.id}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      <input
                        type="number"
                        min={1}
                        value={m.contextWindow ? Math.round(m.contextWindow / 1000) : ''}
                        onChange={(e) => {
                          const k = Number(e.target.value);
                          const next = editingProvider.models.map((item, i) =>
                            i === idx
                              ? { ...item, contextWindow: k > 0 ? Math.round(k * 1000) : undefined }
                              : item,
                          );
                          onUpdateProvider(editingProvider.id, { models: next });
                        }}
                        placeholder="ctx k"
                        title={en ? 'Context window in thousands (blank = auto)' : '上下文窗口（千 tokens，留空自动）'}
                        className="w-16 min-h-[28px] px-1.5 rounded-lg border font-mono-tabular text-[11px] outline-none"
                        style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = editingProvider.models.map((item, i) =>
                            i === idx ? { ...item, supportsReasoning: !item.supportsReasoning } : item,
                          );
                          onUpdateProvider(editingProvider.id, { models: next });
                        }}
                        className="px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                        style={{
                          background: m.supportsReasoning ? 'var(--accent-weak)' : 'var(--raised)',
                          color: m.supportsReasoning ? 'var(--accent)' : 'var(--fg-3)',
                        }}
                      >
                        {en ? 'Think' : '思考'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = editingProvider.models.filter((_, i) => i !== idx);
                          onUpdateProvider(editingProvider.id, { models: next });
                        }}
                        aria-label={en ? `Delete ${m.id}` : `删除 ${m.id}`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer"
                        style={{ color: 'var(--fg-3)' }}
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                <input
                  value={newModelInput}
                  onChange={(e) => setNewModelInput(e.target.value)}
                  placeholder={en ? 'Model ID' : '模型 ID'}
                  className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <button
                  type="button"
                  onClick={() => setNewModelReasoning((v) => !v)}
                  className="px-2.5 rounded-xl border text-[12px] font-medium cursor-pointer"
                  style={{
                    borderColor: newModelReasoning ? 'var(--accent)' : 'var(--divider)',
                    background: newModelReasoning ? 'var(--accent-weak)' : 'var(--input)',
                    color: newModelReasoning ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {en ? 'Think' : '思考'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = newModelInput.trim();
                    if (!id) return;
                    if (editingProvider.models.some((m) => m.id === id)) {
                      onToast(en ? 'Model already exists' : '模型已存在', 'err');
                      return;
                    }
                    onUpdateProvider(editingProvider.id, {
                      models: [...editingProvider.models, { id, supportsReasoning: newModelReasoning }],
                    });
                    setNewModelInput('');
                    onToast(en ? `Added ${id}` : `已添加 ${id}`);
                  }}
                  className="min-h-[40px] px-3 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {en ? 'Add' : '添加'}
                </button>
              </div>
            </div>

            <div className="pt-2 flex gap-2">
              <button
                type="button"
                disabled={testingId === editingProvider.id}
                onClick={() => handleTest(editingProvider)}
                className="flex-1 min-h-[44px] rounded-xl border text-[13.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                <RefreshCw className={`w-4 h-4 ${testingId === editingProvider.id ? 'sn-spin' : ''}`} />
                <span>{en ? 'Test' : '测试'}</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="flex-1 min-h-[44px] rounded-xl text-[13.5px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                <Check className="w-4 h-4" />
                <span>{en ? 'Done' : '完成'}</span>
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* Add API Dialog */}
      <ConfirmDialog
        open={addOpen}
        title={en ? 'Add API Provider' : '新增 API'}
        confirmLabel={en ? 'Add' : '添加'}
        lang={lang}
        onCancel={() => setAddOpen(false)}
        onConfirm={() => {
          const url = draftUrl.trim();
          if (!url) {
            setDraftErr(en ? 'Base URL is required' : 'Base URL 必填');
            return;
          }
          if (!selectedModels.length) {
            setDraftErr(en ? 'Fetch models, then pick one' : '先获取模型，再选一个');
            return;
          }
          const name = deriveName(url, selectedPresetId);
          const models: ApiModelConfig[] = selectedModels.map((id) => ({
            id,
            supportsReasoning: /r1|reason|o3|o1|opus|sonnet|pro|think|grok-3|m3|max/i.test(id),
          }));
          onAddProvider({
            id: `prov-${Date.now().toString(36)}`,
            name,
            protocol: detectProtocol(url),
            baseUrl: url,
            apiKey: draftKey.trim(),
            enabled: true,
            models,
          });
          setAddOpen(false);
          onToast(en ? `Added ${name}` : `已添加 ${name}`);
        }}
      >
        <div className="space-y-2.5">
          <div>
            <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              Base URL
            </label>
            <input
              value={draftUrl}
              onChange={(e) => {
                setDraftUrl(e.target.value);
                setDraftErr('');
                setDiscoveredModels(null);
                setSelectedModels([]);
              }}
              placeholder="https://api.deepseek.com/v1"
              className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              API Key
            </label>
            <input
              type="password"
              value={draftKey}
              onChange={(e) => {
                setDraftKey(e.target.value);
                setDraftErr('');
                setDiscoveredModels(null);
                setSelectedModels([]);
              }}
              placeholder="sk-…"
              className="w-full min-h-[40px] px-3 rounded-xl border font-mono-tabular text-[12.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
          </div>

          <button
            type="button"
            onClick={() => void fetchModels()}
            disabled={discovering || !draftUrl.trim()}
            className="w-full min-h-[38px] rounded-xl border text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
            style={{ borderColor: 'var(--divider)', background: 'var(--input)', color: 'var(--fg)' }}
          >
            {discovering ? (en ? 'Fetching…' : '获取中…') : en ? 'Fetch models' : '获取模型'}
          </button>

          {discoveredModels && discoveredModels.length > 0 && (
            <div className="rounded-xl border p-2.5 space-y-1 max-h-[190px] overflow-auto sn-scroll" style={{ borderColor: 'var(--divider)', background: 'var(--input)' }}>
              <div className="text-[10.5px] mb-1" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Pick the model to use' : '选择要用的模型'}
              </div>
              {discoveredModels.map((id) => {
                const active = selectedModels.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() =>
                      setSelectedModels((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
                    }
                    className="w-full flex items-center gap-2 px-1.5 py-1 rounded-lg text-left cursor-pointer"
                    style={{ background: active ? 'var(--accent-weak)' : 'transparent' }}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0"
                      style={{ borderColor: active ? 'var(--accent)' : 'var(--divider)', background: active ? 'var(--accent)' : 'transparent' }}
                    >
                      {active && <Check className="w-2.5 h-2.5" style={{ color: 'var(--on-accent)' }} />}
                    </span>
                    <span className="font-mono-tabular text-[12px] truncate" style={{ color: 'var(--fg)' }}>
                      {id}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {draftErr && (
            <div className="text-[12px]" style={{ color: 'var(--err)' }}>
              {draftErr}
            </div>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!deleteTarget}
        title={en ? 'Delete provider?' : '删除接口？'}
        description={deleteTarget ? (en ? `Delete ${deleteTarget.name}` : `删除 ${deleteTarget.name}`) : undefined}
        confirmLabel={en ? 'Delete' : '删除'}
        lang={lang}
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          const targetId = deleteTarget.id;
          setDeleteTarget(null);
          setEditingId(null);
          onDeleteProvider(targetId);
          onToast(en ? 'Deleted' : '已删除');
        }}
      />
    </div>
  );
};
