import React, { useEffect, useState } from 'react';
import {
  BookHeart,
  Check,
  FileText,
  MoonStar,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { Lang } from '../i18n/translations';
import type { LivingMemoryOverview } from '../types/sinan';
import {
  addMemoryNoteApi,
  applyMemoryProposalApi,
  fetchMemoryOverview,
  rejectMemoryProposalApi,
  runMemoryDreamApi,
  searchMemoryRecallApi,
  updateMemoryProfile,
} from '../utils/llmClient';
import { BottomSheet } from './ModalSheets';
import { apiFetch } from '../utils/apiClient';

type SheetTab = 'persona' | 'today' | 'longterm';

interface LivingMemorySheetProps {
  open: boolean;
  lang: Lang;
  overview: LivingMemoryOverview | null;
  activeProviderId?: string;
  onClose: () => void;
  onOverviewChange: (next: LivingMemoryOverview) => void;
  onProposalResolved?: (proposalId: string, status: 'applied' | 'rejected') => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

export const LivingMemorySheet: React.FC<LivingMemorySheetProps> = ({
  open,
  lang,
  overview,
  activeProviderId,
  onClose,
  onOverviewChange,
  onProposalResolved,
  onToast,
}) => {
  const en = lang === 'en';
  const [tab, setTab] = useState<SheetTab>('persona');
  const [loading, setLoading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [dreaming, setDreaming] = useState(false);

  const [agentName, setAgentName] = useState('');
  const [userName, setUserName] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [dreamEnabled, setDreamEnabled] = useState(true);
  const [dreamHour, setDreamHour] = useState(3);
  const [embProvider, setEmbProvider] = useState('auto');
  const [embModel, setEmbModel] = useState('');
  const [embIndexed, setEmbIndexed] = useState(0);
  const [embResolved, setEmbResolved] = useState<{ providerName: string; modelId: string; auto: boolean } | null>(null);
  const [embBusy, setEmbBusy] = useState(false);
  const [providers, setProviders] = useState<{ id: string; name: string; hasKey?: boolean }[]>([]);
  const [gitEnabled, setGitEnabled] = useState(false);
  const [gitRemote, setGitRemote] = useState('');
  const [gitBranch, setGitBranch] = useState('main');
  const [gitLast, setGitLast] = useState('');
  const [gitBusy, setGitBusy] = useState(false);
  const [identity, setIdentity] = useState('');
  const [relationship, setRelationship] = useState('');
  const [voice, setVoice] = useState('');
  const [coreValues, setCoreValues] = useState('');

  const [newNote, setNewNote] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [recallQuery, setRecallQuery] = useState('');
  const [recallHits, setRecallHits] = useState<
    Array<{ file: string; line: number; text: string; score: number }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void fetchMemoryOverview()
      .then((data) => onOverviewChange(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open, onOverviewChange]);

  useEffect(() => {
    if (!open) return;
    void apiFetch<{
      config: { providerId: string; modelId: string } | null;
      resolved: { providerName: string; modelId: string; auto: boolean } | null;
      indexed: number;
    }>('/api/memory/embeddings')
      .then((data) => {
        if (data.config?.providerId) setEmbProvider(data.config.providerId);
        if (data.config?.modelId) setEmbModel(data.config.modelId);
        setEmbResolved(data.resolved);
        setEmbIndexed(data.indexed);
      })
      .catch(() => {});
    void apiFetch<{ enabled: boolean; remote: string; branch: string; lastSyncAt?: string }>(
      '/api/memory/git',
    )
      .then((data) => {
        setGitEnabled(Boolean(data.enabled));
        setGitRemote(data.remote || '');
        setGitBranch(data.branch || 'main');
        setGitLast(data.lastSyncAt || '');
      })
      .catch(() => {});
    void apiFetch<{ providers: { id: string; name: string; hasKey?: boolean }[] }>('/api/bootstrap')
      .then((data) => setProviders(data.providers || []))
      .catch(() => {});
  }, [open]);

  useEffect(() => {
    if (!overview) return;
    setAgentName(overview.config.agentName);
    setUserName(overview.config.userName);
    setEnabled(overview.config.enabled);
    setDreamEnabled(overview.config.dreamEnabled);
    setDreamHour(overview.config.dreamHour ?? 3);
    setIdentity(overview.identity);
    setRelationship(overview.relationship);
    setVoice(overview.voice);
    setCoreValues(overview.coreValues);
  }, [overview]);

  const saveEmbedding = async () => {
    try {
      await apiFetch('/api/memory/embeddings', {
        method: 'PUT',
        body: JSON.stringify({ providerId: embProvider || 'auto', modelId: embModel.trim() }),
      });
      const status = await apiFetch<{ resolved: { providerName: string; modelId: string; auto: boolean } | null }>(
        '/api/memory/embeddings',
      );
      setEmbResolved(status.resolved);
      onToast(en ? 'Saved' : '已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'save failed', 'err');
    }
  };

  const reindexEmbeddings = async () => {
    setEmbBusy(true);
    try {
      const data = await apiFetch<{ indexed: number }>('/api/memory/reindex', {
        method: 'POST',
        body: '{}',
      });
      setEmbIndexed(data.indexed);
      onToast(en ? `Indexed ${data.indexed} lines` : `已索引 ${data.indexed} 条`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'reindex failed', 'err');
    } finally {
      setEmbBusy(false);
    }
  };

  const saveGit = async () => {
    try {
      const data = await apiFetch<{ enabled: boolean; remote: string; branch: string }>(
        '/api/memory/git',
        {
          method: 'PUT',
          body: JSON.stringify({ enabled: gitEnabled, remote: gitRemote.trim(), branch: gitBranch.trim() || 'main' }),
        },
      );
      setGitEnabled(data.enabled);
      onToast(en ? 'Git sync settings saved' : 'Git 同步配置已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'save failed', 'err');
    }
  };

  const syncGitNow = async () => {
    setGitBusy(true);
    try {
      const data = await apiFetch<{ ok: boolean; message: string }>('/api/memory/git/sync', {
        method: 'POST',
        body: '{}',
      });
      onToast(data.message, data.ok ? 'ok' : 'err');
      const status = await apiFetch<{ lastSyncAt?: string }>('/api/memory/git');
      setGitLast(status.lastSyncAt || '');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'sync failed', 'err');
    } finally {
      setGitBusy(false);
    }
  };

  const handleSaveProfile = async () => {
    setSavingProfile(true);
    try {
      const updated = await updateMemoryProfile({
        agentName: agentName.trim() || undefined,
        userName: userName.trim() || undefined,
        enabled,
        dreamEnabled,
        dreamHour,
        identity,
        relationship,
        voice,
        coreValues,
      });
      onOverviewChange(updated);
      onToast(en ? 'Companion memory saved' : '伙伴记忆与人设已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Save failed' : '保存失败', 'err');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddNote = async () => {
    const txt = newNote.trim();
    if (!txt) return;
    setAddingNote(true);
    try {
      const res = await addMemoryNoteApi(txt);
      onOverviewChange(res.overview);
      setNewNote('');
      onToast(en ? 'Added to Today.md' : '已记入今日记忆');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Failed' : '记录失败', 'err');
    } finally {
      setAddingNote(false);
    }
  };

  const handleSearchRecall = async () => {
    const q = recallQuery.trim();
    if (!q) {
      setRecallHits([]);
      return;
    }
    setSearching(true);
    try {
      const hits = await searchMemoryRecallApi(q, 12);
      setRecallHits(hits);
    } catch {
      onToast(en ? 'Recall failed' : '检索失败', 'err');
    } finally {
      setSearching(false);
    }
  };

  const handleResolveProposal = async (id: string, approve: boolean) => {
    setResolvingId(id);
    try {
      const res = approve ? await applyMemoryProposalApi(id) : await rejectMemoryProposalApi(id);
      onOverviewChange(res.overview);
      onProposalResolved?.(id, approve ? 'applied' : 'rejected');
      onToast(
        approve
          ? en
            ? 'Written to durable memory'
            : '已确认写入长期记忆'
          : en
            ? 'Proposal ignored'
            : '已忽略提案',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Action failed' : '操作失败', 'err');
    } finally {
      setResolvingId(null);
    }
  };

  const handleDreamNow = async () => {
    setDreaming(true);
    try {
      const res = await runMemoryDreamApi(activeProviderId);
      onOverviewChange(res.overview);
      onToast(
        res.distilledBy === 'llm'
          ? en
            ? 'Nightly dream distilled via LLM'
            : '已由大模型完成梦境蒸馏整理'
          : en
            ? 'Dream rollup saved'
            : '已完成今日记忆整理归档',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Dream failed' : '整理失败', 'err');
    } finally {
      setDreaming(false);
    }
  };

  const pendingProposals = overview?.proposals.filter((p) => p.status === 'pending') || [];

  return (
    <BottomSheet
      open={open}
      title={en ? 'Living Companion Memory' : '伙伴记忆 · Living Memory'}
      lang={lang}
      onClose={onClose}
      rightSlot={
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void fetchMemoryOverview()
              .then((d) => onOverviewChange(d))
              .finally(() => setLoading(false));
          }}
          aria-label={en ? 'Refresh' : '刷新'}
          className="w-9 h-9 inline-flex items-center justify-center rounded-xl cursor-pointer"
          style={{ color: 'var(--fg-2)' }}
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      }
    >
      <div className="space-y-3.5">
        {/* 顶部分段切换 */}
        <div
          className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
        >
          {(
            [
              { id: 'persona', label: en ? 'Persona' : '人设关系' },
              { id: 'today', label: en ? 'Today & Recall' : '今日与检索' },
              {
                id: 'longterm',
                label:
                  pendingProposals.length > 0
                    ? `${en ? 'Memory' : '长期'} (${pendingProposals.length})`
                    : en
                      ? 'Long-Term'
                      : '长期与做梦',
              },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="min-h-[34px] px-2 rounded-lg text-[12.5px] font-medium cursor-pointer transition-colors"
                style={{
                  background: active ? 'var(--raised)' : 'transparent',
                  color: active ? 'var(--accent)' : 'var(--fg-2)',
                  boxShadow: active ? 'var(--shadow-1)' : 'none',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* 1. 人设与关系 */}
        {tab === 'persona' && (
          <div className="space-y-3">
            <div
              className="rounded-xl border divide-y"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <label className="min-h-[44px] px-3 flex items-center justify-between gap-2 cursor-pointer">
                <span className="text-[13px] font-medium" style={{ color: 'var(--fg)' }}>
                  {en ? 'Enable Living Memory in Chat' : '对话开启持久伙伴记忆'}
                </span>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[var(--accent)]"
                />
              </label>
              <label className="min-h-[44px] px-3 py-2 flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex flex-col gap-0.5">
                  <span className="text-[13px] font-medium" style={{ color: 'var(--fg)' }}>
                    {en ? 'Nightly Dream Consolidation' : '夜间做梦整理记忆'}
                  </span>
                  <span className="text-[11px] leading-4" style={{ color: 'var(--fg-2)' }}>
                    {en
                      ? 'Runs once a night on your own API key to distill the day — uses tokens.'
                      : '每晚用你自己的 API key 整理当天记忆，一次调用，会消耗 tokens。'}
                  </span>
                  <span className="text-[11px] leading-4 flex items-center gap-1.5" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Start after' : '几点开始'}
                    <select
                      value={dreamHour}
                      onChange={(e) => setDreamHour(Number(e.target.value))}
                      className="px-1.5 py-0.5 rounded-md border text-[11px]"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {String(h).padStart(2, '0')}:00
                        </option>
                      ))}
                    </select>
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={dreamEnabled}
                  onChange={(e) => setDreamEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[var(--accent)]"
                />
              </label>
            </div>

            <div
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium" style={{ color: 'var(--fg)' }}>
                  {en ? 'Semantic memory search' : '语义记忆检索'}
                </span>
                <span className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {embIndexed} {en ? 'lines indexed' : '条已索引'}
                </span>
              </div>
              <p className="text-[11px] leading-4" style={{ color: 'var(--fg-3)' }}>
                {en
                  ? 'Reuses the API key you already use for Chat. The model must be an embedding model (it outputs vectors, not chat). Leave the model empty to auto-pick. Without a usable API, recall stays keyword-based.'
                  : '直接复用 Chat 那家 API 的 key；这里只填 embedding 模型名（它输出向量，不是聊天模型），留空就按接口自动挑。没有可用 API 时，记忆检索仍走关键词。'}
              </p>
              <div className="flex gap-2">
                <select
                  value={embProvider}
                  onChange={(e) => setEmbProvider(e.target.value)}
                  className="flex-1 min-w-0 min-h-[38px] px-2 rounded-xl border text-[12px]"
                  style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                >
                  <option value="auto">{en ? 'Same as Chat (auto)' : '跟 Chat 用同一个（自动）'}</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.hasKey ? '' : ' (no key)'}
                    </option>
                  ))}
                </select>
                <input
                  value={embModel}
                  onChange={(e) => setEmbModel(e.target.value)}
                  placeholder={en ? 'auto' : '留空自动'}
                  className="flex-1 min-w-0 min-h-[38px] px-2 rounded-xl border font-mono-tabular text-[12px]"
                  style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>
              <p className="text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
                {embResolved
                  ? en
                    ? `Will use ${embResolved.providerName} · ${embResolved.modelId}`
                    : `将使用：${embResolved.providerName} · ${embResolved.modelId}`
                  : en
                    ? 'No usable API yet — add a key in Settings → API & Models.'
                    : '还没有可用的 API——先去「设置 → API 与模型」加一个 key。'}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void saveEmbedding()}
                  className="flex-1 min-h-[36px] rounded-xl text-[12px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {en ? 'Save' : '保存'}
                </button>
                <button
                  type="button"
                  onClick={() => void reindexEmbeddings()}
                  disabled={embBusy || !embResolved}
                  className="flex-1 min-h-[36px] rounded-xl text-[12px] font-semibold cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
                >
                  {embBusy ? (en ? 'Indexing…' : '索引中…') : en ? 'Rebuild index' : '重建索引'}
                </button>
              </div>
            </div>

            <div
              className="rounded-xl border p-3 space-y-2"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium" style={{ color: 'var(--fg)' }}>
                  {en ? 'Git sync for memory' : '记忆仓库 Git 同步'}
                </span>
                <input
                  type="checkbox"
                  checked={gitEnabled}
                  onChange={(e) => setGitEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[var(--accent)]"
                />
              </div>
              <p className="text-[11px] leading-4" style={{ color: 'var(--fg-3)' }}>
                {en
                  ? 'Off by default. When enabled, memory writes are committed and pushed to the remote you set.'
                  : '默认关闭。开启后，记忆写入会在后台提交并推送到你填的远端；不配置就完全不碰 git。'}
              </p>
              <div className="flex gap-2">
                <input
                  value={gitRemote}
                  onChange={(e) => setGitRemote(e.target.value)}
                  placeholder={en ? 'Remote (e.g. git@github.com:you/memory.git)' : '远端地址（可留空，只本地提交）'}
                  className="flex-1 min-w-0 min-h-[38px] px-2 rounded-xl border font-mono-tabular text-[12px]"
                  style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <input
                  value={gitBranch}
                  onChange={(e) => setGitBranch(e.target.value)}
                  placeholder="main"
                  className="w-24 min-h-[38px] px-2 rounded-xl border font-mono-tabular text-[12px]"
                  style={{ background: 'var(--bg)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>
              <div className="flex gap-2 items-center">
                <button
                  type="button"
                  onClick={() => void saveGit()}
                  className="flex-1 min-h-[36px] rounded-xl text-[12px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {en ? 'Save' : '保存'}
                </button>
                <button
                  type="button"
                  onClick={() => void syncGitNow()}
                  disabled={gitBusy || !gitEnabled}
                  className="flex-1 min-h-[36px] rounded-xl text-[12px] font-semibold cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
                >
                  {gitBusy ? '…' : en ? 'Sync now' : '立即同步'}
                </button>
              </div>
              {gitLast && (
                <p className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'Last sync' : '上次同步'}: {new Date(gitLast).toLocaleString()}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Companion Name' : '伙伴名称'}
                </label>
                <input
                  value={agentName}
                  onChange={(e) => setAgentName(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Call You As' : '对你的称呼'}
                </label>
                <input
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  className="w-full min-h-[38px] px-3 rounded-xl border text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Identity (Personality)' : '性格与自我定位 (Identity.md)'}
              </label>
              <textarea
                rows={4}
                value={identity}
                onChange={(e) => setIdentity(e.target.value)}
                className="w-full p-2.5 rounded-xl border text-[12.5px] leading-relaxed outline-none resize-y"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Relationship' : '与你的关系 (Relationship.md)'}
              </label>
              <textarea
                rows={3}
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                className="w-full p-2.5 rounded-xl border text-[12.5px] leading-relaxed outline-none resize-y"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Voice & Tone' : '说话风格 (Voice.md)'}
              </label>
              <textarea
                rows={3}
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full p-2.5 rounded-xl border text-[12.5px] leading-relaxed outline-none resize-y"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[11.5px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Core Values' : '核心原则 (CoreValues.md)'}
              </label>
              <textarea
                rows={3}
                value={coreValues}
                onChange={(e) => setCoreValues(e.target.value)}
                className="w-full p-2.5 rounded-xl border text-[12.5px] leading-relaxed outline-none resize-y"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <button
              type="button"
              onClick={handleSaveProfile}
              disabled={savingProfile}
              className="w-full min-h-[42px] rounded-xl text-[13.5px] font-semibold cursor-pointer disabled:opacity-60"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {savingProfile
                ? en
                  ? 'Saving…'
                  : '保存中…'
                : en
                  ? 'Save Companion Persona'
                  : '保存人设与关系记忆'}
            </button>
          </div>
        )}

        {/* 2. 今日与检索 */}
        {tab === 'today' && (
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--fg-2)' }}>
                <span className="font-semibold">
                  {en ? `Today · ${overview?.todayDate || ''}` : `今日工作记忆 · ${overview?.todayDate || ''}`}
                </span>
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {overview?.stats.todayNotesCount ?? 0} {en ? 'notes' : '条记录'}
                </span>
              </div>

              <div className="flex gap-2">
                <input
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                      e.preventDefault();
                      void handleAddNote();
                    }
                  }}
                  placeholder={en ? 'Append note to Today.md…' : '记一条今天发生的事到 Today.md…'}
                  className="flex-1 min-h-[38px] px-3 rounded-xl border text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
                <button
                  type="button"
                  onClick={() => void handleAddNote()}
                  disabled={addingNote || !newNote.trim()}
                  className="px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{en ? 'Add' : '记入'}</span>
                </button>
              </div>

              <pre
                className="p-3 rounded-xl border text-[12px] leading-relaxed whitespace-pre-wrap break-words max-h-[180px] overflow-y-auto font-mono-tabular"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                {overview?.today || (en ? '(Empty today)' : '（今日暂无记录）')}
              </pre>
            </div>

            <div className="space-y-2">
              <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Recall Long-Term Memory' : '全文检索记忆库 (Recall)'}
              </div>
              <div className="flex gap-2">
                <div
                  className="flex-1 min-h-[38px] px-3 rounded-xl border flex items-center gap-2"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                >
                  <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                  <input
                    value={recallQuery}
                    onChange={(e) => setRecallQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                        e.preventDefault();
                        void handleSearchRecall();
                      }
                    }}
                    placeholder={en ? 'Search memories…' : '输入关键词搜索记忆…'}
                    className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13px]"
                    style={{ color: 'var(--fg)' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleSearchRecall()}
                  disabled={searching}
                  className="px-3.5 rounded-xl border text-[13px] font-medium cursor-pointer"
                  style={{ borderColor: 'var(--divider)', background: 'var(--raised)', color: 'var(--fg)' }}
                >
                  {searching ? '…' : en ? 'Search' : '检索'}
                </button>
              </div>

              {recallHits.length > 0 && (
                <div
                  className="rounded-xl border divide-y max-h-[200px] overflow-y-auto"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                >
                  {recallHits.map((h, i) => (
                    <div key={i} className="p-2.5 space-y-0.5">
                      <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--accent)' }}>
                        {h.file}:{h.line}
                      </div>
                      <div className="text-[12.5px] leading-snug" style={{ color: 'var(--fg)' }}>
                        {h.text}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 3. 长期记忆、待审提案与做梦整理 */}
        {tab === 'longterm' && (
          <div className="space-y-3.5">
            <div
              className="p-3 rounded-xl border flex items-center justify-between gap-3"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <div className="min-w-0">
                <div className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                  <MoonStar className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <span>{en ? 'Dream Consolidation' : '夜间做梦蒸馏'}</span>
                </div>
                <div className="text-[11.5px] mt-0.5 truncate" style={{ color: 'var(--fg-3)' }}>
                  {overview?.config.lastDreamDate
                    ? `${en ? 'Last dream' : '上次整理'}: ${overview.config.lastDreamDate}`
                    : en
                      ? 'Summarize Today.md into Living & Reflection'
                      : '将今日碎片沉淀为编年史与反思'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleDreamNow()}
                disabled={dreaming}
                className="px-3 min-h-[36px] rounded-xl text-[12.5px] font-semibold shrink-0 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{dreaming ? (en ? 'Dreaming…' : '整理中…') : en ? 'Dream Now' : '立即整理'}</span>
              </button>
            </div>

            {pendingProposals.length > 0 && (
              <div className="space-y-2">
                <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                  {en ? `Pending Proposals (${pendingProposals.length})` : `待确认长期记忆 (${pendingProposals.length})`}
                </div>
                {pendingProposals.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-xl border space-y-2"
                    style={{ background: 'var(--input)', borderColor: 'var(--accent)' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                          <BookHeart className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                          <span className="truncate">{p.title}</span>
                        </div>
                        <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                          {p.targetPath}
                        </div>
                      </div>
                    </div>
                    <div className="text-[12.5px] leading-snug" style={{ color: 'var(--fg)' }}>
                      {p.change}
                    </div>
                    {p.futureEffect && (
                      <div className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                        {en ? 'Effect: ' : '长期影响：'}
                        {p.futureEffect}
                      </div>
                    )}
                    <div className="flex gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={resolvingId === p.id}
                        onClick={() => void handleResolveProposal(p.id, true)}
                        className="flex-1 min-h-[34px] px-2.5 rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                        style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{en ? 'Confirm & Write' : '确认写入长期记忆'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={resolvingId === p.id}
                        onClick={() => void handleResolveProposal(p.id, false)}
                        className="px-3 min-h-[34px] rounded-lg border text-[12px] inline-flex items-center justify-center gap-1 cursor-pointer"
                        style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{en ? 'Ignore' : '忽略'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Reflection.md' : '反思与原则 (Brain/Reflection.md)'}
              </div>
              <pre
                className="p-3 rounded-xl border text-[12px] leading-relaxed whitespace-pre-wrap break-words max-h-[150px] overflow-y-auto font-mono-tabular"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                {overview?.reflection || ''}
              </pre>
            </div>

            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Recent Chronicle (Living)' : '近期编年史 (Brain/Living)'}
              </div>
              <pre
                className="p-3 rounded-xl border text-[12px] leading-relaxed whitespace-pre-wrap break-words max-h-[150px] overflow-y-auto font-mono-tabular"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                {overview?.livingRecent || (en ? '(No chronicle entries yet)' : '（暂无编年史记录）')}
              </pre>
            </div>

            {overview && overview.archives.length > 0 && (
              <div className="space-y-1">
                <div className="text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                  {en ? 'Archives' : '历史归档文件'} ({overview.archives.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {overview.archives.slice(0, 12).map((arch) => (
                    <span
                      key={arch}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-mono-tabular text-[11px]"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                    >
                      <FileText className="w-3 h-3" />
                      {arch}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
