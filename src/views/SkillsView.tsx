import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Download, Library, Plus, Trash2, Upload } from 'lucide-react';
import { ConfirmDialog } from '../components/ModalSheets';
import { AppHeader, ToggleSwitch } from '../components/UiPrimitives';
import type { Lang } from '../i18n/translations';
import type { SkillItem } from '../types/sinan';
import { apiFetch } from '../utils/apiClient';
import { useIsMobileClient } from '../utils/platform';

interface SkillCandidate {
  slug: string;
  name: string;
  description: string;
  content: string;
  originPath?: string;
}

interface SkillsViewProps {
  lang: Lang;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

export const SkillsView: React.FC<SkillsViewProps> = ({ lang, onBack, onToast }) => {
  const en = lang === 'en';
  const isMobile = useIsMobileClient();
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<{
    mode: 'create' | 'edit' | 'view';
    id?: string;
    name: string;
    description: string;
    content: string;
    source: 'local' | 'custom';
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SkillItem | null>(null);

  // Import state (CC-Switch GitHub + Magpie/Markdown)
  const [importing, setImporting] = useState(false);
  const [importKind, setImportKind] = useState<'github' | 'text'>('github');
  const [importInput, setImportInput] = useState('');
  const [importFileName, setImportFileName] = useState<string | undefined>(undefined);
  const [importTarget, setImportTarget] = useState<'custom' | 'local'>('custom');
  const [importPreview, setImportPreview] = useState<SkillCandidate[]>([]);
  const [importSelected, setImportSelected] = useState<Record<number, boolean>>({});
  const [importBusy, setImportBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isMobile) setImportTarget('custom');
  }, [isMobile]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ skills: SkillItem[] }>('/api/skills');
      setSkills(data.skills || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'load failed', 'err');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleSkill = async (skill: SkillItem, next: boolean) => {
    if (isMobile && skill.source === 'local') {
      onToast(en ? 'Local directory skills only run on PC' : '本地目录 Skill 仅 PC 端可用', 'warn');
      return;
    }
    setSkills((prev) => prev.map((s) => (s.id === skill.id ? { ...s, enabled: next } : s)));
    try {
      await apiFetch(`/api/skills/${encodeURIComponent(skill.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: next }),
      });
    } catch (err) {
      setSkills((prev) => prev.map((s) => (s.id === skill.id ? { ...s, enabled: !next } : s)));
      onToast(err instanceof Error ? err.message : 'update failed', 'err');
    }
  };

  const saveEditing = async () => {
    if (!editing || editing.mode === 'view') return;
    const name = editing.name.trim();
    const content = editing.content.trim();
    if (!name || !content) {
      onToast(en ? 'Name and instructions are required' : '名称和技能内容必填', 'warn');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/skills', {
        method: 'POST',
        body: JSON.stringify({
          id: editing.id,
          name,
          description: editing.description.trim(),
          content,
        }),
      });
      setEditing(null);
      await load();
      onToast(en ? 'Skill saved' : '已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'save failed', 'err');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/api/skills/${encodeURIComponent(deleteTarget.id)}`, { method: 'DELETE' });
      if (editing?.id === deleteTarget.id) setEditing(null);
      setDeleteTarget(null);
      await load();
      onToast(en ? 'Deleted' : '已删除');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'delete failed', 'err');
    }
  };

  const runImportPreview = async (kindOverride?: 'github' | 'text', textOverride?: string, nameOverride?: string) => {
    const kind = kindOverride ?? importKind;
    const input = (textOverride ?? importInput).trim();
    if (!input) {
      onToast(
        kind === 'github'
          ? en
            ? 'Enter GitHub repo or SKILL.md URL'
            : '请输入 GitHub 仓库或 SKILL.md 链接'
          : en
            ? 'Paste Markdown or upload .md file'
            : '请粘贴 Markdown 或选择 .md 文件',
        'warn',
      );
      return;
    }
    setImportBusy(true);
    try {
      const data = await apiFetch<{ candidates: SkillCandidate[] }>('/api/skills/import/preview', {
        method: 'POST',
        body: JSON.stringify({ kind, input, fileName: nameOverride ?? importFileName }),
      });
      const list = data.candidates || [];
      setImportPreview(list);
      const sel: Record<number, boolean> = {};
      list.forEach((_, idx) => {
        sel[idx] = true;
      });
      setImportSelected(sel);
    } catch (err) {
      setImportPreview([]);
      onToast(err instanceof Error ? err.message : 'preview failed', 'err');
    } finally {
      setImportBusy(false);
    }
  };

  const commitImport = async () => {
    const items = importPreview.filter((_, idx) => importSelected[idx]);
    if (!items.length) {
      onToast(en ? 'Select at least one skill' : '请至少选择一个 Skill', 'warn');
      return;
    }
    const target = isMobile ? 'custom' : importTarget;
    setImportBusy(true);
    try {
      const res = await apiFetch<{ imported: SkillItem[] }>('/api/skills/import', {
        method: 'POST',
        body: JSON.stringify({ items, target }),
      });
      setImporting(false);
      setImportInput('');
      setImportPreview([]);
      setImportSelected({});
      setImportFileName(undefined);
      await load();
      onToast(en ? `Imported ${res.imported?.length || items.length} skills` : `已导入 ${res.imported?.length || items.length} 个 Skill`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'import failed', 'err');
    } finally {
      setImportBusy(false);
    }
  };

  if (importing) {
    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={en ? 'Import Skills' : '导入 Skills'}
          sub={
            isMobile
              ? en
                ? 'Mobile · Chat Markdown skills'
                : '手机端 · 仅导入为对话技能'
              : en
                ? 'PC · Chat library or ~/.claude/skills'
                : 'PC 端 · 可存对话库或本机目录'
          }
          lang={lang}
          onBack={() => {
            setImporting(false);
            setImportPreview([]);
          }}
        />
        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full space-y-4">
            <div
              className="rounded-2xl border p-4 space-y-3"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['github', 'GitHub'],
                    ['text', en ? 'Markdown / File' : 'Markdown / 文件'],
                  ] as const
                ).map(([k, label]) => {
                  const active = importKind === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setImportKind(k);
                        setImportPreview([]);
                      }}
                      className="min-h-[36px] rounded-xl border text-[12.5px] font-medium cursor-pointer"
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

              {importKind === 'github' ? (
                <input
                  value={importInput}
                  onChange={(e) => {
                    setImportInput(e.target.value);
                    setImportPreview([]);
                  }}
                  placeholder={en ? 'owner/repo or https://github.com/owner/repo' : 'owner/repo 或 https://github.com/…'}
                  className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px] outline-none"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                />
              ) : (
                <>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".md,.markdown,.json,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        const txt = String(reader.result || '');
                        setImportFileName(f.name);
                        setImportInput(txt);
                        void runImportPreview('text', txt, f.name);
                      };
                      reader.readAsText(f);
                    }}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px]" style={{ color: 'var(--fg-2)' }}>
                      {en ? 'Supports SKILL.md frontmatter or Magpie JSON' : '支持 SKILL.md、Markdown 或 Magpie 导出 JSON'}
                    </span>
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-lg border text-[12px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{en ? 'File' : '选文件'}</span>
                    </button>
                  </div>
                  <textarea
                    value={importInput}
                    onChange={(e) => {
                      setImportInput(e.target.value);
                      setImportFileName(undefined);
                      setImportPreview([]);
                    }}
                    rows={6}
                    placeholder={'---\nname: code-review\ndescription: Review diff carefully\n---\n\n# Steps\n1. ...'}
                    className="w-full p-3 rounded-xl border font-mono-tabular text-[12px] outline-none resize-y"
                    style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  />
                </>
              )}

              {/* Install Target: PC vs Mobile */}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setImportTarget('custom')}
                  className="min-h-[38px] px-2 rounded-xl border text-[12px] font-medium cursor-pointer"
                  style={{
                    borderColor: importTarget === 'custom' || isMobile ? 'var(--accent)' : 'var(--divider)',
                    background: importTarget === 'custom' || isMobile ? 'var(--accent-weak)' : 'var(--input)',
                    color: importTarget === 'custom' || isMobile ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {en ? 'Chat Skills (PC & Mobile)' : '对话技能库（PC / 手机通用）'}
                </button>
                <button
                  type="button"
                  disabled={isMobile}
                  onClick={() => setImportTarget('local')}
                  className="min-h-[38px] px-2 rounded-xl border text-[12px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    borderColor: !isMobile && importTarget === 'local' ? 'var(--accent)' : 'var(--divider)',
                    background: !isMobile && importTarget === 'local' ? 'var(--accent-weak)' : 'var(--input)',
                    color: !isMobile && importTarget === 'local' ? 'var(--accent)' : 'var(--fg-2)',
                  }}
                >
                  {isMobile
                    ? en
                      ? 'Local ~/.claude (PC only)'
                      : '本地目录（仅 PC）'
                    : en
                      ? 'Local ~/.claude/skills'
                      : '安装到本机 ~/.claude/skills'}
                </button>
              </div>

              <button
                type="button"
                disabled={importBusy}
                onClick={() => void runImportPreview()}
                className="w-full min-h-[40px] rounded-xl border text-[13px] font-medium cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                {importBusy ? (en ? 'Fetching…' : '解析中…') : en ? 'Scan / Preview' : '解析预览'}
              </button>
            </div>

            {importPreview.length > 0 && (
              <div
                className="rounded-2xl border overflow-hidden divide-y"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
              >
                {importPreview.map((cand, idx) => (
                  <label key={`${cand.slug}-${idx}`} className="px-4 py-3 flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={Boolean(importSelected[idx])}
                      onChange={(e) => setImportSelected((prev) => ({ ...prev, [idx]: e.target.checked }))}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                          {cand.name}
                        </span>
                        {cand.originPath && (
                          <span
                            className="px-1.5 py-0.5 rounded font-mono-tabular text-[10px] truncate max-w-[180px]"
                            style={{ background: 'var(--input)', color: 'var(--fg-3)' }}
                          >
                            {cand.originPath}
                          </span>
                        )}
                      </div>
                      {cand.description && (
                        <div className="text-[12px] mt-0.5 line-clamp-2" style={{ color: 'var(--fg-2)' }}>
                          {cand.description}
                        </div>
                      )}
                    </div>
                  </label>
                ))}
                <div className="p-3">
                  <button
                    type="button"
                    disabled={importBusy || !Object.values(importSelected).some(Boolean)}
                    onClick={() => void commitImport()}
                    className="w-full min-h-[42px] rounded-xl text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                    style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                  >
                    <Check className="w-4 h-4" />
                    <span>{en ? 'Import selected' : '确认导入'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (editing) {
    const readOnly = editing.mode === 'view';
    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={
            editing.mode === 'create'
              ? en
                ? 'New Skill'
                : '新建 Skill'
              : editing.name
          }
          lang={lang}
          onBack={() => setEditing(null)}
          right={
            !readOnly && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveEditing()}
                className="min-h-[36px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                <Check className="w-4 h-4" />
                <span>{en ? 'Save' : '保存'}</span>
              </button>
            )
          }
        />

        <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
          <div className="max-w-3xl mx-auto w-full space-y-3">
            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Name' : '名称'}
              </label>
              <input
                value={editing.name}
                disabled={readOnly}
                onChange={(e) => setEditing((cur) => (cur ? { ...cur, name: e.target.value } : null))}
                placeholder={en ? 'e.g. code-review' : '例如：code-review'}
                className="w-full min-h-[42px] px-3 rounded-xl border text-[14px] outline-none disabled:opacity-75"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Description' : '简介'}
              </label>
              <input
                value={editing.description}
                disabled={readOnly}
                onChange={(e) => setEditing((cur) => (cur ? { ...cur, description: e.target.value } : null))}
                placeholder={en ? 'When to apply this skill (optional)' : '触发条件或用途（可选）'}
                className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px] outline-none disabled:opacity-75"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
                {en ? 'Instructions (Markdown)' : '技能内容（Markdown）'}
              </label>
              <textarea
                rows={12}
                value={editing.content}
                disabled={readOnly}
                onChange={(e) => setEditing((cur) => (cur ? { ...cur, content: e.target.value } : null))}
                placeholder={en ? '# Workflow\n1. ...' : '# 执行步骤\n1. ...'}
                className="w-full p-3 rounded-xl border font-mono-tabular text-[12.5px] leading-relaxed outline-none resize-y disabled:opacity-75"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
      <AppHeader
        title={en ? 'Skills' : 'Skills 技能'}
        sub={
          isMobile
            ? en
              ? 'Mobile · Chat Markdown skills'
              : '手机端 · 仅运行对话技能'
            : en
              ? 'PC · Local dirs + Chat skills'
              : 'PC 端 · 本机目录与对话技能'
        }
        lang={lang}
        onBack={onBack}
        right={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setImporting(true)}
              className="min-h-[36px] px-2.5 rounded-xl border text-[12.5px] font-medium inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{en ? 'Import' : '导入'}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setEditing({
                  mode: 'create',
                  name: '',
                  description: '',
                  content: '',
                  source: 'custom',
                })
              }
              className="min-h-[36px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              <Plus className="w-4 h-4" />
              <span>{en ? 'New' : '新建'}</span>
            </button>
          </div>
        }
      />

      <div className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-6">
        <div className="max-w-3xl mx-auto w-full">
          {loading ? (
            <div className="py-10 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
              {en ? 'Loading…' : '加载中…'}
            </div>
          ) : skills.length > 0 ? (
            <div
              className="rounded-2xl border overflow-hidden divide-y"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              {skills.map((s) => {
                const pcOnly = isMobile && s.source === 'local';
                return (
                  <div key={s.id} className="px-4 py-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setEditing({
                          mode: s.source === 'local' ? 'view' : 'edit',
                          id: s.id,
                          name: s.name,
                          description: s.description,
                          content: s.content,
                          source: s.source,
                        })
                      }
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                          {s.name}
                        </span>
                        <span
                          className="px-1.5 py-0.5 rounded font-mono-tabular text-[10.5px] shrink-0"
                          style={{
                            background: 'var(--input)',
                            color: pcOnly ? 'var(--warn)' : 'var(--fg-3)',
                          }}
                        >
                          {s.source === 'local'
                            ? pcOnly
                              ? en
                                ? 'PC only'
                                : '仅 PC'
                              : s.origin || (en ? 'Local' : '本地')
                            : en
                              ? 'Chat'
                              : '对话通用'}
                        </span>
                      </div>
                      {s.description && (
                        <div className="text-[12px] truncate mt-0.5" style={{ color: 'var(--fg-2)' }}>
                          {s.description}
                        </div>
                      )}
                    </button>
                    <ToggleSwitch
                      checked={pcOnly ? false : s.enabled}
                      disabled={pcOnly}
                      label={s.name}
                      onChange={(next) => void toggleSkill(s, next)}
                    />
                    {s.source === 'custom' && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(s)}
                        aria-label={en ? 'Delete' : '删除'}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg cursor-pointer shrink-0"
                        style={{ color: 'var(--fg-3)' }}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              className="rounded-2xl border py-12 text-center space-y-2.5"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              <Library className="w-7 h-7 mx-auto" style={{ color: 'var(--fg-3)' }} />
              <div className="text-[14px] font-semibold" style={{ color: 'var(--fg)' }}>
                {en ? 'No skills yet' : '暂无 Skills'}
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setImporting(true)}
                  className="min-h-[38px] px-4 rounded-xl border text-[13px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                >
                  <Download className="w-4 h-4" />
                  <span>{en ? 'Import' : '导入'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditing({
                      mode: 'create',
                      name: '',
                      description: '',
                      content: '',
                      source: 'custom',
                    })
                  }
                  className="min-h-[38px] px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  <Plus className="w-4 h-4" />
                  <span>{en ? 'New Skill' : '新建 Skill'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={en ? 'Delete skill?' : '删除 Skill？'}
        description={deleteTarget?.name}
        confirmLabel={en ? 'Delete' : '删除'}
        lang={lang}
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
};
