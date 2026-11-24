import React, { useEffect, useRef, useState } from 'react';
import { BookHeart, Check, Moon, RefreshCw, X } from 'lucide-react';
import type { Lang } from '../i18n/translations';
import type { LivingMemoryOverview } from '../types/sinan';
import {
  addMemoryNoteApi,
  applyMemoryProposalApi,
  fetchMemoryOverview,
  rejectMemoryProposalApi,
  runMemoryDreamApi,
  saveMemoryLongtermApi,
  saveMemoryTodayApi,
  updateMemoryProfile,
} from '../utils/llmClient';
import { AppHeader } from './UiPrimitives';

type MemoryTab = 'today' | 'longterm' | 'persona';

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
  const [tab, setTab] = useState<MemoryTab>('today');
  const [loading, setLoading] = useState(false);
  const [dreaming, setDreaming] = useState(false);
  const [savingToday, setSavingToday] = useState(false);
  const [savingLongterm, setSavingLongterm] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [addingNote, setAddingNote] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const [newNote, setNewNote] = useState('');
  const [todayDraft, setTodayDraft] = useState('');
  const [longtermDraft, setLongtermDraft] = useState('');

  const [agentName, setAgentName] = useState('');
  const [userName, setUserName] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [identity, setIdentity] = useState('');
  const [relationship, setRelationship] = useState('');
  const [voice, setVoice] = useState('');
  const [coreValues, setCoreValues] = useState('');

  const noteRef = useRef<HTMLTextAreaElement | null>(null);

  const refresh = () => {
    setLoading(true);
    void fetchMemoryOverview()
      .then(onOverviewChange)
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!open) return;
    refresh();
  }, [open]);

  useEffect(() => {
    if (!overview) return;
    setTodayDraft(overview.today || '');
    setLongtermDraft(overview.livingRecent || '');
    setAgentName(overview.config.agentName);
    setUserName(overview.config.userName);
    setEnabled(overview.config.enabled);
    setIdentity(overview.identity);
    setRelationship(overview.relationship);
    setVoice(overview.voice);
    setCoreValues(overview.coreValues);
  }, [overview]);

  const handleAddNote = async () => {
    const txt = newNote.trim();
    if (!txt) {
      noteRef.current?.focus();
      return;
    }
    setAddingNote(true);
    try {
      const res = await addMemoryNoteApi(txt);
      onOverviewChange(res.overview);
      setNewNote('');
      onToast(en ? 'Written to today' : '已写入今日记忆');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Write failed' : '写入失败', 'err');
    } finally {
      setAddingNote(false);
    }
  };

  const handleSaveToday = async () => {
    setSavingToday(true);
    try {
      onOverviewChange(await saveMemoryTodayApi(todayDraft));
      onToast(en ? 'Today saved' : '今日记忆已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Save failed' : '保存失败', 'err');
    } finally {
      setSavingToday(false);
    }
  };

  const handleSaveLongterm = async () => {
    setSavingLongterm(true);
    try {
      onOverviewChange(await saveMemoryLongtermApi(longtermDraft));
      onToast(en ? 'Long-term memory saved' : '长期记忆已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Save failed' : '保存失败', 'err');
    } finally {
      setSavingLongterm(false);
    }
  };

  const handleDreamNow = async () => {
    setDreaming(true);
    try {
      const res = await runMemoryDreamApi(activeProviderId);
      onOverviewChange(res.overview);
      onToast(en ? 'Dream complete' : '做梦完成');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Dream failed' : '做梦失败', 'err');
    } finally {
      setDreaming(false);
    }
  };

  const handleSaveProfile = async () => {
    setSavingProfile(true);
    try {
      onOverviewChange(
        await updateMemoryProfile({
          agentName: agentName.trim() || undefined,
          userName: userName.trim() || undefined,
          enabled,
          identity,
          relationship,
          voice,
          coreValues,
        }),
      );
      onToast(en ? 'Companion memory saved' : '伙伴记忆已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Save failed' : '保存失败', 'err');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleResolveProposal = async (id: string, approve: boolean) => {
    setResolvingId(id);
    try {
      const res = approve ? await applyMemoryProposalApi(id) : await rejectMemoryProposalApi(id);
      onOverviewChange(res.overview);
      onProposalResolved?.(id, approve ? 'applied' : 'rejected');
      onToast(approve ? (en ? 'Saved to long-term memory' : '已写入长期记忆') : en ? 'Ignored' : '已忽略');
    } catch (err) {
      onToast(err instanceof Error ? err.message : en ? 'Action failed' : '操作失败', 'err');
    } finally {
      setResolvingId(null);
    }
  };

  if (!open) return null;

  const pendingProposals = overview?.proposals.filter((p) => p.status === 'pending') || [];
  const card = 'rounded-2xl border p-3.5 space-y-2.5';
  const cardStyle = { background: 'var(--raised)', borderColor: 'var(--divider)' };
  const field =
    'w-full p-3 rounded-xl border text-[12.5px] leading-relaxed outline-none resize-y font-mono-tabular';
  const fieldStyle = { background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' };
  const primary =
    'min-h-[40px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer disabled:opacity-50';

  return (
    <div className="fixed inset-0 z-[70] flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader
        title={en ? 'Memory & Dreams' : '记忆梦境'}
        lang={lang}
        onBack={onClose}
        right={
          <button
            type="button"
            onClick={refresh}
            aria-label={en ? 'Refresh' : '刷新'}
            className="w-10 h-10 inline-flex items-center justify-center rounded-xl cursor-pointer"
            style={{ color: 'var(--fg-2)' }}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        }
      />
      <div className="sn-scroll flex-1 overflow-y-auto px-4 md:px-6 py-4">
        <div className="max-w-3xl mx-auto w-full space-y-3">
          <div className={card} style={cardStyle}>
            <textarea
              ref={noteRef}
              rows={2}
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder={en ? 'What happened today?' : '今天发生了什么？'}
              className={field}
              style={fieldStyle}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleAddNote()}
                disabled={addingNote}
                className={`${primary} flex-1`}
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                {addingNote ? '…' : en ? 'Write to today' : '写入今日记忆'}
              </button>
              <button
                type="button"
                onClick={() => void handleDreamNow()}
                disabled={dreaming}
                className={`${primary} flex-1 inline-flex items-center justify-center gap-1.5`}
                style={{ background: 'var(--raised)', color: 'var(--fg)', border: '1px solid var(--divider)' }}
              >
                <Moon className="w-3.5 h-3.5" />
                <span>{dreaming ? '…' : en ? 'Dream' : '做梦蒸馏'}</span>
              </button>
            </div>
            <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
              {overview?.config.lastDreamDate
                ? `${en ? 'Last dream' : '上次做梦'}: ${overview.config.lastDreamDate}`
                : en
                  ? 'No dream yet.'
                  : '还没有做过梦。'}
            </div>
          </div>

          <div
            className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            {(
              [
                ['today', en ? 'Today' : '今日记忆'],
                ['longterm', en ? 'Long-term' : '长期记忆'],
                ['persona', en ? 'Companion' : '伙伴记忆'],
              ] as const
            ).map(([id, label]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className="min-h-[34px] px-2 rounded-lg text-[12.5px] font-medium cursor-pointer"
                  style={{
                    background: active ? 'var(--selected-bg)' : 'transparent',
                    color: active ? 'var(--fg)' : 'var(--fg-2)',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {tab === 'today' && (
            <div className={card} style={cardStyle}>
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'Today' : '今日记忆'}
                </span>
                <span className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {overview?.todayDate || ''}
                </span>
              </div>
              <textarea
                rows={14}
                value={todayDraft}
                onChange={(e) => setTodayDraft(e.target.value)}
                className={field}
                style={fieldStyle}
              />
              <button
                type="button"
                onClick={() => void handleSaveToday()}
                disabled={savingToday}
                className={primary}
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                {savingToday ? '…' : en ? 'Save' : '保存'}
              </button>
            </div>
          )}

          {tab === 'longterm' && (
            <div className="space-y-3">
              {pendingProposals.length > 0 && (
                <div className={card} style={cardStyle}>
                  <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {en ? 'Needs review' : '待确认'} · {pendingProposals.length}
                  </div>
                  {pendingProposals.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border p-3 space-y-2"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                    >
                      <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                        {p.title}
                      </div>
                      <div className="text-[12.5px] leading-snug" style={{ color: 'var(--fg-2)' }}>
                        {p.change}
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={resolvingId === p.id}
                          onClick={() => void handleResolveProposal(p.id, true)}
                          className="min-h-[34px] px-3 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                          style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                        >
                          <Check className="w-3.5 h-3.5" />
                          {en ? 'Approve' : '写入'}
                        </button>
                        <button
                          type="button"
                          disabled={resolvingId === p.id}
                          onClick={() => void handleResolveProposal(p.id, false)}
                          className="min-h-[34px] px-3 rounded-lg border text-[12px] inline-flex items-center gap-1 cursor-pointer"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                        >
                          <X className="w-3.5 h-3.5" />
                          {en ? 'Ignore' : '忽略'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className={card} style={cardStyle}>
                <span className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'Long-term memory' : '长期记忆'}
                </span>
                <textarea
                  rows={18}
                  value={longtermDraft}
                  onChange={(e) => setLongtermDraft(e.target.value)}
                  className={field}
                  style={fieldStyle}
                />
                <button
                  type="button"
                  onClick={() => void handleSaveLongterm()}
                  disabled={savingLongterm}
                  className={primary}
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {savingLongterm ? '…' : en ? 'Save' : '保存'}
                </button>
              </div>
            </div>
          )}

          {tab === 'persona' && (
            <div className={card} style={cardStyle}>
              <label className="flex items-center justify-between gap-2 text-[13px]" style={{ color: 'var(--fg)' }}>
                <span>{en ? 'Companion memory' : '启用伙伴记忆'}</span>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[var(--fg-2)]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Companion name' : '伙伴名称'}
                  </span>
                  <input
                    value={agentName}
                    onChange={(e) => setAgentName(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl border text-[13px] outline-none"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                    {en ? 'Call you' : '对你的称呼'}
                  </span>
                  <input
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl border text-[13px] outline-none"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  />
                </label>
              </div>
              {[
                [en ? 'Personality' : '性格与自我定位', identity, setIdentity],
                [en ? 'Relationship' : '与你的关系', relationship, setRelationship],
                [en ? 'Voice' : '说话风格', voice, setVoice],
                [en ? 'Core values' : '核心原则', coreValues, setCoreValues],
              ].map(([label, value, setter]) => (
                <label key={String(label)} className="block space-y-1">
                  <span className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                    {label as string}
                  </span>
                  <textarea
                    rows={3}
                    value={value as string}
                    onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                    className={field}
                    style={fieldStyle}
                  />
                </label>
              ))}
              <button
                type="button"
                onClick={() => void handleSaveProfile()}
                disabled={savingProfile}
                className={primary}
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                {savingProfile ? '…' : en ? 'Save' : '保存'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
