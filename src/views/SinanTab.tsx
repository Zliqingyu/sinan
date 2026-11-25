import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Download,
  FolderOpen,
  Globe,
  Maximize2,
  MessagesSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Square,
  Terminal,
  Activity,
  Trash2,
} from 'lucide-react';
import { MarkdownLite } from '../components/MarkdownLite';
import { BottomSheet, ConfirmDialog } from '../components/ModalSheets';
import { DeviceUnlockDialog } from '../components/DeviceUnlockDialog';
import { AppHeader } from '../components/UiPrimitives';
import { QUICK_PROMPTS } from '../data/mockData';
import { chLabel, lz, sesStatusMeta, type Lang } from '../i18n/translations';
import type {
  AgentDef,
  ApiProviderConfig,
  AppPrefs,
  AuditEntry,
  Device,
  RouteState,
  SinanSession,
  StandaloneSession,
  WorkspaceMode,
} from '../types/sinan';
import { LOCAL_HOST_ID, getEnabledAgentsForDevice } from '../data/cliAgents';
import { fetchUnlockStatus } from '../utils/deviceUnlock';
import { useIsMobileClient } from '../utils/platform';

interface SinanTabProps {
  lang: Lang;
  route: Extract<RouteState, { tab: 'sinan' }>;
  workspaceMode: WorkspaceMode;
  onChangeWorkspaceMode: (mode: WorkspaceMode) => void;
  chatEnabled?: boolean;
  devices: Device[];
  agents: AgentDef[];
  sessions: SinanSession[];
  audits: AuditEntry[];
  prefs?: AppPrefs;
  streamingSessionId: string | null;
  sesFilter: { device: string; agent: string; q: string };
  onChangeFilter: (patch: Partial<{ device: string; agent: string; q: string }>) => void;
  standaloneSessions: StandaloneSession[];
  standaloneStreamingId: string | null;
  providers: ApiProviderConfig[];
  localAgents: Array<{ id: string; name: string; path: string }>;
  onOpenStandaloneSession: (id: string) => void;
  onCreateLocalChatSession?: (agentId: string, initialPrompt?: string) => void;
  onCreateStandaloneSession: () => void;
  onDeleteStandaloneSession: (id: string) => void;
  onOpenProvidersManager: () => void;
  onNavigate: (r: RouteState) => void;
  onBack: () => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onCopy: (text: string, msg?: string) => void;
  onCreateSession: (devId: string, agentId: string, task: string, cwd?: string) => void;
  onSendMessage: (sesId: string, text: string) => void;
  onStopStream: (sesId: string) => void;
  onUpdateSessionCwd: (sesId: string, cwd: string) => void;
  onUpdateSessionFolder: (sesId: string, folder: string) => void;
  onToolDecision: (sesId: string, msgIdx: number, approve: boolean) => void;
  onDeleteSession: (id: string) => void;
}

