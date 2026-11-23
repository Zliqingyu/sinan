import React from 'react';
import { BookHeart, Download, Laptop, Trash2, Upload } from 'lucide-react';
import { BottomSheet } from '../../components/ModalSheets';
import type { Device, PromptPreset, StandaloneSession } from '../../types/sinan';
import { lz, type Lang } from '../../i18n/translations';

export interface SessionConfigSheetProps {
  sessionConfigOpen: boolean;
  setSessionConfigOpen: (open: boolean) => void;
  activeSession: StandaloneSession;
  currentPreset?: PromptPreset;
  currentTemp: number;
  titleDraft: string;
  setTitleDraft: (v: string) => void;
  commitTitleRename: () => void;
  setMemorySheetOpen: (open: boolean) => void;
  setPresetPickerOpen: (open: boolean) => void;
  setAddingPreset: (open: boolean) => void;
  handleExportJson: () => void;
  handleExportMarkdown: () => void;
  lang: Lang;
  en: boolean;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onUpdateSession: (id: string, patch: Partial<StandaloneSession>) => void;
  devices: Device[];
  chatControlMode: 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions';
  onChangeChatControlMode: (next: 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions') => void;
  autoRotateChat: boolean;
  onToggleAutoRotateChat: (next: boolean) => void;
  onImportSession: (data: unknown) => void;
}

/** 会话参数：标题、模型/预设、导出、记忆、清空 */
export const SessionConfigSheet: React.FC<SessionConfigSheetProps> = ({
  sessionConfigOpen,
  setSessionConfigOpen,
  activeSession,
  currentPreset,
  currentTemp,
  titleDraft,
  setTitleDraft,
  commitTitleRename,
  setMemorySheetOpen,
  setPresetPickerOpen,
  setAddingPreset,
  handleExportJson,
  handleExportMarkdown,
  lang,
  en,
  onToast,
  onUpdateSession,
  devices,
  chatControlMode,
  onChangeChatControlMode,
  autoRotateChat,
  onToggleAutoRotateChat,
  onImportSession,
}) => (
  <>
  {/* 3. 会话参数设置 Sheet */}
  <BottomSheet
    open={sessionConfigOpen}
    title={en ? 'Session Settings' : '会话参数'}
    lang={lang}
    onClose={() => setSessionConfigOpen(false)}
  >
    <div className="space-y-4">
      <div>
        <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Title' : '会话标题'}
        </label>
        <div className="flex gap-2">
          <input
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                e.preventDefault();
                commitTitleRename();
              }
            }}
            className="flex-1 min-h-[40px] px-3 rounded-xl border text-[13.5px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <button
            type="button"
            onClick={commitTitleRename}
            className="px-3.5 rounded-xl text-[13px] font-semibold cursor-pointer"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            {en ? 'Save' : '保存'}
          </button>
        </div>
      </div>

      <div>
        <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Folder' : '文件夹'}
        </label>
        <input
          value={activeSession.folder || ''}
          onChange={(e) => onUpdateSession(activeSession.id, { folder: e.target.value })}
          placeholder={en ? 'e.g. Work / Research' : '如 工作 / 研究（可留空）'}
          className="w-full min-h-[40px] px-3 rounded-xl border text-[13px] outline-none"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
        />
      </div>

      <div>
        <div className="flex items-center justify-between text-[12px] font-medium mb-1.5" style={{ color: 'var(--fg-2)' }}>
          <span>{en ? 'Temperature' : '随机性 (Temperature)'}</span>
          <span className="font-mono-tabular" style={{ color: 'var(--accent)' }}>
            {currentTemp.toFixed(1)}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.1}
          value={currentTemp}
          onChange={(e) =>
            onUpdateSession(activeSession.id, { temperature: parseFloat(e.target.value) })
          }
          className="w-full accent-[var(--accent)]"
        />
      </div>

      <div className="text-[11.5px] leading-4 px-1" style={{ color: 'var(--fg-3)' }}>
        {en
          ? 'Context: automatic — the chat keeps as much history as the model window allows.'
          : '自动：按模型窗口尽量多带，超了从最早的开始丢。'}
      </div>

      <div
        className="rounded-xl border overflow-hidden divide-y"
        style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
      >
        <label className="w-full min-h-[46px] px-3 flex items-center justify-between gap-2 text-[13.5px] cursor-pointer">
          <span className="inline-flex items-center gap-2" style={{ color: 'var(--fg)' }}>
            <BookHeart className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            <span>{en ? 'Companion Memory Mode' : '启用伙伴长期记忆'}</span>
          </span>
          <input
            type="checkbox"
            checked={activeSession.companionMode !== false}
            onChange={(e) => onUpdateSession(activeSession.id, { companionMode: e.target.checked })}
            className="w-4 h-4 accent-[var(--accent)]"
          />
        </label>

        <div className="px-3 py-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[12px] font-medium" style={{ color: 'var(--fg-2)' }}>
            <Laptop className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
            <span>{en ? 'Default computer (optional)' : '默认电脑（可留空 / 可多台）'}</span>
          </div>
          <select
            value={activeSession.targetDeviceId || ''}
            onChange={(e) =>
              onUpdateSession(activeSession.id, { targetDeviceId: e.target.value || undefined })
            }
            className="w-full min-h-[38px] px-2.5 rounded-lg border text-[13px] outline-none"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          >
            <option value="">{en ? 'Auto (Active Online Computer)' : '自动选择（优先真实在线电脑）'}</option>
            <option value="*">{en ? 'All online computers (*)' : '所有在线电脑（*）'}</option>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} · {d.os} ({d.agentConnected ? 'WSS' : d.isReal ? 'SSH' : 'Demo'})
              </option>
            ))}
          </select>

          <div className="mt-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium" style={{ color: 'var(--fg)' }}>
                {en ? 'Chat control mode' : 'Chat 远程操作模式'}
              </span>
              <select
                value={chatControlMode}
                onChange={(e) =>
                  onChangeChatControlMode(
                    e.target.value as 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions',
                  )
                }
                className="min-h-[32px] px-2 rounded-lg border text-[12px]"
                style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
              >
                <option value="plan">{en ? 'Plan' : '计划'}</option>
                <option value="default">{en ? 'Default' : '默认'}</option>
                <option value="acceptEdits">{en ? 'Accept edits' : '自动接受编辑'}</option>
                <option value="bypassPermissions">{en ? 'Full access' : '完全放行'}</option>
                <option value="off">{en ? 'Off' : '关闭'}</option>
              </select>
            </div>
            <p className="text-[11px] leading-4" style={{ color: 'var(--fg-3)' }}>
              {en
                ? {
                    plan: 'Read-only. Nothing changes.',
                    default: 'Asks before commands and edits.',
                    acceptEdits: 'Edits go through; commands still ask.',
                    bypassPermissions: 'Runs everything without asking.',
                    off: 'Computer tools are disabled.',
                  }[chatControlMode]
                : {
                    plan: '只读，不修改任何东西',
                    default: '执行命令或改文件前先问你',
                    acceptEdits: '改文件自动通过，执行命令仍会问',
                    bypassPermissions: '不再询问，全部直接执行',
                    off: '不调用电脑上的工具',
                  }[chatControlMode]}
            </p>
          </div>

          <label className="min-h-[40px] flex items-center justify-between gap-2 cursor-pointer">
            <span className="flex flex-col">
              <span className="text-[12px] font-medium" style={{ color: 'var(--fg)' }}>
                {en ? 'Auto-rotate chat' : '自动轮换对话'}
              </span>
              <span className="text-[11px] leading-4" style={{ color: 'var(--fg-3)' }}>
                {en
                  ? 'Offers a fresh chat with a summary when context fills up.'
                  : '上下文填满时提示开新会话，并带上摘要。'}
              </span>
            </span>
            <input
              type="checkbox"
              checked={autoRotateChat}
              onChange={(e) => onToggleAutoRotateChat(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent)]"
            />
          </label>
        </div>
      </div>

      <div
        className="rounded-xl border overflow-hidden divide-y"
        style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
      >
        <button
          type="button"
          onClick={() => {
            setSessionConfigOpen(false);
            setMemorySheetOpen(true);
          }}
          className="w-full min-h-[44px] px-3 flex items-center justify-between text-[13.5px] cursor-pointer"
          style={{ color: 'var(--fg)' }}
        >
          <span>{en ? 'Edit Persona & Memory' : '查看/编辑伙伴记忆与人设'}</span>
          <BookHeart className="w-4 h-4" style={{ color: 'var(--accent)' }} />
        </button>
        <button
          type="button"
          onClick={() => {
            setSessionConfigOpen(false);
            setAddingPreset(false);
            setPresetPickerOpen(true);
          }}
          className="w-full min-h-[44px] px-3 flex items-center justify-between text-[13.5px] cursor-pointer"
          style={{ color: 'var(--fg)' }}
        >
          <span>{en ? 'Presets' : '对话预设'}</span>
          <span className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
            {currentPreset ? lz(lang, currentPreset.name) : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            handleExportMarkdown();
            setSessionConfigOpen(false);
          }}
          className="w-full min-h-[44px] px-3 flex items-center justify-between text-[13.5px] cursor-pointer"
          style={{ color: 'var(--fg)' }}
        >
          <span>{en ? 'Copy Markdown' : '复制 Markdown'}</span>
          <Download className="w-4 h-4" style={{ color: 'var(--fg-3)' }} />
        </button>
        <button
          type="button"
          onClick={() => {
            handleExportJson();
            setSessionConfigOpen(false);
          }}
          className="w-full min-h-[44px] px-3 flex items-center justify-between text-[13.5px] cursor-pointer"
          style={{ color: 'var(--fg)' }}
        >
          <span>{en ? 'Export JSON (re-importable)' : '导出 JSON（可再导入）'}</span>
          <Download className="w-4 h-4" style={{ color: 'var(--fg-3)' }} />
        </button>
        <label
          className="w-full min-h-[44px] px-3 flex items-center justify-between text-[13.5px] cursor-pointer"
          style={{ color: 'var(--fg)' }}
        >
          <span>{en ? 'Import session JSON' : '导入会话 JSON'}</span>
          <Upload className="w-4 h-4" style={{ color: 'var(--fg-3)' }} />
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              try {
                const data = JSON.parse(await file.text());
                onImportSession(data);
                setSessionConfigOpen(false);
              } catch {
                onToast(en ? 'Invalid JSON file' : 'JSON 文件无效', 'err');
              }
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            onUpdateSession(activeSession.id, { messages: [] });
            setSessionConfigOpen(false);
            onToast(en ? 'Messages cleared' : '已清空会话消息');
          }}
          className="w-full min-h-[44px] px-3 flex items-center justify-between text-[13.5px] cursor-pointer"
          style={{ color: 'var(--err)' }}
        >
          <span>{en ? 'Clear Messages' : '清空全部消息'}</span>
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  </BottomSheet>  </>
);