export const SinanTab: React.FC<SinanTabProps> = ({
  lang,
  route,
  workspaceMode,
  onChangeWorkspaceMode,
  chatEnabled = true,
  devices,
  agents,
  sessions,
  audits,
  prefs,
  streamingSessionId,
  sesFilter,
  onChangeFilter,
  standaloneSessions,
  standaloneStreamingId,
  providers,
  localAgents,
  onOpenStandaloneSession,
  onCreateLocalChatSession,
  onCreateStandaloneSession,
  onDeleteStandaloneSession,
  onOpenProvidersManager,
  onNavigate,
  onBack,
  onToast,
  onCopy,
  onCreateSession,
  onSendMessage,
  onStopStream,
  onUpdateSessionCwd,
  onUpdateSessionFolder,
  onToolDecision,
  onDeleteSession,
}) => {
  const en = lang === 'en';
  const isMobile = useIsMobileClient();
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [devSheetOpen, setDevSheetOpen] = useState(false);
  const [agSheetOpen, setAgSheetOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState<'run' | 'audit' | null>(null);
  const [newSesOpen, setNewSesOpen] = useState(false);
  const [folderFilter, setFolderFilter] = useState('all');
  const [delSesId, setDelSesId] = useState<string | null>(null);
  const [chatSourceFilter, setChatSourceFilter] = useState('all');
  const [chatFolderFilter, setChatFolderFilter] = useState('all');
  const [chatSearch, setChatSearch] = useState('');
  const [chatSourceSheetOpen, setChatSourceSheetOpen] = useState(false);
  const [delChatId, setDelChatId] = useState<string | null>(null);
  const [newDevId, setNewDevId] = useState('');
  const [newCwd, setNewCwd] = useState('');
  const [newAgId, setNewAgId] = useState('claude');
  const [newTask, setNewTask] = useState('');

  // Chat state
  const [composerText, setComposerText] = useState('');
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [fullLogModal, setFullLogModal] = useState<{ title: string; content: string } | null>(null);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [quickCmdSheetOpen, setQuickCmdSheetOpen] = useState(false);
  const [cwdSheetOpen, setCwdSheetOpen] = useState(false);
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // 按需解锁：chat 新建会话选目标/启动时才校验；仅浏览会话不触发。
  const [unlockTarget, setUnlockTarget] = useState<Device | null>(null);
  const unlockActionRef = useRef<(() => void) | null>(null);
  const withUnlock = (device: Device, action: () => void) => {
    if (device.id === LOCAL_HOST_ID || device.status === 'offline') {
      action();
      return;
    }
    void fetchUnlockStatus(device.id)
      .then((status) => {
        if (status.unlocked) {
          action();
          return;
        }
        unlockActionRef.current = action;
        setUnlockTarget(device);
      })
      .catch((err: unknown) => {
        onToast(err instanceof Error ? err.message : (en ? 'Unlock status check failed' : '解锁状态检查失败'), 'err');
      });
  };
  const closeUnlock = () => {
    unlockActionRef.current = null;
    setUnlockTarget(null);
  };
  const runUnlockedAction = () => {
    const action = unlockActionRef.current;
    unlockActionRef.current = null;
    setUnlockTarget(null);
    action?.();
  };

  useEffect(() => {
    if (!modeMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModeMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modeMenuOpen]);

  const activeSession = useMemo(() => {
    if (route.view !== 'chat') return null;
    return sessions.find((s) => s.id === route.id) ?? null;
  }, [route, sessions]);

  useEffect(() => {
    if (route.view === 'chat' && transcriptRef.current) {
      const el = transcriptRef.current;
      el.scrollTop = el.scrollHeight;
      setShowJumpBottom(false);
    }
  }, [route.view, activeSession?.id]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el || route.view !== 'chat') return;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 200) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSession?.messages, route.view]);

  const openNewSessionModal = () => {
    const onlineDevs = devices.filter((d) => d.status === 'online');
    if (!onlineDevs.length) {
      onToast(en ? 'No online devices' : '没有在线设备', 'err');
      return;
    }
    const first = onlineDevs[0];
    setNewDevId(first.id);
    setNewCwd(first.workdirs[0] || (first.os === 'Windows' ? `C:\\Users\\${first.user}` : `/home/${first.user || 'root'}`));
    setNewAgId('claude');
    setNewTask('');
    setNewSesOpen(true);
  };

  if (route.view === 'chat' && !activeSession) {
    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader title={lang === 'en' ? 'Remote agents' : '远程智能体'} lang={lang} onBack={onBack} />
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="text-[14px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Session not found' : '会话不存在'}
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- 1. 会话聊天详情页 ---------------- */
  if (route.view === 'chat' && activeSession) {
    const dev = devices.find((d) => d.id === activeSession.device);
    const ag = agents.find((a) => a.id === activeSession.agent);
    const off = !!dev && dev.status === 'offline';
    const busy = streamingSessionId === activeSession.id;
    const st = sesStatusMeta(lang, activeSession.status);
    const hasConversation = activeSession.messages.some((m) => m.t !== 'sys');
    const activeCwd =
      activeSession.cwd ||
      dev?.workdirs[0] ||
      (dev ? (dev.os === 'Windows' ? `C:\\Users\\${dev.user}` : `/home/${dev.user || 'root'}`) : '');

    const handleSend = (overrideText?: string) => {
      const txt = (overrideText ?? composerText).trim();
      if (!txt || busy) return;
      if (off) {
        onToast(en ? 'Device offline' : '设备离线', 'err');
        return;
      }
      if (!overrideText) {
        setComposerText('');
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
      }
      onSendMessage(activeSession.id, txt);
    };

    const handleExportSession = () => {
      const lines = [
        `# ${lz(lang, activeSession.name)}`,
        `> ${dev?.name || activeSession.device} · ${ag?.name || activeSession.agent}${activeCwd ? ` · ${activeCwd}` : ''}`,
        '',
        ...activeSession.messages.map((m) => {
          if (m.t === 'sys') return `_${lz(lang, m.text)}_`;
          if (m.t === 'user') return `**User:** ${m.text}`;
          if (m.t === 'agent') return `**${m.tag}:**\n\n${m.text}`;
          return `**Tool [${m.name}]:** \`${m.cmd}\`\n\`\`\`\n${m.out}\n\`\`\``;
        }),
      ];
      onCopy(lines.join('\n\n'), en ? 'Transcript copied' : '已复制会话记录');
      setChatMenuOpen(false);
    };

    const localizedQuickPrompts = QUICK_PROMPTS.map((q) => lz(lang, q));
    const slashQuery =
      composerText.startsWith('/') && !composerText.includes('\n')
        ? composerText.slice(1).trim().toLowerCase()
        : null;
    const slashCmds =
      slashQuery !== null
        ? localizedQuickPrompts.filter((q) => !slashQuery || q.toLowerCase().includes(slashQuery))
        : [];

    return (
      <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--bg)' }}>
        <AppHeader
          title={lz(lang, activeSession.name)}
          sub={`${dev ? dev.name : activeSession.device} · ${ag ? ag.name : activeSession.agent}${activeCwd ? ` · ${activeCwd}` : ''}`}
          lang={lang}
          onBack={onBack}
          right={
            <div className="flex items-center gap-1 pr-1">
              <span
                className="px-2 py-0.5 rounded-md font-mono-tabular text-[11px] font-semibold inline-flex items-center gap-1"
                style={{ background: st.bg, color: st.fg }}
              >
                {activeSession.status === 'running' && (
                  <i className="w-1.5 h-1.5 rounded-full sn-sdot-pulse" style={{ background: 'var(--running)' }} />
                )}
                {st.text}
              </span>
              <button
                type="button"
                onClick={() => setChatMenuOpen(true)}
                aria-label={en ? 'Session options' : '会话选项'}
                className="w-9 h-9 inline-flex items-center justify-center rounded-xl cursor-pointer"
                style={{ color: 'var(--fg-2)' }}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>
            </div>
          }
        />

        {off && (
          <div
            className="flex items-center gap-2 px-3.5 py-2 text-[12px] border-b shrink-0"
            style={{ background: 'var(--warn-weak)', color: 'var(--warn)', borderColor: 'var(--divider)' }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{en ? 'Device offline · Read-only' : '设备离线 · 仅查看'}</span>
          </div>
        )}

        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={transcriptRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              setShowJumpBottom(el.scrollTop + el.clientHeight < el.scrollHeight - 160);
            }}
            className="sn-scroll flex-1 px-3.5 md:px-6 py-3"
          >
            <div className="max-w-4xl mx-auto w-full space-y-3">
            {activeSession.messages.map((m, idx) => {
              if (m.t === 'sys') {
                return (
                  <div key={idx} className="flex justify-center py-0.5">
                    <span
                      className="px-2.5 py-0.5 rounded-full font-mono-tabular text-[11px]"
                      style={{ background: 'var(--input)', color: 'var(--fg-3)' }}
                    >
                      {lz(lang, m.text)}
                    </span>
                  </div>
                );
              }

              if (m.t === 'user') {
                return (
                  <div key={idx} className="flex flex-col items-end gap-1">
                    <div
                      className="max-w-[84%] px-3.5 py-2.5 rounded-[16px] rounded-br-[4px] border text-[13.5px] leading-[1.55] whitespace-pre-wrap break-words"
                      style={{
                        background: 'var(--accent-weak)',
                        borderColor: 'var(--accent)',
                        color: 'var(--fg)',
                      }}
                    >
                      {m.text}
                    </div>
                    <div className="flex items-center gap-3 pr-1">
                      <button
                        type="button"
                        onClick={() => onCopy(m.text, en ? 'Copied' : '已复制')}
                        className="inline-flex items-center gap-1 text-[10.5px] cursor-pointer"
                        style={{ color: 'var(--fg-3)' }}
                      >
                        <Copy className="w-3 h-3" />
                        <span>{en ? 'Copy' : '复制'}</span>
                      </button>
                      {!off && !busy && (
                        <button
                          type="button"
                          onClick={() => handleSend(m.text)}
                          className="inline-flex items-center gap-1 text-[10.5px] cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{en ? 'Resend' : '重发'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              if (m.t === 'agent') {
                return (
                  <div key={idx} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                        {m.tag}
                      </span>
                      <button
                        type="button"
                        onClick={() => onCopy(m.text, en ? 'Copied' : '已复制')}
                        aria-label={en ? 'Copy reply' : '复制回复'}
                        className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                        style={{ color: 'var(--fg-3)' }}
                      >
                        <Copy className="w-3 h-3" />
                        <span>{en ? 'Copy' : '复制'}</span>
                      </button>
                    </div>
                    <div
                      className="px-3.5 py-2.5 rounded-2xl border"
                      style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                      onContextMenu={(e) => {
                        if (e.shiftKey || !m.text) return;
                        e.preventDefault();
                        onCopy(m.text, en ? 'Whole message copied' : '已复制整段内容');
                      }}
                    >
                      <MarkdownLite lang={lang} text={m.text} onCopyCode={(c) => onCopy(c, en ? 'Code copied' : '已复制代码')} />
                      {streamingSessionId === activeSession.id && idx === activeSession.messages.length - 1 && (
                        <span className="sn-cursor" />
                      )}
                    </div>
                  </div>
                );
              }

              // Tool Card
              const key = `${activeSession.id}-${idx}`;
              const isOpen = expandedTools[key] ?? m.state === 'wait';
              const fullOut = (m.cmd ? `$ ${m.cmd}\n` : '') + (m.out || '');

              return (
                <div
                  key={idx}
                  className="w-full rounded-2xl border overflow-hidden"
                  style={{
                    background: 'var(--raised)',
                    borderColor: m.state === 'wait' ? 'var(--warn)' : 'var(--divider)',
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setExpandedTools((prev) => ({ ...prev, [key]: !isOpen }))}
                    className="w-full min-h-[44px] px-3 py-1.5 flex items-center gap-2 text-left cursor-pointer"
                  >
                    <Terminal className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-2)' }} />
                    <span className="flex-1 min-w-0 font-mono-tabular text-[12px] truncate" style={{ color: 'var(--fg)' }}>
                      {m.name} · {m.cmd}
                    </span>

                    {m.state === 'done' && (
                      <span
                        className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold shrink-0"
                        style={{ background: 'var(--ok-weak)', color: 'var(--ok)' }}
                      >
                        {en ? `Done ${m.ms}` : `完成 ${m.ms}`}
                      </span>
                    )}
                    {m.state === 'running' && (
                      <span
                        className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold inline-flex items-center gap-1 shrink-0"
                        style={{ background: 'var(--running-weak)', color: 'var(--running)' }}
                      >
                        <RefreshCw className="w-3 h-3 sn-spin" />
                        <span>{en ? 'Running' : '运行中'}</span>
                      </span>
                    )}
                    {m.state === 'wait' && (
                      <span
                        className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold shrink-0"
                        style={{ background: 'var(--warn-weak)', color: 'var(--warn)' }}
                      >
                        {en ? 'Waiting' : '待确认'}
                      </span>
                    )}
                    {m.state === 'fail' && (
                      <span
                        className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold shrink-0"
                        style={{ background: 'var(--err-weak)', color: 'var(--err)' }}
                      >
                        {en ? 'Failed' : '失败'}
                      </span>
                    )}

                    <ChevronRight
                      className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`}
                      style={{ color: 'var(--fg-3)' }}
                    />
                  </button>

                  {isOpen && (
                    <div className="px-3 pb-3 space-y-2">
                      <div
                        className="relative rounded-xl border"
                        style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)' }}
                      >
                        <div className="absolute top-1 right-1 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onCopy(fullOut, en ? 'Output copied' : '已复制命令输出')}
                            aria-label={en ? 'Copy output' : '复制输出'}
                            className="w-7 h-7 rounded inline-flex items-center justify-center cursor-pointer"
                            style={{ color: 'var(--fg-3)', background: 'var(--code-bg)' }}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setFullLogModal({ title: en ? `${m.name} Output` : `${m.name} 输出详情`, content: fullOut })}
                            aria-label={en ? 'Expand output' : '全屏查看'}
                            className="w-7 h-7 rounded inline-flex items-center justify-center cursor-pointer"
                            style={{ color: 'var(--fg-3)', background: 'var(--code-bg)' }}
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <pre
                          className="m-0 p-2.5 pr-16 max-h-[140px] overflow-auto font-mono-tabular text-[11px] leading-[1.6] whitespace-pre-wrap break-all"
                          style={{ color: 'var(--code-fg)' }}
                        >
                          {fullOut || (en ? '(Waiting for output…)' : '（等待输出…）')}
                        </pre>
                      </div>

                      {m.state === 'wait' && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => onToolDecision(activeSession.id, idx, true)}
                            className="flex-1 min-h-[42px] rounded-xl text-[13px] font-semibold cursor-pointer"
                            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                          >
                            {en ? 'Approve' : '确认执行'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onToolDecision(activeSession.id, idx, false)}
                            className="flex-1 min-h-[42px] rounded-xl border text-[13px] font-medium cursor-pointer"
                            style={{ borderColor: 'var(--err)', color: 'var(--err)' }}
                          >
                            {en ? 'Reject' : '拒绝'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {!hasConversation && (
              <div className="pt-4 space-y-2">
                <div className="text-[11.5px] font-medium px-1" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'Quick Prompts' : '常用指令'}
                </div>
                {localizedQuickPrompts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={off}
                    onClick={() => handleSend(q)}
                    className="w-full px-3.5 py-2.5 rounded-2xl border text-left text-[13px] cursor-pointer disabled:opacity-45"
                    style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            {streamingSessionId === activeSession.id &&
              activeSession.messages[activeSession.messages.length - 1]?.t !== 'agent' && (
                <div className="flex justify-start">
                  <div
                    className="inline-flex gap-1.5 px-3.5 py-3 rounded-[14px] rounded-bl-[4px] border"
                    style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
                  >
                    <i className="w-1.5 h-1.5 rounded-full sn-typing-dot" style={{ background: 'var(--fg-3)' }} />
                    <i className="w-1.5 h-1.5 rounded-full sn-typing-dot" style={{ background: 'var(--fg-3)' }} />
                    <i className="w-1.5 h-1.5 rounded-full sn-typing-dot" style={{ background: 'var(--fg-3)' }} />
                  </div>
                </div>
              )}
            </div>
          </div>

          {showJumpBottom && (
            <button
              type="button"
              onClick={() => transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: 'smooth' })}
              aria-label={en ? 'Scroll to bottom' : '跳到底部'}
              className="absolute right-3.5 bottom-3 z-10 w-10 h-10 rounded-full border grid place-items-center shadow-lg cursor-pointer"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
            >
              <ArrowDown className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* 底部输入卡片（支持 `/` 快捷指令与工作目录切换） */}
        <div
          className="px-3 md:px-6 pt-1 shrink-0"
          style={{
            background: 'var(--bg)',
            paddingBottom: 'calc(10px + max(var(--safe-bottom), 6px))',
          }}
        >
          <div className="max-w-4xl mx-auto w-full">
          {slashQuery !== null && slashCmds.length > 0 && (
            <div
              className="mb-2 rounded-2xl border overflow-hidden divide-y shadow-lg max-h-[160px] overflow-y-auto"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              {slashCmds.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={off}
                  onClick={() => {
                    setComposerText(q);
                    textareaRef.current?.focus();
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-[13px] cursor-pointer"
                  style={{ color: 'var(--fg)' }}
                >
                  {q}
                </button>
              ))}
            </div>
          )}

          <div
            className="rounded-[20px] border p-2.5 space-y-2"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)', boxShadow: 'var(--shadow-1)' }}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              disabled={off}
              value={composerText}
              onChange={(e) => {
                setComposerText(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(108, e.target.scrollHeight)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              placeholder={off ? (en ? 'Device offline' : '设备离线') : en ? 'Send message' : '发送消息'}
              aria-label={en ? 'Send message' : '发送消息'}
              className="w-full min-h-[36px] max-h-[108px] px-1.5 py-1 bg-transparent border-0 text-[14px] leading-snug outline-none resize-none"
              style={{ color: 'var(--fg)' }}
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                {activeCwd && (
                  <button
                    type="button"
                    onClick={() => setCwdSheetOpen(true)}
                    className="min-h-[32px] max-w-[190px] px-2.5 rounded-full border font-mono-tabular text-[11.5px] inline-flex items-center gap-1.5 cursor-pointer"
                    style={{
                      background: 'var(--input)',
                      borderColor: 'var(--divider)',
                      color: 'var(--fg-2)',
                    }}
                  >
                    <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    <span className="truncate">{activeCwd}</span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={off}
                  onClick={() => setQuickCmdSheetOpen(true)}
                  aria-label={en ? 'Quick Prompts' : '快捷指令'}
                  className="w-9 h-9 rounded-full border grid place-items-center cursor-pointer disabled:opacity-40"
                  style={{
                    background: 'var(--input)',
                    borderColor: 'var(--divider)',
                    color: 'var(--fg-2)',
                  }}
                >
                  <Plus className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  disabled={(off && !busy) || (!busy && !composerText.trim())}
                  onClick={busy ? () => onStopStream(activeSession.id) : () => handleSend()}
                  aria-label={busy ? (en ? 'Stop' : '停止') : en ? 'Send' : '发送'}
                  className="w-9 h-9 rounded-full grid place-items-center cursor-pointer disabled:opacity-40"
                  style={
                    busy
                      ? { background: 'transparent', border: '1px solid var(--err)', color: 'var(--err)' }
                      : { background: 'var(--accent-solid)', color: 'var(--on-accent)' }
                  }
                >
                  {busy ? <Square className="w-3.5 h-3.5" /> : <ArrowUp className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>
          </div>
        </div>

        <BottomSheet
          open={quickCmdSheetOpen}
          title={en ? 'Quick Prompts' : '快捷指令'}
          lang={lang}
          onClose={() => setQuickCmdSheetOpen(false)}
        >
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            {localizedQuickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => {
                  setQuickCmdSheetOpen(false);
                  handleSend(q);
                }}
                className="w-full min-h-[46px] px-1 py-2.5 text-left text-[13.5px] cursor-pointer"
                style={{ color: 'var(--fg)' }}
              >
                {q}
              </button>
            ))}
          </div>
        </BottomSheet>

        <BottomSheet
          open={cwdSheetOpen}
          title={en ? 'Working Directory' : '工作路径'}
          lang={lang}
          onClose={() => setCwdSheetOpen(false)}
        >
          <div className="px-1 pb-3">
            <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Folder' : '文件夹'}
            </label>
            <input
              value={activeSession.folder || ''}
              onChange={(e) => onUpdateSessionFolder(activeSession.id, e.target.value)}
              placeholder={en ? 'e.g. Work / Research' : '如 工作 / 研究（可留空）'}
              className="w-full min-h-[38px] px-3 rounded-xl border text-[13px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            {Array.from(new Set([...(dev?.workdirs || []), ...(activeCwd ? [activeCwd] : [])])).map((dir) => {
              const selected = activeCwd === dir;
              return (
                <button
                  key={dir}
                  type="button"
                  onClick={() => {
                    onUpdateSessionCwd(activeSession.id, dir);
                    setCwdSheetOpen(false);
                    onToast(en ? `Directory: ${dir}` : `已切换路径：${dir}`);
                  }}
                  className="w-full min-h-[46px] px-1 flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <Check
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--fg)', opacity: selected ? 1 : 0 }}
                  />
                  <span className="font-mono-tabular text-[13.5px] truncate" style={{ color: 'var(--fg)' }}>
                    {dir}
                  </span>
                </button>
              );
            })}
          </div>
        </BottomSheet>

        <BottomSheet
          open={chatMenuOpen}
          title={en ? 'Session' : '会话管理'}
          lang={lang}
          onClose={() => setChatMenuOpen(false)}
        >
          <div
            className="rounded-2xl border overflow-hidden divide-y"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            <button
              type="button"
              onClick={handleExportSession}
              className="w-full min-h-[48px] px-3.5 flex items-center justify-between text-[13.5px] cursor-pointer"
              style={{ color: 'var(--fg)' }}
            >
              <span className="inline-flex items-center gap-2">
                <Download className="w-4 h-4" style={{ color: 'var(--fg-2)' }} />
                <span>{en ? 'Export Transcript' : '导出会话记录'}</span>
              </span>
              <span className="font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                Markdown
              </span>
            </button>
            {activeSession.status === 'running' && (
              <button
                type="button"
                onClick={() => {
                  setChatMenuOpen(false);
                  onStopStream(activeSession.id);
                }}
                className="w-full min-h-[48px] px-3.5 flex items-center justify-between text-[13.5px] cursor-pointer"
                style={{ color: 'var(--err)' }}
              >
                <span>{en ? 'Stop Session' : '停止会话运行'}</span>
                <Square className="w-4 h-4" />
              </button>
            )}
          </div>
        </BottomSheet>

        <BottomSheet
          open={!!fullLogModal}
          title={fullLogModal?.title || (en ? 'Full Output' : '完整输出')}
          lang={lang}
          onClose={() => setFullLogModal(null)}
          rightSlot={
            fullLogModal ? (
              <button
                type="button"
                onClick={() => onCopy(fullLogModal.content, en ? 'Copied' : '已复制全部内容')}
                className="px-2.5 py-1.5 text-[12px] font-medium cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                {en ? 'Copy All' : '全部复制'}
              </button>
            ) : null
          }
        >
          <pre
            className="m-0 p-3 rounded-xl border font-mono-tabular text-[11.5px] leading-relaxed whitespace-pre-wrap break-all"
            style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)', color: 'var(--code-fg)' }}
          >
            {fullLogModal?.content}
          </pre>
        </BottomSheet>
      </div>
    );
  }

  /* ---------------- 2. 合并主视图（远程智能体 / 会话） ---------------- */
  const folderNames = Array.from(new Set(sessions.map((x) => (x.folder || '').trim()).filter(Boolean)));
  const filteredSessions = sessions.filter((s) => {
    if (folderFilter !== 'all' && (s.folder || '').trim() !== folderFilter) return false;
    if (sesFilter.device !== 'all' && s.device !== sesFilter.device) return false;
    if (sesFilter.agent !== 'all' && s.agent !== sesFilter.agent) return false;
    if (sesFilter.q.trim()) {
      const needle = sesFilter.q.trim().toLowerCase();
      const hay =
        lz(lang, s.name).toLowerCase() +
        ' ' +
        s.messages.map((m) => ('text' in m ? m.text : `${m.name} ${m.cmd}`)).join(' ').toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const runningCount = sessions.filter((s) => s.status === 'running' || s.status === 'waiting').length;
  const devChipLabel =
    sesFilter.device === 'all'
      ? en
        ? 'Devices'
        : '全部设备'
      : devices.find((d) => d.id === sesFilter.device)?.name || sesFilter.device;
  const agChipLabel =
    sesFilter.agent === 'all'
      ? en
        ? 'Agents'
        : '全部 Agent'
      : agents.find((a) => a.id === sesFilter.agent)?.name || sesFilter.agent;

  const chatFolderNames = Array.from(
    new Set(standaloneSessions.map((s) => (s.folder || '').trim()).filter(Boolean)),
  );
  const filteredStandaloneSessions = standaloneSessions.filter((s) => {
    if (chatFolderFilter !== 'all' && (s.folder || '').trim() !== chatFolderFilter) return false;
    if (chatSourceFilter === 'local' && !s.localAgent) return false;
    if (chatSourceFilter !== 'all' && chatSourceFilter !== 'local' && s.providerId !== chatSourceFilter) {
      return false;
    }
    if (chatSearch.trim()) {
      const needle = chatSearch.trim().toLowerCase();
      const provName = providers.find((p) => p.id === s.providerId)?.name || '';
      const localName = localAgents.find((a) => a.id === s.localAgent)?.name || '';
      const hay = [
        lz(lang, s.title),
        s.modelId,
        provName,
        localName,
        ...s.messages.map((m) => m.content),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  const chatSourceLabel =
    chatSourceFilter === 'all'
      ? en
        ? 'Models'
        : '全部模型'
      : chatSourceFilter === 'local'
        ? en
          ? 'Local Agent'
          : '本机智能体'
        : providers.find((p) => p.id === chatSourceFilter)?.name || chatSourceFilter;

  return (
    <div className="flex-1 min-h-0 flex flex-col relative" style={{ background: 'var(--bg)' }}>
      <AppHeader
        title={
          <button
            type="button"
            onClick={() => setModeMenuOpen((v) => !v)}
            aria-expanded={modeMenuOpen}
            aria-haspopup="menu"
            className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 rounded-xl transition-colors cursor-pointer hover:bg-[var(--input)] active:scale-[0.98]"
            style={{ color: 'var(--fg)' }}
          >
            <span className="text-[17px] font-semibold tracking-tight">
              {workspaceMode === 'chat'
                ? en
                  ? 'Chat'
                  : '会话'
                : en
                  ? 'Remote agents'
                  : '远程智能体'}
            </span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform duration-150 ${modeMenuOpen ? 'rotate-180' : ''}`}
              style={{ color: 'var(--fg-2)' }}
            />
          </button>
        }
        lang={lang}
        right={
          workspaceMode === 'agents' ? (
            <div className="flex items-center gap-1 pr-1">
              <button
                type="button"
                onClick={() => setDrawerOpen(runningCount > 0 ? 'run' : 'audit')}
                aria-label={en ? 'Tasks & audit' : '任务与审计'}
                className="relative w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
                style={{ color: 'var(--fg-2)' }}
              >
                <Activity className="w-[20px] h-[20px]" />
                {runningCount > 0 && (
                  <span
                    className="absolute top-1.5 right-1 min-w-[16px] h-[16px] px-1 rounded-full font-mono-tabular text-[10px] font-bold grid place-items-center"
                    style={{ background: 'var(--running)', color: '#fff' }}
                  >
                    {runningCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={openNewSessionModal}
                className="min-h-[38px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                <Plus className="w-4 h-4" />
                <span>{en ? 'New' : '新建'}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1 pr-1">
              <button
                type="button"
                onClick={onOpenProvidersManager}
                aria-label={en ? 'API & Models' : 'API 与模型'}
                title={en ? 'API & Models' : 'API 与模型'}
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl cursor-pointer"
                style={{ color: 'var(--fg-2)' }}
              >
                <Globe className="w-[19px] h-[19px]" />
              </button>
              <button
                type="button"
                onClick={onCreateStandaloneSession}
                className="min-h-[38px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
              >
                <Plus className="w-4 h-4" />
                <span>{en ? 'New' : '新建'}</span>
              </button>
            </div>
          )
        }
      />

      {modeMenuOpen && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setModeMenuOpen(false)} />
          <div
            role="menu"
            aria-label={en ? 'Switch workspace mode' : '切换模式'}
            className="absolute left-3 top-[54px] z-40 w-[300px] max-w-[calc(100vw-24px)] rounded-2xl border p-1.5 space-y-1"
            style={{
              background: 'var(--raised)',
              borderColor: 'var(--divider)',
              boxShadow: 'var(--shadow-2)',
            }}
          >
            {(
              [
                {
                  id: 'agents' as const,
                  icon: Compass,
                  title: en ? 'Remote agents' : '远程智能体',
                  desc: en ? 'Control CLI agents on paired devices' : '操控已配对电脑上的 CLI 智能体',
                  count: runningCount > 0 ? runningCount : sessions.length,
                },
                {
                  id: 'chat' as const,
                  icon: MessagesSquare,
                  title: en ? 'Chat' : '会话',
                  desc: en ? 'Multi-model API & local conversations' : '自定义 API 多模型与本机智能体会话',
                  count: standaloneSessions.length,
                },
              ] as const
            )
              .filter((opt) => opt.id !== 'chat' || chatEnabled)
              .map((opt) => {
              const active = workspaceMode === opt.id;
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    onChangeWorkspaceMode(opt.id);
                    setModeMenuOpen(false);
                  }}
                  className="w-full px-2.5 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer hover:bg-[var(--input)]"
                  style={{
                    background: active ? 'var(--selected-bg)' : 'transparent',
                  }}
                >
                  <span
                    className="w-9 h-9 rounded-xl shrink-0 grid place-items-center"
                    style={{
                      background: active ? 'var(--raised)' : 'var(--input)',
                      color: active ? 'var(--fg)' : 'var(--fg-2)',
                    }}
                  >
                    <Icon className="w-[18px] h-[18px]" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="text-[13.5px] font-semibold truncate"
                        style={{ color: active ? 'var(--fg)' : 'var(--fg)' }}
                      >
                        {opt.title}
                      </span>
                      <span
                        className="font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md"
                        style={{
                          background: active ? 'var(--raised)' : 'var(--input)',
                          color: 'var(--fg-3)',
                        }}
                      >
                        {opt.count}
                      </span>
                    </div>
                    <div className="text-[11.5px] truncate mt-0.5" style={{ color: 'var(--fg-2)' }}>
                      {opt.desc}
                    </div>
                  </div>
                  <Check
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--fg)', opacity: active ? 1 : 0 }}
                  />
                </button>
              );
            })}
          </div>
        </>
      )}

      <div className="sn-scroll flex-1 pb-6">
        <div className="max-w-4xl mx-auto w-full">
        {workspaceMode === 'agents' ? (
          <>
            {/* 筛选与搜索栏 */}
            <div className="px-4 md:px-6 pt-3 pb-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDevSheetOpen(true)}
                className="min-h-[40px] px-2.5 rounded-full border text-[12.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                style={{
                  borderColor: 'var(--divider)',
                  background: sesFilter.device !== 'all' ? 'var(--selected-bg)' : 'var(--raised)',
                  color: sesFilter.device !== 'all' ? 'var(--fg)' : 'var(--fg-2)',
                }}
              >
                <span className="max-w-[78px] truncate">{devChipLabel}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {folderNames.length > 0 && (
                <select
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  className="min-h-[40px] px-2 rounded-xl border text-[12.5px] shrink-0"
                  style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: folderFilter !== 'all' ? 'var(--fg)' : 'var(--fg-2)' }}
                >
                  <option value="all">{en ? 'All folders' : '全部文件夹'}</option>
                  {folderNames.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setAgSheetOpen(true)}
                className="min-h-[40px] px-2.5 rounded-full border text-[12.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                style={{
                  borderColor: 'var(--divider)',
                  background: sesFilter.agent !== 'all' ? 'var(--selected-bg)' : 'var(--raised)',
                  color: sesFilter.agent !== 'all' ? 'var(--fg)' : 'var(--fg-2)',
                }}
              >
                <span className="max-w-[76px] truncate">{agChipLabel}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              <div
                className="flex-1 min-w-0 min-h-[40px] px-2.5 rounded-xl border flex items-center gap-1.5"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
              >
                <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                <input
                  type="search"
                  value={sesFilter.q}
                  onChange={(e) => onChangeFilter({ q: e.target.value })}
                  placeholder={en ? 'Search sessions' : '搜会话'}
                  aria-label={en ? 'Search sessions' : '搜索会话'}
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13.5px]"
                  style={{ color: 'var(--fg)' }}
                />
              </div>
            </div>

            {/* 远程智能体会话列表卡片 */}
            <div
              className="mx-4 md:mx-6 rounded-2xl border overflow-hidden divide-y"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              {filteredSessions.length ? (
                filteredSessions.map((s) => {
                  const dev = devices.find((d) => d.id === s.device);
                  const ag = agents.find((a) => a.id === s.agent);
                  const st = sesStatusMeta(lang, s.status);
                  let preview = '';
                  for (let i = s.messages.length - 1; i >= 0; i--) {
                    const m = s.messages[i];
                    if (m.t === 'user' || m.t === 'agent') {
                      preview = m.text;
                      break;
                    }
                    if (m.t === 'tool') {
                      preview = `[${m.name}] ${m.cmd}`;
                      break;
                    }
                  }
                  const avBg =
                    ag?.color === 'ok'
                      ? 'var(--ok-weak)'
                      : ag?.color === 'run'
                        ? 'var(--running-weak)'
                        : ag?.color === 'warn'
                          ? 'var(--warn-weak)'
                          : 'var(--accent-weak)';
                  const avFg =
                    ag?.color === 'ok'
                      ? 'var(--ok)'
                      : ag?.color === 'run'
                        ? 'var(--running)'
                        : ag?.color === 'warn'
                          ? 'var(--warn)'
                          : 'var(--accent)';

                  return (
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onNavigate({ tab: 'sinan', view: 'chat', id: s.id })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onNavigate({ tab: 'sinan', view: 'chat', id: s.id });
                      }}
                      className="w-full px-3.5 py-3 text-left flex items-start gap-3 cursor-pointer"
                    >
                      <span
                        className="w-10 h-10 rounded-xl shrink-0 grid place-items-center font-mono-tabular text-[12px] font-bold"
                        style={{ background: avBg, color: avFg }}
                      >
                        {ag?.short || '?'}
                      </span>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="flex-1 min-w-0 font-semibold text-[14.5px] truncate" style={{ color: 'var(--fg)' }}>
                            {lz(lang, s.name)}
                          </span>
                          <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                            {lz(lang, s.updated)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[12px]">
                          <span className="font-mono-tabular shrink-0" style={{ color: 'var(--fg-3)' }}>
                            {dev ? dev.name : s.device} · {ag ? ag.name : s.agent}
                          </span>
                          <span className="truncate" style={{ color: 'var(--fg-2)' }}>
                            {preview.replace(/\s+/g, ' ')}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1.5 mt-0.5">
                        <span
                          className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold inline-flex items-center gap-1"
                          style={{ background: st.bg, color: st.fg }}
                        >
                          {s.status === 'running' && (
                            <i className="w-1.5 h-1.5 rounded-full sn-sdot-pulse" style={{ background: 'var(--running)' }} />
                          )}
                          {st.text}
                        </span>
                        {s.unread > 0 && (
                          <span
                            className="min-w-[18px] h-[18px] px-1 rounded-full font-mono-tabular text-[11px] font-bold grid place-items-center"
                            style={{ background: 'var(--err)', color: 'var(--on-err)' }}
                          >
                            {s.unread}
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={en ? 'Remove from list' : '从列表移除'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDelSesId(s.id);
                          }}
                          className="w-7 h-7 -mr-1 inline-flex items-center justify-center rounded-lg cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-12 text-center space-y-2.5">
                  <Compass className="w-8 h-8 mx-auto" style={{ color: 'var(--fg-3)' }} />
                  <div className="text-[14.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {en ? 'No matching sessions' : '无匹配会话'}
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeFilter({ device: 'all', agent: 'all', q: '' })}
                    className="min-h-[38px] px-4 rounded-xl border text-[13px] font-medium cursor-pointer"
                    style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                  >
                    {en ? 'Clear Filters' : '清除筛选'}
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            {/* 会话模式筛选与搜索栏（与远程智能体对齐） */}
            <div className="px-4 md:px-6 pt-3 pb-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setChatSourceSheetOpen(true)}
                className="min-h-[40px] px-2.5 rounded-full border text-[12.5px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                style={{
                  borderColor: 'var(--divider)',
                  background: chatSourceFilter !== 'all' ? 'var(--selected-bg)' : 'var(--raised)',
                  color: chatSourceFilter !== 'all' ? 'var(--fg)' : 'var(--fg-2)',
                }}
              >
                <span className="max-w-[92px] truncate">{chatSourceLabel}</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>

              {chatFolderNames.length > 0 && (
                <select
                  value={chatFolderFilter}
                  onChange={(e) => setChatFolderFilter(e.target.value)}
                  className="min-h-[40px] px-2 rounded-xl border text-[12.5px] shrink-0"
                  style={{
                    background: 'var(--raised)',
                    borderColor: 'var(--divider)',
                    color: chatFolderFilter !== 'all' ? 'var(--fg)' : 'var(--fg-2)',
                  }}
                >
                  <option value="all">{en ? 'All folders' : '全部文件夹'}</option>
                  {chatFolderNames.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              )}

              <div
                className="flex-1 min-w-0 min-h-[40px] px-2.5 rounded-xl border flex items-center gap-1.5"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
              >
                <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
                <input
                  type="search"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder={en ? 'Search chats' : '搜会话'}
                  aria-label={en ? 'Search chats' : '搜索会话'}
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13.5px]"
                  style={{ color: 'var(--fg)' }}
                />
              </div>
            </div>

            {/* 会话列表卡片 */}
            <div
              className="mx-4 md:mx-6 rounded-2xl border overflow-hidden divide-y"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
            >
              {filteredStandaloneSessions.length ? (
                filteredStandaloneSessions.map((s) => {
                  const prov = providers.find((p) => p.id === s.providerId);
                  const localAg = localAgents.find((a) => a.id === s.localAgent);
                  const isBusy = standaloneStreamingId === s.id;
                  const lastMsg = [...s.messages].reverse().find((m) => m.content.trim());
                  const preview = lastMsg
                    ? lastMsg.content.replace(/\s+/g, ' ')
                    : en
                      ? 'Tap to start conversation'
                      : '点击进入沉浸式会话';
                  const sourceText = localAg
                    ? localAg.name
                    : prov
                      ? `${prov.name} · ${s.modelId}`
                      : s.modelId || (en ? 'Model' : '模型');
                  const badgeShort = (localAg ? localAg.name : s.modelId || prov?.name || 'AI')
                    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '')
                    .slice(0, 2)
                    .toUpperCase() || 'AI';

                  return (
                    <div
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenStandaloneSession(s.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') onOpenStandaloneSession(s.id);
                      }}
                      className="w-full px-3.5 py-3 text-left flex items-start gap-3 cursor-pointer"
                    >
                      <span
                        className="w-10 h-10 rounded-xl shrink-0 grid place-items-center font-mono-tabular text-[12px] font-bold"
                        style={{
                          background: localAg ? 'var(--running-weak)' : 'var(--accent-weak)',
                          color: localAg ? 'var(--running)' : 'var(--accent)',
                        }}
                      >
                        {badgeShort}
                      </span>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="flex-1 min-w-0 font-semibold text-[14.5px] truncate" style={{ color: 'var(--fg)' }}>
                            {lz(lang, s.title)}
                          </span>
                          <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                            {lz(lang, s.updatedAt)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[12px]">
                          <span className="font-mono-tabular shrink-0 max-w-[46%] truncate" style={{ color: 'var(--fg-3)' }}>
                            {sourceText}
                          </span>
                          <span className="truncate" style={{ color: 'var(--fg-2)' }}>
                            {preview}
                          </span>
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1.5 mt-0.5">
                        {isBusy ? (
                          <span
                            className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold inline-flex items-center gap-1"
                            style={{ background: 'var(--running-weak)', color: 'var(--running)' }}
                          >
                            <i className="w-1.5 h-1.5 rounded-full sn-sdot-pulse" style={{ background: 'var(--running)' }} />
                            {en ? 'Streaming' : '生成中'}
                          </span>
                        ) : (
                          <span
                            className="px-2 py-0.5 rounded font-mono-tabular text-[11px] font-semibold"
                            style={{ background: 'var(--input)', color: 'var(--fg-2)' }}
                          >
                            {s.messages.length} {en ? 'msgs' : '条'}
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={en ? 'Delete chat' : '删除会话'}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDelChatId(s.id);
                          }}
                          className="w-7 h-7 -mr-1 inline-flex items-center justify-center rounded-lg cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-12 text-center space-y-2.5 px-4">
                  <MessagesSquare className="w-8 h-8 mx-auto" style={{ color: 'var(--fg-3)' }} />
                  <div className="text-[14.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                    {standaloneSessions.length === 0
                      ? en
                        ? 'No chats yet'
                        : '还没有会话'
                      : en
                        ? 'No matching chats'
                        : '无匹配会话'}
                  </div>
                  {standaloneSessions.length === 0 ? (
                    <button
                      type="button"
                      onClick={onCreateStandaloneSession}
                      className="min-h-[38px] px-4 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                    >
                      <Plus className="w-4 h-4" />
                      <span>{en ? 'New Chat' : '新建会话'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setChatSourceFilter('all');
                        setChatFolderFilter('all');
                        setChatSearch('');
                      }}
                      className="min-h-[38px] px-4 rounded-xl border text-[13px] font-medium cursor-pointer"
                      style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
                    >
                      {en ? 'Clear Filters' : '清除筛选'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        </div>
      </div>

      {/* 按设备筛选 */}
      <BottomSheet open={devSheetOpen} title={en ? 'Filter by Device' : '按设备筛选'} lang={lang} onClose={() => setDevSheetOpen(false)}>
        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          <button
            type="button"
            onClick={() => {
              onChangeFilter({ device: 'all' });
              setDevSheetOpen(false);
            }}
            className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
          >
            <Check
              className="w-4 h-4 shrink-0"
              style={{ color: 'var(--fg)', opacity: sesFilter.device === 'all' ? 1 : 0 }}
            />
            <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'All Devices' : '全部设备'}
            </span>
          </button>
          {devices.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => {
                onChangeFilter({ device: d.id });
                setDevSheetOpen(false);
              }}
              className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
            >
              <Check
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--fg)', opacity: sesFilter.device === d.id ? 1 : 0 }}
              />
              <span className="flex-1 font-mono-tabular text-[14px]" style={{ color: 'var(--fg)' }}>
                {d.name}
              </span>
              <span className="font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                {chLabel(lang, d.channel)}
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* 按 Agent 筛选 */}
      <BottomSheet open={agSheetOpen} title={en ? 'Filter by Agent' : '按 Agent 筛选'} lang={lang} onClose={() => setAgSheetOpen(false)}>
        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          <button
            type="button"
            onClick={() => {
              onChangeFilter({ agent: 'all' });
              setAgSheetOpen(false);
            }}
            className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
          >
            <Check
              className="w-4 h-4 shrink-0"
              style={{ color: 'var(--fg)', opacity: sesFilter.agent === 'all' ? 1 : 0 }}
            />
            <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'All Agents' : '全部 Agent'}
            </span>
          </button>
          {agents.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                onChangeFilter({ agent: a.id });
                setAgSheetOpen(false);
              }}
              className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
            >
              <Check
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--fg)', opacity: sesFilter.agent === a.id ? 1 : 0 }}
              />
              <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {a.name}
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* 后台任务与审计抽屉 */}
      <BottomSheet
        open={drawerOpen !== null}
        title={en ? 'Active & Audit' : '后台任务与审计'}
        lang={lang}
        onClose={() => setDrawerOpen(null)}
      >
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl mb-3" style={{ background: 'var(--input)' }}>
          <button
            type="button"
            onClick={() => setDrawerOpen('run')}
            className="min-h-[38px] rounded-lg text-[13px] font-semibold cursor-pointer"
            style={{
              background: drawerOpen === 'run' ? 'var(--raised)' : 'transparent',
              color: drawerOpen === 'run' ? 'var(--fg)' : 'var(--fg-2)',
              boxShadow: drawerOpen === 'run' ? 'var(--shadow-1)' : 'none',
            }}
          >
            {en ? `Running (${runningCount})` : `运行中（${runningCount}）`}
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen('audit')}
            className="min-h-[38px] rounded-lg text-[13px] font-semibold cursor-pointer"
            style={{
              background: drawerOpen === 'audit' ? 'var(--raised)' : 'transparent',
              color: drawerOpen === 'audit' ? 'var(--fg)' : 'var(--fg-2)',
              boxShadow: drawerOpen === 'audit' ? 'var(--shadow-1)' : 'none',
            }}
          >
            {en ? 'Audit' : '审计'}
          </button>
        </div>

        {drawerOpen === 'run' ? (
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            {sessions.filter((s) => s.status === 'running' || s.status === 'waiting').length ? (
              sessions
                .filter((s) => s.status === 'running' || s.status === 'waiting')
                .map((s) => {
                  const dev = devices.find((d) => d.id === s.device);
                  const ag = agents.find((a) => a.id === s.agent);
                  return (
                    <div key={s.id} className="py-2.5 flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setDrawerOpen(null);
                          onNavigate({ tab: 'sinan', view: 'chat', id: s.id });
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="text-[14px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
                          {lz(lang, s.name)}
                        </div>
                        <div className="text-[11.5px] font-mono-tabular mt-0.5" style={{ color: 'var(--fg-3)' }}>
                          {dev?.name || s.device} · {ag?.name || s.agent} · {sesStatusMeta(lang, s.status).text}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onStopStream(s.id)}
                        className="min-h-[36px] px-3 rounded-xl border text-[12.5px] font-medium shrink-0 cursor-pointer"
                        style={{ borderColor: 'var(--err)', color: 'var(--err)' }}
                      >
                        {en ? 'Stop' : '停止'}
                      </button>
                    </div>
                  );
                })
            ) : (
              <div className="py-8 text-center text-[13px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'No active tasks' : '暂无运行中的任务'}
              </div>
            )}
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
            {audits.map((a, idx) => (
              <div key={idx} className="py-2.5 flex items-center gap-2.5">
                <span className="w-[74px] shrink-0 font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {lz(lang, a.t)}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] truncate" style={{ color: 'var(--fg)' }}>
                    {lz(lang, a.act)}
                  </div>
                  <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--fg-3)' }}>
                    {a.dev}
                  </div>
                </div>
                <span
                  className="px-2 py-0.5 rounded font-mono-tabular text-[11px]"
                  style={{
                    background:
                      a.res === 'ok' ? 'var(--ok-weak)' : a.res === 'warn' ? 'var(--warn-weak)' : 'var(--err-weak)',
                    color: a.res === 'ok' ? 'var(--ok)' : a.res === 'warn' ? 'var(--warn)' : 'var(--err)',
                  }}
                >
                  {a.res === 'ok' ? (en ? 'OK' : '正常') : a.res === 'warn' ? (en ? 'Warn' : '警告') : en ? 'Error' : '异常'}
                </span>
              </div>
            ))}
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!delSesId}
        title={en ? 'Remove from list?' : '从列表移除？'}
        description={
          en
            ? 'Only removes this record from Sinan. Nothing on the computer is touched.'
            : '只会从司南的列表里移除，电脑上的文件、会话记录都不会动。'
        }
        confirmLabel={en ? 'Remove' : '移除'}
        lang={lang}
        danger
        onCancel={() => setDelSesId(null)}
        onConfirm={() => {
          if (delSesId) onDeleteSession(delSesId);
          setDelSesId(null);
        }}
      />

      <ConfirmDialog
        open={!!delChatId}
        title={en ? 'Delete chat?' : '删除会话？'}
        description={
          en
            ? 'This conversation and its messages will be deleted from this hub.'
            : '该会话及其消息记录将从本控制台移除。'
        }
        confirmLabel={en ? 'Delete' : '删除'}
        lang={lang}
        danger
        onCancel={() => setDelChatId(null)}
        onConfirm={() => {
          if (delChatId) onDeleteStandaloneSession(delChatId);
          setDelChatId(null);
        }}
      />

      {/* 按模型/来源筛选会话 */}
      <BottomSheet
        open={chatSourceSheetOpen}
        title={en ? 'Filter by Model Source' : '按模型来源筛选'}
        lang={lang}
        onClose={() => setChatSourceSheetOpen(false)}
      >
        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          <button
            type="button"
            onClick={() => {
              setChatSourceFilter('all');
              setChatSourceSheetOpen(false);
            }}
            className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
          >
            <Check
              className="w-4 h-4 shrink-0"
              style={{ color: 'var(--fg)', opacity: chatSourceFilter === 'all' ? 1 : 0 }}
            />
            <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
              {en ? 'All Models' : '全部模型'}
            </span>
          </button>
          {!isMobile && localAgents.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setChatSourceFilter('local');
                setChatSourceSheetOpen(false);
              }}
              className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
            >
              <Check
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--fg)', opacity: chatSourceFilter === 'local' ? 1 : 0 }}
              />
              <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {en ? 'Local Agent' : '本机智能体'}
              </span>
            </button>
          )}
          {providers.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setChatSourceFilter(p.id);
                setChatSourceSheetOpen(false);
              }}
              className="w-full min-h-[46px] flex items-center gap-2.5 text-left px-1 cursor-pointer"
            >
              <Check
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--fg)', opacity: chatSourceFilter === p.id ? 1 : 0 }}
              />
              <span className="flex-1 text-[14.5px]" style={{ color: 'var(--fg)' }}>
                {p.name}
              </span>
              <span className="font-mono-tabular text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                {p.models.length} {en ? 'models' : '个模型'}
              </span>
            </button>
          ))}
        </div>
      </BottomSheet>

      {/* 新建会话对话框 */}
      <ConfirmDialog
        open={newSesOpen}
        title={en ? 'New Session' : '新建会话'}
        confirmLabel={en ? 'Start' : '启动会话'}
        lang={lang}
        onCancel={() => setNewSesOpen(false)}
        onConfirm={() => {
          const target = devices.find((d) => d.id === newDevId);
          const start = () => {
            setNewSesOpen(false);
            if (newDevId === LOCAL_HOST_ID && onCreateLocalChatSession) {
              onCreateLocalChatSession(newAgId, newTask.trim());
              return;
            }
            onCreateSession(newDevId, newAgId, newTask.trim(), newCwd);
          };
          if (target) withUnlock(target, start);
          else start();
        }}
      >
        <div className="space-y-3">
          <div>
            <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Target Device' : '目标设备'}
            </label>
            <select
              value={newDevId}
              onChange={(e) => {
                const nextId = e.target.value;
                const d = devices.find((x) => x.id === nextId);
                const apply = () => {
                  setNewDevId(nextId);
                  setNewCwd(
                    d ? d.workdirs[0] || (d.os === 'Windows' ? `C:\\Users\\${d.user}` : `/home/${d.user || 'root'}`) : '',
                  );
                  const nextAllowed = getEnabledAgentsForDevice(prefs, nextId);
                  const nextValid = nextId === LOCAL_HOST_ID && localAgents.length
                    ? localAgents.filter((la) => nextAllowed.includes(la.id)).map((la) => la.id)
                    : nextAllowed;
                  if (nextValid.length && !nextValid.includes(newAgId)) {
                    setNewAgId(nextValid[0]);
                  }
                };
                if (d) withUnlock(d, apply);
                else apply();
              }}
              className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px]"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              {devices
                .filter((d) => d.status === 'online')
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({chLabel(lang, d.channel)})
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Working Directory' : '工作路径'}
            </label>
            <select
              value={newCwd}
              onChange={(e) => setNewCwd(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border font-mono-tabular text-[13px]"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              {(() => {
                const d = devices.find((x) => x.id === newDevId);
                if (!d) return [];
                return d.workdirs.length
                  ? d.workdirs
                  : [d.os === 'Windows' ? `C:\\Users\\${d.user}` : `/home/${d.user || 'root'}`];
              })().map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              Agent
            </label>
            <select
              value={newAgId}
              onChange={(e) => setNewAgId(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl border text-[13.5px]"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              {(() => {
                const allowed = getEnabledAgentsForDevice(prefs, newDevId);
                if (newDevId === LOCAL_HOST_ID && localAgents.length) {
                  const localFiltered = agents.filter(
                    (a) => localAgents.some((la) => la.id === a.id) && (!prefs?.localEnabledAgents?.length || prefs.localEnabledAgents.includes(a.id)),
                  );
                  if (localFiltered.length) return localFiltered;
                }
                const filtered = agents.filter((a) => allowed.includes(a.id));
                return filtered.length ? filtered : agents;
              })().map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium mb-1" style={{ color: 'var(--fg-2)' }}>
              {en ? 'Initial Message (optional)' : '初始消息（可选）'}
            </label>
            <textarea
              rows={2}
              value={newTask}
              onChange={(e) => setNewTask(e.target.value)}
              placeholder={en ? 'Send message' : '发送消息'}
              className="w-full p-2.5 rounded-xl border text-[13.5px] outline-none resize-none"
              style={{
                background: 'var(--input)',
                borderColor: 'var(--divider)',
                color: 'var(--fg)',
              }}
            />
          </div>
        </div>
      </ConfirmDialog>
      {unlockTarget ? (
        <DeviceUnlockDialog
          device={unlockTarget}
          open
          onClose={closeUnlock}
          onUnlocked={runUnlockedAction}
        />
      ) : null}
    </div>
  );
};
