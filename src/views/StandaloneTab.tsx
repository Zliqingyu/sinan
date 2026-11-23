import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookHeart,
  Gauge,
  ListTree,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Upload,
  Eraser,
  ExternalLink,
  FileText,
  FolderUp,
  Globe,
  ImagePlus,
  Laptop,
  Loader2,
  MessageSquarePlus,
  MessagesSquare,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  ScrollText,
  Wrench,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { LivingMemorySheet } from '../components/LivingMemorySheet';
import { MarkdownLite } from '../components/MarkdownLite';
import { BottomSheet, LeftDrawer } from '../components/ModalSheets';
import { lz, type Lang } from '../i18n/translations';
import type {
  ApiProviderConfig,
  ChatAttachment,
  Device,
  LivingMemoryOverview,
  PromptPreset,
  StandaloneMessage,
  StandaloneSession,
} from '../types/sinan';

interface StandaloneTabProps {
  lang: Lang;
  sessions: StandaloneSession[];
  activeSessionId: string;
  providers: ApiProviderConfig[];
  localAgents: Array<{ id: string; name: string; path: string }>;
  presets: PromptPreset[];
  devices: Device[];
  memoryOverview: LivingMemoryOverview | null;
  streamingId: string | null;
  onSelectSession: (id: string) => void;
  onCreateSession: (providerId?: string, modelId?: string) => void;
  onDeleteSession: (id: string) => void;
  onUpdateSession: (id: string, patch: Partial<StandaloneSession>) => void;
  onAddPreset: (name: string, prompt: string) => PromptPreset;
  onDeletePreset: (id: string) => void;
  onSendMessage: (
    sessionId: string,
    text: string,
    attachments?: ChatAttachment[],
    historyOverride?: StandaloneMessage[],
  ) => void;
  onStopStream: () => void;
  onRegenerateLast: (sessionId: string) => void;
  onOpenProvidersManager: () => void;
  onMemoryOverviewChange: (next: LivingMemoryOverview) => void;
  onResolveMemoryProposal: (
    sessionId: string,
    messageId: string,
    proposalId: string,
    approve: boolean,
  ) => void;
  onSyncProposalStatus: (proposalId: string, status: 'applied' | 'rejected') => void;
  chatControlMode: 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions';
  onChangeChatControlMode: (next: 'off' | 'plan' | 'default' | 'acceptEdits' | 'bypassPermissions') => void;
  onImportSession: (data: unknown) => void;
  autoRotateChat: boolean;
  onToggleAutoRotateChat: (next: boolean) => void;
  onStartRotatedSession: (summary: string, title: string, from: StandaloneSession) => void;
  onResolveDeviceAction: (
    sessionId: string,
    messageId: string,
    actionId: string,
    approve: boolean,
  ) => void;
  onBack: () => void;
  onCopy: (text: string, msg?: string) => void;
  onToast: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
}

const STARTER_PROMPTS_ZH = [
  '记住我的习惯：回答简明直击要点，优先给可执行方案',
  '帮我看看已连接的电脑目录和运行状态',
  '联网搜索最近好用的开源终端工具',
];

const STARTER_PROMPTS_EN = [
  'Remember my preference: concise answers with runnable steps',
  'Check my connected computer files and system status',
  'Search the web for recent open-source terminal tools',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export const StandaloneTab: React.FC<StandaloneTabProps> = ({
  lang,
  sessions,
  activeSessionId,
  providers,
  localAgents,
  presets,
  devices,
  memoryOverview,
  streamingId,
  onSelectSession,
  onCreateSession,
  onDeleteSession,
  onUpdateSession,
  onAddPreset,
  onDeletePreset,
  onSendMessage,
  onStopStream,
  onRegenerateLast,
  onOpenProvidersManager,
  onMemoryOverviewChange,
  onResolveMemoryProposal,
  onSyncProposalStatus,
  onResolveDeviceAction,
  onImportSession,
  autoRotateChat,
  onToggleAutoRotateChat,
  onStartRotatedSession,
  chatControlMode,
  onChangeChatControlMode,
  onBack,
  onCopy,
  onToast,
}) => {
  const en = lang === 'en';
  const [historyOpen, setHistoryOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [sessionConfigOpen, setSessionConfigOpen] = useState(false);
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [memorySheetOpen, setMemorySheetOpen] = useState(false);
  const [addingPreset, setAddingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetPrompt, setNewPresetPrompt] = useState('');
  const [expandedReasonings, setExpandedReasonings] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [folderFilter, setFolderFilter] = useState('all');
  const [inputText, setInputText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [showJumpBottom, setShowJumpBottom] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId],
  );

  const enabledProviders = useMemo(
    () =>
      [...providers]
        .filter((p) => p.enabled && p.models.length > 0)
        .sort((a, b) => {
          const aKeyed = a.hasKey || a.apiKey.trim() ? 1 : 0;
          const bKeyed = b.hasKey || b.apiKey.trim() ? 1 : 0;
          return bKeyed - aKeyed;
        }),
    [providers],
  );

  const filteredPickerProviders = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    if (!q) return enabledProviders;
    return enabledProviders
      .map((prov) => {
        if (prov.name.toLowerCase().includes(q) || prov.baseUrl.toLowerCase().includes(q)) {
          return prov;
        }
        const matchedModels = prov.models.filter((m) => m.id.toLowerCase().includes(q));
        return matchedModels.length ? { ...prov, models: matchedModels } : null;
      })
      .filter((x): x is ApiProviderConfig => x !== null);
  }, [enabledProviders, modelSearch]);

  const currentProvider = useMemo(
    () =>
      providers.find((p) => p.id === activeSession?.providerId && p.enabled) ||
      enabledProviders[0] ||
      providers[0],
    [providers, enabledProviders, activeSession?.providerId],
  );

  const localAgentName = localAgents.find((a) => a.id === activeSession?.localAgent)?.name || '';

  const currentModel = useMemo(() => {
    const found = currentProvider?.models.find((m) => m.id === activeSession?.modelId);
    return found || currentProvider?.models[0];
  }, [currentProvider, activeSession?.modelId]);

  const currentPreset = useMemo(
    () => presets.find((pr) => pr.id === activeSession?.presetId) || presets[0],
    [presets, activeSession?.presetId],
  );

  const isStreaming = Boolean(activeSession && streamingId === activeSession.id);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 220) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSession?.messages]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
      setShowJumpBottom(false);
    }
    setEditingMsgId(null);
    setModelPickerOpen(false);
    setPlusMenuOpen(false);
    setSessionConfigOpen(false);
  }, [activeSession?.id]);

  if (!activeSession) {
    return (
      <div className="flex-1 flex flex-col">
        <div
          className="h-12 shrink-0 flex items-center gap-2 px-2 border-b"
          style={{ borderColor: 'var(--divider)' }}
        >
          <button
            type="button"
            aria-label={en ? 'Back' : '返回'}
            onClick={onBack}
            className="w-10 h-10 inline-flex items-center justify-center rounded-xl cursor-pointer"
            style={{ color: 'var(--fg-2)' }}
          >
            ←
          </button>
          <span className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
            {en ? 'Chat' : '聊天'}
          </span>
        </div>
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="text-[15px] font-semibold" style={{ color: 'var(--fg)' }}>
          {en ? 'No chats yet' : '还没有对话'}
        </div>
        <div className="text-[12px] max-w-xs leading-5" style={{ color: 'var(--fg-3)' }}>
          {en
            ? 'Start a chat. If the model list is empty, add an API provider in Settings → API & Models first.'
            : '新建一个对话开始聊天。如果模型列表是空的，先去「设置 → API 与模型」添加供应商和 Key。'}
        </div>
        <button
          type="button"
          onClick={() => onCreateSession()}
          className="min-h-[42px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer"
          style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
        >
          {en ? 'New chat' : '新建对话'}
        </button>
      </div>
      </div>
    );
  }

  const starterPrompts = en ? STARTER_PROMPTS_EN : STARTER_PROMPTS_ZH;

  const slashQuery =
    inputText.startsWith('/') && !inputText.includes('\n') ? inputText.slice(1).trim().toLowerCase() : null;
  const slashMatches =
    slashQuery !== null
      ? presets.filter(
          (pr) =>
            !slashQuery ||
            lz(lang, pr.name).toLowerCase().includes(slashQuery) ||
            lz(lang, pr.prompt).toLowerCase().includes(slashQuery),
        )
      : [];

  const handleFilesSelected = async (files: FileList | null, forceKind?: 'image' | 'file') => {
    if (!files || files.length === 0) return;
    const added: ChatAttachment[] = [];
    for (const file of Array.from(files)) {
      const isImage = forceKind === 'image' || file.type.startsWith('image/');
      let textSnippet: string | undefined;
      if (!isImage && file.size <= 512 * 1024) {
        try {
          textSnippet = (await file.text()).slice(0, 1500);
        } catch {
          textSnippet = undefined;
        }
      }
      added.push({
        id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        size: formatBytes(file.size),
        kind: isImage ? 'image' : 'file',
        previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        textSnippet,
      });
    }
    setPendingAttachments((prev) => [...prev, ...added].slice(0, 6));
    setPlusMenuOpen(false);
  };

  const handleSend = (overrideText?: string) => {
    const raw = overrideText ?? inputText;
    const txt = raw.trim();
    const atts = overrideText ? [] : pendingAttachments;
    if ((!txt && atts.length === 0) || isStreaming) return;
    const finalText =
      txt || (en ? `Analyze attached: ${atts.map((a) => a.name).join(', ')}` : `请分析附件：${atts.map((a) => a.name).join('、')}`);
    if (!overrideText) {
      setInputText('');
      setPendingAttachments([]);
      if (inputRef.current) inputRef.current.style.height = 'auto';
    }
    onSendMessage(activeSession.id, finalText, atts.length ? atts : undefined);
  };

  const handleClearContext = () => {
    if (isStreaming || activeSession.messages.length === 0) return;
    const last = activeSession.messages[activeSession.messages.length - 1];
    if (last?.role === 'system') {
      onToast(en ? 'Context already cleared' : '上下文已处于清空状态');
      return;
    }
    const nowStr = new Date().toLocaleTimeString(en ? 'en-US' : 'zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    onUpdateSession(activeSession.id, {
      messages: [
        ...activeSession.messages,
        { id: `sys-${Date.now().toString(36)}`, role: 'system', content: '上下文已清空', createdAt: nowStr },
      ],
    });
    setPlusMenuOpen(false);
    onToast(en ? 'Context cleared' : '上下文已清空');
  };

  const handleDeleteMessage = (msgId: string) => {
    if (isStreaming) return;
    onUpdateSession(activeSession.id, {
      messages: activeSession.messages.filter((m) => m.id !== msgId),
    });
    onToast(en ? 'Message deleted' : '已删除消息');
  };

  const handleEditAndResend = (msgIdx: number, nextContent: string) => {
    const trimmed = nextContent.trim();
    if (!trimmed || isStreaming) return;
    const targetMsg = activeSession.messages[msgIdx];
    const nowStr = new Date().toLocaleTimeString(en ? 'en-US' : 'zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const updatedSlice = [
      ...activeSession.messages.slice(0, msgIdx),
      { ...targetMsg, content: trimmed, createdAt: nowStr },
    ];
    setEditingMsgId(null);
    onSendMessage(activeSession.id, trimmed, targetMsg.attachments, updatedSlice);
  };

  const handleExportJson = () => {
    const payload = {
      title: activeSession.title,
      providerId: activeSession.providerId,
      modelId: activeSession.modelId,
      presetId: activeSession.presetId,
      deepThinking: activeSession.deepThinking,
      webSearch: activeSession.webSearch,
      companionMode: activeSession.companionMode,
      targetDeviceId: activeSession.targetDeviceId,
      temperature: activeSession.temperature,
      messages: activeSession.messages,
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sinan-chat-${(activeSession.title || 'session').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportMarkdown = () => {
    const lines = [
      `# ${lz(lang, activeSession.title)}`,
      `> ${en ? 'Model' : '模型'}: ${currentModel?.id || activeSession.modelId} (${currentProvider?.name || ''})`,
      '',
      ...activeSession.messages.map((m) => {
        if (m.role === 'system') return `---\n_${lz(lang, m.content)}_\n---`;
        if (m.role === 'user') return `## User (${m.createdAt})\n\n${m.content}`;
        return `## Assistant (${m.modelId || activeSession.modelId})\n\n${
          m.reasoning
            ? `<details><summary>${en ? 'Thought process' : '思考过程'}</summary>\n\n${m.reasoning}\n\n</details>\n\n`
            : ''
        }${m.content}`;
      }),
    ];
    onCopy(lines.join('\n\n'), en ? 'Markdown copied' : '已复制 Markdown 对话');
  };

  const commitTitleRename = () => {
    const val = titleDraft.trim();
    if (!val) return;
    onUpdateSession(activeSession.id, { title: val });
    onToast(en ? 'Saved' : '已重命名');
  };

  const folderNames = Array.from(new Set(sessions.map((s) => (s.folder || '').trim()).filter(Boolean)));
  const filteredHistory = sessions.filter((s) => {
    if (folderFilter !== 'all' && (s.folder || '').trim() !== folderFilter) return false;
    if (!historySearch.trim()) return true;
    const q = historySearch.trim().toLowerCase();
    return (
      lz(lang, s.title).toLowerCase().includes(q) ||
      s.modelId.toLowerCase().includes(q) ||
      s.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  });

  const canSend = Boolean(inputText.trim() || pendingAttachments.length > 0);
  const currentTemp = activeSession.temperature ?? 0.7;

  return (
    <div className="flex-1 min-h-0 flex relative" style={{ background: 'var(--bg)' }}>
      {/* 隐藏原生文件选择器 */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files, 'file');
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files, 'image');
          e.target.value = '';
        }}
      />

      {/* 平板 & 桌面端可收起历史会话侧栏 */}
      {desktopSidebarOpen && (
        <aside
          aria-label={en ? 'Chat History' : '历史会话'}
          className="hidden md:flex flex-col w-[240px] lg:w-[272px] shrink-0 border-r"
          style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
        >
        <div
          className="min-h-[52px] px-3 flex items-center justify-between gap-1.5 border-b shrink-0"
          style={{ borderColor: 'var(--divider)' }}
        >
          <span className="text-[14px] font-semibold truncate flex-1 min-w-0" style={{ color: 'var(--fg)' }}>
            {en ? 'Conversations' : '会话列表'}
          </span>
          <button
            type="button"
            onClick={() => onCreateSession(currentProvider?.id, currentModel?.id)}
            aria-label={en ? 'New Chat' : '新建对话'}
            className="px-2 py-1 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
            style={{ color: 'var(--accent)', background: 'var(--accent-weak)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{en ? 'New' : '新建'}</span>
          </button>
          <button
            type="button"
            onClick={() => setDesktopSidebarOpen(false)}
            aria-label={en ? 'Hide conversations' : '收起会话列表'}
            title={en ? 'Hide conversations' : '收起会话列表'}
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0 cursor-pointer"
            style={{ color: 'var(--fg-2)' }}
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2.5 border-b shrink-0" style={{ borderColor: 'var(--divider)' }}>
          <div
            className="min-h-[36px] px-2.5 rounded-xl border flex items-center gap-2"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            <Search className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-3)' }} />
            <input
              type="search"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder={en ? 'Search' : '搜索会话'}
              className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12.5px]"
              style={{ color: 'var(--fg)' }}
            />
          </div>
          {folderNames.length > 0 && (
            <div className="no-scrollbar flex gap-1.5 overflow-x-auto mt-2">
              {['all', ...folderNames].map((f) => {
                const active = folderFilter === f;
                return (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFolderFilter(f)}
                    className="min-h-[26px] px-2.5 rounded-full border text-[11px] shrink-0 cursor-pointer"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--divider)',
                      background: active ? 'var(--accent-weak)' : 'var(--raised)',
                      color: active ? 'var(--accent)' : 'var(--fg-2)',
                    }}
                  >
                    {f === 'all' ? (en ? 'All' : '全部') : f}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="sn-scroll flex-1 p-2 space-y-1">
          {filteredHistory.map((s) => {
            const isCur = s.id === activeSession.id;
            const tokTotal = s.messages.reduce((n, m) => n + (m.usage?.totalTokens || 0), 0);
            return (
              <div key={s.id} className="flex items-center gap-1 group">
                <button
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  className="flex-1 min-w-0 text-left px-2.5 py-2 rounded-xl cursor-pointer transition-colors"
                  style={{ background: isCur ? 'var(--accent-weak)' : 'transparent' }}
                >
                  <div
                    className="text-[13px] font-semibold truncate"
                    style={{ color: isCur ? 'var(--accent)' : 'var(--fg)' }}
                  >
                    {lz(lang, s.title)}
                  </div>
                  <div className="mt-0.5 font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                    {s.modelId} · {lz(lang, s.updatedAt)}
                    {tokTotal > 0 ? ` · ${tokTotal >= 1000 ? (tokTotal / 1000).toFixed(1) + 'k' : tokTotal} tok` : ''}
                  </div>
                </button>
                {sessions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteSession(s.id)}
                    aria-label={en ? `Delete ${s.title}` : `删除 ${s.title}`}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-lg shrink-0 opacity-60 hover:opacity-100 cursor-pointer"
                    style={{ color: 'var(--fg-3)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>
      )}

      {/* 右侧主对话区 */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
      {/* 顶栏高度统一 (min-h-[52px]) */}
      <header
        className="flex items-center gap-1 min-h-[52px] px-2 md:px-3 shrink-0 border-b"
        style={{ background: 'var(--bg)', borderColor: 'var(--divider)' }}
      >
        <button
          type="button"
          onClick={onBack}
          aria-label={en ? 'Back' : '返回'}
          title={en ? 'Back' : '返回上一页'}
          className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-xl cursor-pointer active:scale-95 transition-transform"
          style={{ color: 'var(--fg-2)' }}
        >
          <ArrowLeft className="w-[20px] h-[20px]" />
        </button>

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          aria-label={en ? 'History' : '历史会话'}
          className="w-10 h-10 shrink-0 inline-flex md:hidden items-center justify-center rounded-xl cursor-pointer"
          style={{ color: 'var(--fg-2)' }}
        >
          <PanelLeft className="w-[19px] h-[19px]" />
        </button>

        {!desktopSidebarOpen && (
          <button
            type="button"
            onClick={() => setDesktopSidebarOpen(true)}
            aria-label={en ? 'Show conversations' : '展开会话列表'}
            title={en ? 'Show conversations' : '展开会话列表'}
            className="w-10 h-10 shrink-0 hidden md:inline-flex items-center justify-center rounded-xl cursor-pointer transition-colors"
            style={{ color: 'var(--fg-2)' }}
          >
            <PanelLeft className="w-[19px] h-[19px]" />
          </button>
        )}

        <div className="flex-1 min-w-0 px-1 text-center md:text-left">
          <div className="text-[15px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
            {lz(lang, activeSession.title)}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMemorySheetOpen(true)}
          aria-label={en ? 'Living Memory' : '伙伴记忆'}
          title={en ? 'Living Memory' : '伙伴记忆'}
          className="relative w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-xl cursor-pointer"
          style={{ color: activeSession.companionMode === false ? 'var(--fg-3)' : 'var(--fg-2)' }}
        >
          <BookHeart className="w-[18px] h-[18px]" />
          {(memoryOverview?.stats.pendingProposals ?? 0) > 0 && (
            <span
              className="absolute top-2 right-2 w-2 h-2 rounded-full"
              style={{ background: 'var(--accent)' }}
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setTitleDraft(lz(lang, activeSession.title));
            setSessionConfigOpen(true);
          }}
          aria-label={en ? 'Session Settings' : '会话设置'}
          className="w-10 h-10 shrink-0 inline-flex items-center justify-center rounded-xl cursor-pointer"
          style={{ color: 'var(--fg-2)' }}
        >
          <SlidersHorizontal className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          onClick={() => onCreateSession(currentProvider?.id, currentModel?.id)}
          aria-label={en ? 'New Chat' : '新建对话'}
          className={`w-10 h-10 shrink-0 inline-flex ${desktopSidebarOpen ? 'md:hidden' : ''} items-center justify-center rounded-xl cursor-pointer`}
          style={{ color: 'var(--accent)' }}
        >
          <MessageSquarePlus className="w-[19px] h-[19px]" />
        </button>
      </header>

      {/* 对话消息流 */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            setShowJumpBottom(el.scrollTop + el.clientHeight < el.scrollHeight - 160);
          }}
          className="sn-scroll flex-1 px-4 md:px-6 pt-3 pb-4"
        >
          <div className="max-w-3xl mx-auto w-full h-full space-y-4">
          {activeSession.messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-2 py-6 space-y-5">
              <div className="space-y-1.5">
                <div
                  className="w-12 h-12 rounded-2xl mx-auto grid place-items-center border shadow-sm"
                  style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--accent)' }}
                >
                  <MessagesSquare className="w-5 h-5" />
                </div>
                <button
                  type="button"
                  onClick={() => setModelPickerOpen(true)}
                  className="inline-flex items-center gap-1 font-mono-tabular text-[15px] font-semibold cursor-pointer"
                  style={{ color: 'var(--fg)' }}
                >
                  <span>{localAgentName || currentModel?.id || (en ? 'Select model' : '选择模型')}</span>
                  <ChevronDown className="w-4 h-4" style={{ color: 'var(--fg-3)' }} />
                </button>
                <div className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
                  {currentProvider?.name || (en ? 'No API' : '未配置 API')} ·{' '}
                  {currentPreset ? lz(lang, currentPreset.name) : en ? 'Default' : '默认'}
                </div>
              </div>

              <div className="w-full max-w-2xl grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {starterPrompts.map((prompt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSend(prompt)}
                    className="w-full px-3.5 py-2.5 rounded-2xl border text-left text-[12.5px] leading-snug cursor-pointer transition-colors"
                    style={{
                      background: 'var(--raised)',
                      borderColor: 'var(--divider)',
                      color: 'var(--fg-2)',
                    }}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            activeSession.messages.map((m: StandaloneMessage, idx: number) => {
              if (m.notice?.kind === 'context-limit') {
                return (
                  <div
                    key={m.id}
                    className="rounded-xl border p-3 space-y-2"
                    style={{ borderColor: 'var(--accent)', background: 'var(--accent-weak)' }}
                  >
                    <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                      {en ? 'This conversation reached the context limit' : '这个会话的上下文已经到上限'}
                    </div>
                    <div className="text-[11.5px] leading-4" style={{ color: 'var(--fg-2)' }}>
                      {en
                        ? 'Start a new chat that continues from the summary below.'
                        : '开一个新会话，从下面的摘要继续聊。'}
                    </div>
                    <details className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                      <summary className="cursor-pointer">{en ? 'Show summary' : '查看摘要'}</summary>
                      <pre
                        className="whitespace-pre-wrap mt-1.5 max-h-48 overflow-auto font-sans"
                        style={{ color: 'var(--fg-3)' }}
                      >
                        {m.notice.summary}
                      </pre>
                    </details>
                    <button
                      type="button"
                      onClick={() => onStartRotatedSession(m.notice!.summary, m.notice!.title, activeSession)}
                      className="min-h-[38px] px-3 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                      style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                    >
                      {en ? 'Start new chat with summary' : '开始新会话（带摘要）'}
                    </button>
                  </div>
                );
              }

              if (m.role === 'system') {
                return (
                  <div key={m.id} className="flex items-center gap-3 py-1">
                    <div className="flex-1 h-px" style={{ background: 'var(--divider)' }} />
                    <span className="text-[11px] font-mono-tabular shrink-0" style={{ color: 'var(--fg-3)' }}>
                      {lz(lang, m.content)}
                    </span>
                    <div className="flex-1 h-px" style={{ background: 'var(--divider)' }} />
                  </div>
                );
              }

              if (m.role === 'user') {
                const isEditing = editingMsgId === m.id;
                return (
                  <div key={m.id} className="flex flex-col items-end gap-1.5 group">
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="max-w-[85%] flex flex-wrap justify-end gap-1.5">
                        {m.attachments.map((att) =>
                          att.kind === 'image' && att.previewUrl ? (
                            <img
                              key={att.id}
                              src={att.previewUrl}
                              alt={att.name}
                              className="w-20 h-20 object-cover rounded-xl border"
                              style={{ borderColor: 'var(--divider)' }}
                            />
                          ) : (
                            <div
                              key={att.id}
                              className="px-2.5 py-1.5 rounded-xl border inline-flex items-center gap-1.5 text-[12px]"
                              style={{
                                background: 'var(--raised)',
                                borderColor: 'var(--divider)',
                                color: 'var(--fg-2)',
                              }}
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                              <span className="max-w-[140px] truncate">{att.name}</span>
                              <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--fg-3)' }}>
                                {att.size}
                              </span>
                            </div>
                          ),
                        )}
                      </div>
                    )}

                    {isEditing ? (
                      <div
                        className="w-full max-w-[92%] rounded-2xl border p-2.5 space-y-2"
                        style={{ background: 'var(--raised)', borderColor: 'var(--accent)' }}
                      >
                        <textarea
                          rows={3}
                          value={editingMsgText}
                          onChange={(e) => setEditingMsgText(e.target.value)}
                          className="w-full bg-transparent border-0 outline-none text-[13.5px] leading-snug resize-none"
                          style={{ color: 'var(--fg)' }}
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingMsgId(null)}
                            className="px-3 py-1 rounded-lg border text-[12px] cursor-pointer"
                            style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                          >
                            {en ? 'Cancel' : '取消'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditAndResend(idx, editingMsgText)}
                            className="px-3 py-1 rounded-lg text-[12px] font-semibold cursor-pointer"
                            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                          >
                            {en ? 'Save & Resend' : '保存重发'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div
                          className="max-w-[85%] px-3.5 py-2.5 rounded-[16px] rounded-br-[4px] border text-[14px] leading-[1.55] whitespace-pre-wrap break-words"
                          style={{
                            background: 'var(--accent-weak)',
                            borderColor: 'var(--accent)',
                            color: 'var(--fg)',
                          }}
                        >
                          {m.content}
                        </div>
                        <div className="flex items-center gap-3 pr-1">
                          <button
                            type="button"
                            onClick={() => onCopy(m.content, en ? 'Copied' : '已复制')}
                            className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                            style={{ color: 'var(--fg-3)' }}
                          >
                            <Copy className="w-3 h-3" />
                            <span>{en ? 'Copy' : '复制'}</span>
                          </button>
                          {!isStreaming && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(m.id);
                                  setEditingMsgText(m.content);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                                style={{ color: 'var(--fg-3)' }}
                              >
                                <Pencil className="w-3 h-3" />
                                <span>{en ? 'Edit' : '编辑'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteMessage(m.id)}
                                className="inline-flex items-center gap-1 text-[11px] cursor-pointer"
                                style={{ color: 'var(--fg-3)' }}
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>{en ? 'Delete' : '删除'}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              }

              const isLastAssistant = idx === activeSession.messages.length - 1;
              const reasoningOpen = expandedReasonings[m.id] ?? (isStreaming && isLastAssistant && !m.content);
              const toolsOpen = expandedTools[m.id] ?? (isStreaming && isLastAssistant && !m.content);

              return (
                <div key={m.id} className="space-y-2">
                  <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--fg-3)' }}>
                    {activeSession.localAgent ? localAgentName : `${m.modelId || currentModel?.id} · ${m.providerName || currentProvider?.name}`}
                    {m.durationMs ? ` · ${(m.durationMs / 1000).toFixed(1)}s` : ''}
                    {m.usage?.totalTokens
                      ? ` · ${m.usage.estimated ? '≈' : ''}${m.usage.totalTokens} tokens`
                      : ''}
                  </div>

                  {m.toolEvents && m.toolEvents.length > 0 && (
                    <div
                      className="rounded-xl border overflow-hidden"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedTools((prev) => ({ ...prev, [m.id]: !toolsOpen }))}
                        className="w-full min-h-[36px] px-3 flex items-center justify-between gap-2 text-[12px] font-medium cursor-pointer"
                        style={{ color: 'var(--fg-2)' }}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          {m.toolEvents.some((t) => t.status === 'running') ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                          ) : (
                            <Wrench className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                          )}
                          <span className="truncate">
                            {en
                              ? `Tools & Memory · ${m.toolEvents.length} steps`
                              : `记忆 / 联网 / 电脑调用 · ${m.toolEvents.length} 步`}
                          </span>
                        </span>
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 transition-transform ${toolsOpen ? 'rotate-90' : ''}`}
                          style={{ color: 'var(--fg-3)' }}
                        />
                      </button>
                      {toolsOpen && (
                        <div className="px-3 py-2 border-t space-y-1.5" style={{ borderColor: 'var(--divider)' }}>
                          {m.toolEvents.map((t) => (
                            <div key={t.id} className="flex items-center justify-between gap-2 text-[12px]">
                              <span className="inline-flex items-center gap-1.5 min-w-0" style={{ color: 'var(--fg)' }}>
                                {t.status === 'running' ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                                ) : t.status === 'error' ? (
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--err)' }} />
                                ) : t.status === 'awaiting_approval' ? (
                                  <Clock className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--ok)' }} />
                                )}
                                <span className="truncate">{t.label}</span>
                              </span>
                              {t.summary && (
                                <span className="font-mono-tabular text-[11px] shrink-0" style={{ color: 'var(--fg-3)' }}>
                                  {t.summary}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {m.reasoning && (
                    <div
                      className="rounded-xl border overflow-hidden"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedReasonings((prev) => ({ ...prev, [m.id]: !reasoningOpen }))}
                        className="w-full min-h-[36px] px-3 flex items-center justify-between gap-2 text-[12px] font-medium cursor-pointer"
                        style={{ color: 'var(--fg-2)' }}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <ListTree className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                          <span>
                            {isStreaming && isLastAssistant && !m.content
                              ? en
                                ? 'Thinking…'
                                : '思考中'
                              : en
                                ? 'Thought process'
                                : '已深度思考'}
                          </span>
                        </span>
                        <ChevronRight
                          className={`w-4 h-4 transition-transform ${reasoningOpen ? 'rotate-90' : ''}`}
                          style={{ color: 'var(--fg-3)' }}
                        />
                      </button>
                      {reasoningOpen && (
                        <div
                          className="px-3 pb-2.5 pt-1 border-t text-[12px] leading-[1.6] whitespace-pre-wrap break-words"
                          style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                        >
                          {m.reasoning}
                        </div>
                      )}
                    </div>
                  )}

                  {m.error ? (
                    <div
                      className="rounded-xl border p-3 text-[12.5px] space-y-2"
                      style={{
                        background: 'var(--err-weak)',
                        borderColor: 'var(--err)',
                        color: 'var(--err)',
                      }}
                    >
                      <div>{m.error}</div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={onOpenProvidersManager}
                          className="px-2.5 py-1.5 rounded-lg border text-[12px] font-medium cursor-pointer"
                          style={{ borderColor: 'var(--err)', color: 'var(--fg)' }}
                        >
                          {en ? 'API Settings' : 'API 设置'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRegenerateLast(activeSession.id)}
                          className="px-2.5 py-1.5 rounded-lg text-[12px] font-semibold cursor-pointer"
                          style={{ background: 'var(--raised)', color: 'var(--fg)' }}
                        >
                          {en ? 'Retry' : '重试'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ color: 'var(--fg)' }}>
                      {m.content ? (
                        <MarkdownLite lang={lang} text={m.content} onCopyCode={(c) => onCopy(c, en ? 'Copied' : '已复制')} />
                      ) : isStreaming && isLastAssistant ? (
                        <div className="inline-flex gap-1.5 py-2">
                          <i className="w-1.5 h-1.5 rounded-full sn-typing-dot" style={{ background: 'var(--fg-3)' }} />
                          <i className="w-1.5 h-1.5 rounded-full sn-typing-dot" style={{ background: 'var(--fg-3)' }} />
                          <i className="w-1.5 h-1.5 rounded-full sn-typing-dot" style={{ background: 'var(--fg-3)' }} />
                        </div>
                      ) : null}
                      {isStreaming && isLastAssistant && m.content && <span className="sn-cursor" />}
                    </div>
                  )}

                  {/* 长期记忆提案确认卡 (Living-Agent-OS) */}
                  {m.memoryProposals && m.memoryProposals.length > 0 && (
                    <div className="space-y-2">
                      {m.memoryProposals.map((prop) => (
                        <div
                          key={prop.id}
                          className="rounded-xl border p-3 space-y-2"
                          style={{
                            background: 'var(--raised)',
                            borderColor: prop.status === 'pending' ? 'var(--accent)' : 'var(--divider)',
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                                <BookHeart className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                                <span className="truncate">{prop.title}</span>
                              </div>
                              <div className="font-mono-tabular text-[11px]" style={{ color: 'var(--fg-3)' }}>
                                {prop.targetPath}
                              </div>
                            </div>
                            {prop.status !== 'pending' && (
                              <span
                                className="text-[11px] font-medium shrink-0"
                                style={{ color: prop.status === 'applied' ? 'var(--ok)' : 'var(--fg-3)' }}
                              >
                                {prop.status === 'applied'
                                  ? en
                                    ? 'Saved'
                                    : '已写入长期记忆'
                                  : en
                                    ? 'Ignored'
                                    : '已忽略'}
                              </span>
                            )}
                          </div>
                          <div className="text-[12.5px] leading-snug" style={{ color: 'var(--fg)' }}>
                            {prop.change}
                          </div>
                          {prop.futureEffect && (
                            <div className="text-[11.5px]" style={{ color: 'var(--fg-2)' }}>
                              {en ? 'Effect: ' : '长期作用：'}
                              {prop.futureEffect}
                            </div>
                          )}
                          {prop.status === 'pending' && (
                            <div className="flex gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => onResolveMemoryProposal(activeSession.id, m.id, prop.id, true)}
                                className="flex-1 min-h-[36px] px-3 rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{en ? 'Confirm & Write' : '确认写入长期记忆'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onResolveMemoryProposal(activeSession.id, m.id, prop.id, false)}
                                className="px-3 min-h-[36px] rounded-lg border text-[12px] cursor-pointer"
                                style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                              >
                                {en ? 'Ignore' : '忽略'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 电脑操作人工审批卡 */}
                  {m.deviceActions && m.deviceActions.length > 0 && (
                    <div className="space-y-2">
                      {m.deviceActions.map((act) => (
                        <div
                          key={act.id}
                          className="rounded-xl border p-3 space-y-2"
                          style={{
                            background: 'var(--raised)',
                            borderColor: act.status === 'pending' ? 'var(--accent)' : 'var(--divider)',
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[13px] font-semibold flex items-center gap-1.5" style={{ color: 'var(--fg)' }}>
                                <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                                <span className="truncate">
                                  {act.deviceName} ·{' '}
                                  {act.kind === 'command'
                                    ? en
                                      ? 'Run Command'
                                      : '执行电脑命令'
                                    : act.kind === 'run_agent'
                                      ? en
                                        ? `Run ${act.agent || 'agent'}`
                                        : `运行 ${act.agent || 'agent'}`
                                      : en
                                        ? 'Write File'
                                        : '写入电脑文件'}
                                </span>
                              </div>
                              {act.reason && (
                                <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                                  {act.reason}
                                </div>
                              )}
                            </div>
                            {act.status !== 'pending' && (
                              <span
                                className="text-[11px] font-mono-tabular shrink-0"
                                style={{
                                  color:
                                    act.status === 'done'
                                      ? 'var(--ok)'
                                      : act.status === 'failed'
                                        ? 'var(--err)'
                                        : 'var(--fg-3)',
                                }}
                              >
                                {act.status === 'running'
                                  ? en
                                    ? 'Running…'
                                    : '执行中…'
                                  : act.status === 'done'
                                    ? en
                                      ? `Done${act.exitCode !== undefined && act.exitCode !== null ? ` (${act.exitCode})` : ''}`
                                      : `已完成${act.exitCode !== undefined && act.exitCode !== null ? ` (${act.exitCode})` : ''}`
                                    : act.status === 'failed'
                                      ? en
                                        ? 'Failed'
                                        : '执行失败'
                                      : en
                                        ? 'Rejected'
                                        : '已拒绝'}
                              </span>
                            )}
                          </div>

                          <pre
                            className="p-2.5 rounded-lg border font-mono-tabular text-[12px] whitespace-pre-wrap break-all"
                            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
                          >
                            {act.kind === 'command'
                              ? `${act.cwd ? `(${act.cwd}) $ ` : '$ '}${act.command || ''}`
                              : `${act.path || ''}${act.preview ? `\n\n${act.preview}` : ''}`}
                          </pre>

                          {act.output && (
                            <pre
                              className="p-2.5 rounded-lg border font-mono-tabular text-[11.5px] whitespace-pre-wrap break-words max-h-[180px] overflow-y-auto"
                              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                            >
                              {act.output}
                            </pre>
                          )}

                          {act.status === 'pending' && (
                            <div className="flex gap-2 pt-0.5">
                              <button
                                type="button"
                                onClick={() => onResolveDeviceAction(activeSession.id, m.id, act.id, true)}
                                className="flex-1 min-h-[36px] px-3 rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                                style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{en ? 'Approve & Run' : '批准执行'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onResolveDeviceAction(activeSession.id, m.id, act.id, false)}
                                className="px-3 min-h-[36px] rounded-lg border text-[12px] cursor-pointer"
                                style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
                              >
                                {en ? 'Reject' : '拒绝'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {!(isStreaming && isLastAssistant) && m.sources && m.sources.length > 0 && (
                    <div
                      className="rounded-xl border p-2.5 space-y-1.5"
                      style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--fg-2)' }}>
                        <Globe className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                        <span>{en ? `Sources · ${m.sources.length}` : `参考来源 · ${m.sources.length}`}</span>
                      </div>
                      <div className="space-y-1">
                        {m.sources.map((src, sIdx) => (
                          <button
                            key={sIdx}
                            type="button"
                            onClick={() => onCopy(src.url, en ? 'URL copied' : '已复制来源链接')}
                            className="w-full flex items-center justify-between gap-2 text-left text-[11.5px] py-0.5 cursor-pointer"
                            style={{ color: 'var(--fg-2)' }}
                          >
                            <span className="truncate flex-1">{src.title}</span>
                            <span className="font-mono-tabular text-[10.5px] shrink-0 inline-flex items-center gap-1" style={{ color: 'var(--fg-3)' }}>
                              {getDomain(src.url)}
                              <ExternalLink className="w-3 h-3" />
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {!(isStreaming && isLastAssistant) && m.content && !m.error && (
                    <div className="flex items-center gap-3 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onCopy(m.content, en ? 'Copied' : '已复制')}
                        className="inline-flex items-center gap-1 text-[11.5px] py-1 cursor-pointer"
                        style={{ color: 'var(--fg-3)' }}
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{en ? 'Copy' : '复制'}</span>
                      </button>
                      {isLastAssistant && (
                        <button
                          type="button"
                          onClick={() => onRegenerateLast(activeSession.id)}
                          className="inline-flex items-center gap-1 text-[11.5px] py-1 cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{en ? 'Retry' : '重答'}</span>
                        </button>
                      )}
                      {!isStreaming && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMessage(m.id)}
                          className="inline-flex items-center gap-1 text-[11.5px] py-1 cursor-pointer"
                          style={{ color: 'var(--fg-3)' }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{en ? 'Delete' : '删除'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          </div>
        </div>

        {showJumpBottom && (
          <button
            type="button"
            onClick={() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })}
            aria-label={en ? 'Scroll to bottom' : '跳到底部'}
            className="absolute right-3.5 bottom-3 z-10 w-10 h-10 rounded-full border grid place-items-center shadow-lg cursor-pointer"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 底部输入区 */}
      <div className="relative px-3 md:px-6 pb-2.5 md:pb-4 pt-1 shrink-0" style={{ background: 'var(--bg)' }}>
        <div className="max-w-3xl mx-auto w-full">
        {/* Slash `/` 快捷指令菜单 */}
        {slashQuery !== null && slashMatches.length > 0 && (
          <div
            className="mb-2 rounded-2xl border overflow-hidden divide-y shadow-lg max-h-[180px] overflow-y-auto"
            style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
          >
            {slashMatches.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => {
                  onUpdateSession(activeSession.id, { presetId: pr.id });
                  setInputText('');
                  onToast(en ? `Preset: ${lz(lang, pr.name)}` : `已切换预设：${pr.name}`);
                  inputRef.current?.focus();
                }}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold" style={{ color: 'var(--fg)' }}>
                    /{lz(lang, pr.name)}
                  </div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                    {lz(lang, pr.prompt)}
                  </div>
                </div>
                {pr.id === currentPreset?.id && (
                  <Check className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                )}
              </button>
            ))}
          </div>
        )}

        {/* 深度思考与联网搜索放在输入框上方；本机 Agent 用自己的 CLI 配置 */}
        {!activeSession.localAgent && (
        <div className="flex items-center gap-1.5 pb-2">
          <button
            type="button"
            onClick={() =>
              onUpdateSession(activeSession.id, { deepThinking: !activeSession.deepThinking })
            }
            className="min-h-[32px] px-3 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            style={{
              borderColor: activeSession.deepThinking ? 'var(--accent)' : 'var(--divider)',
              background: activeSession.deepThinking ? 'var(--accent-weak)' : 'var(--raised)',
              color: activeSession.deepThinking ? 'var(--accent)' : 'var(--fg-2)',
            }}
          >
            <Gauge className="w-3.5 h-3.5" />
            <span>{en ? 'Deep Think' : '深度思考'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateSession(activeSession.id, { webSearch: !activeSession.webSearch })
            }
            className="min-h-[32px] px-3 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            style={{
              borderColor: activeSession.webSearch ? 'var(--accent)' : 'var(--divider)',
              background: activeSession.webSearch ? 'var(--accent-weak)' : 'var(--raised)',
              color: activeSession.webSearch ? 'var(--accent)' : 'var(--fg-2)',
            }}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{en ? 'Web Search' : '联网搜索'}</span>
          </button>
        </div>
        )}

        <div
          className="rounded-[20px] border p-2.5 space-y-2 transition-colors"
          style={{ background: 'var(--raised)', borderColor: 'var(--divider)', boxShadow: 'var(--shadow-1)' }}
        >
          {/* 待发送附件预览条 */}
          {pendingAttachments.length > 0 && (
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
              {pendingAttachments.map((att) => (
                <div
                  key={att.id}
                  className="relative shrink-0 rounded-xl border overflow-hidden flex items-center gap-1.5 pr-6"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                >
                  {att.kind === 'image' && att.previewUrl ? (
                    <img src={att.previewUrl} alt={att.name} className="w-10 h-10 object-cover" />
                  ) : (
                    <div className="pl-2.5 py-1.5 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="max-w-[110px]">
                        <div className="text-[11.5px] font-medium truncate" style={{ color: 'var(--fg)' }}>
                          {att.name}
                        </div>
                        <div className="font-mono-tabular text-[10px]" style={{ color: 'var(--fg-3)' }}>
                          {att.size}
                        </div>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={en ? `Remove ${att.name}` : `移除 ${att.name}`}
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="absolute top-1 right-1 w-4 h-4 rounded-full grid place-items-center cursor-pointer"
                    style={{ background: 'rgba(0,0,0,0.55)', color: '#fff' }}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={inputRef}
            rows={1}
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(108, e.target.scrollHeight)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={en ? 'Send message' : '发送消息'}
            aria-label={en ? 'Send message' : '发送消息'}
            className="w-full min-h-[36px] max-h-[108px] px-1.5 py-1 bg-transparent border-0 text-[14px] leading-snug outline-none resize-none"
            style={{ color: 'var(--fg)' }}
          />

          <div className="flex items-center justify-between gap-2">
            {/* 左：选择模型按钮放在会话框内 */}
            <button
              type="button"
              onClick={() => setModelPickerOpen(true)}
              aria-label={en ? 'Select model' : '选择模型'}
              className="min-w-0 max-w-[230px] min-h-[32px] px-2.5 rounded-full border inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              style={{
                background: 'var(--input)',
                borderColor: 'var(--divider)',
                color: 'var(--fg)',
              }}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{
                  background:
                    currentProvider?.hasKey || currentProvider?.apiKey.trim()
                      ? 'var(--ok)'
                      : 'var(--accent)',
                }}
              />
              <span className="font-mono-tabular text-[12px] font-medium truncate">
                {localAgentName || currentModel?.id || (en ? 'Select model' : '选择模型')}
              </span>
              <ChevronDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--fg-2)' }} />
            </button>

            {/* 右：+ 上传/工具 + 发送 */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setPlusMenuOpen(true)}
                aria-label={en ? 'Tools and attachments' : '添加附件或工具'}
                className="w-9 h-9 rounded-full border grid place-items-center cursor-pointer"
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
                onClick={isStreaming ? onStopStream : () => handleSend()}
                disabled={!isStreaming && !canSend}
                aria-label={isStreaming ? (en ? 'Stop' : '停止') : en ? 'Send' : '发送'}
                className="w-9 h-9 rounded-full grid place-items-center cursor-pointer disabled:opacity-40 transition-opacity"
                style={
                  isStreaming
                    ? { background: 'transparent', border: '1px solid var(--err)', color: 'var(--err)' }
                    : { background: 'var(--accent-solid)', color: 'var(--on-accent)' }
                }
              >
                {isStreaming ? <Square className="w-3.5 h-3.5" /> : <ArrowUp className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
        </div>
      </div>
      </div>

      {/* 1. 模型切换 Sheet */}
      <BottomSheet
        open={modelPickerOpen}
        title={en ? 'Select Model' : '选择模型'}
        lang={lang}
        onClose={() => {
          setModelPickerOpen(false);
          setModelSearch('');
        }}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setModelPickerOpen(false);
              setModelSearch('');
              onOpenProvidersManager();
            }}
            className="px-2.5 py-1.5 text-[12px] font-semibold cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            {en ? 'API Providers' : 'API 管理'}
          </button>
        }
      >
        <div className="space-y-3.5">
          {enabledProviders.length > 0 && (
            <div
              className="min-h-[38px] px-3 rounded-xl border flex items-center gap-2"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              <input
                value={modelSearch}
                onChange={(e) => setModelSearch(e.target.value)}
                placeholder={en ? 'Search provider or model…' : '搜索供应商或模型…'}
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13px]"
                style={{ color: 'var(--fg)' }}
              />
              {modelSearch && (
                <button
                  type="button"
                  onClick={() => setModelSearch('')}
                  aria-label={en ? 'Clear search' : '清空搜索'}
                  className="p-0.5 cursor-pointer"
                  style={{ color: 'var(--fg-3)' }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {localAgents.length > 0 && (
            <div className="space-y-1.5">
              <div className="px-1 text-[12px] font-semibold" style={{ color: 'var(--fg-2)' }}>
                {en ? 'This computer' : '这台电脑'}
              </div>
              <div className="rounded-xl border overflow-hidden divide-y" style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}>
                {localAgents.map((a) => {
                  const selected = activeSession.localAgent === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        onUpdateSession(activeSession.id, {
                          localAgent: a.id,
                          agentSessionId: undefined,
                          providerId: '',
                          modelId: '',
                        });
                        setModelPickerOpen(false);
                        setModelSearch('');
                      }}
                      className="w-full min-h-[44px] px-3 flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)', opacity: selected ? 1 : 0 }} />
                      <span className="flex-1 min-w-0 text-[13.5px] font-medium truncate" style={{ color: 'var(--fg)' }}>
                        {a.name}
                      </span>
                      <span className="text-[10.5px] font-mono-tabular truncate max-w-[45%]" style={{ color: 'var(--fg-3)' }}>
                        {a.path}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {filteredPickerProviders.length ? (
            filteredPickerProviders.map((prov) => (
              <div key={prov.id} className="space-y-1.5">
                <div className="flex items-center justify-between px-1 text-[12px]" style={{ color: 'var(--fg-2)' }}>
                  <span className="font-semibold">{prov.name}</span>
                  <span
                    className="font-mono-tabular text-[11px]"
                    style={{ color: prov.hasKey || prov.apiKey.trim() ? 'var(--ok)' : 'var(--fg-3)' }}
                  >
                    {prov.hasKey || prov.apiKey.trim() ? (en ? 'Key set' : '已配 Key') : en ? 'Simulated' : '未填 Key'}
                  </span>
                </div>
                <div
                  className="rounded-xl border overflow-hidden divide-y"
                  style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
                >
                  {prov.models.map((m) => {
                    const selected = activeSession.providerId === prov.id && activeSession.modelId === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onUpdateSession(activeSession.id, {
                            providerId: prov.id,
                            modelId: m.id,
                            localAgent: undefined,
                            deepThinking: Boolean(m.supportsReasoning),
                          });
                          setModelPickerOpen(false);
                          setModelSearch('');
                        }}
                        className="w-full min-h-[44px] px-3 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <Check
                          className="w-4 h-4 shrink-0"
                          style={{ color: 'var(--accent)', opacity: selected ? 1 : 0 }}
                        />
                        <span className="flex-1 min-w-0 font-mono-tabular text-[13.5px] font-medium truncate" style={{ color: 'var(--fg)' }}>
                          {m.id}
                        </span>
                        {m.supportsReasoning && (
                          <span className="text-[11px] font-mono-tabular shrink-0" style={{ color: 'var(--accent)' }}>
                            {en ? 'Reason' : '思考'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          ) : (
            <div className="py-8 text-center space-y-2">
              <div className="text-[13.5px]" style={{ color: 'var(--fg-2)' }}>
                {modelSearch ? (en ? 'No matching models' : '没有匹配的模型') : en ? 'No available models' : '无可用模型'}
              </div>
              {modelSearch ? (
                <button
                  type="button"
                  onClick={() => setModelSearch('')}
                  className="min-h-[36px] px-3.5 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-weak)', color: 'var(--accent)' }}
                >
                  {en ? 'Clear search' : '清空搜索'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setModelPickerOpen(false);
                    onOpenProvidersManager();
                  }}
                  className="min-h-[40px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer"
                  style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
                >
                  {en ? 'Configure API' : '配置 API'}
                </button>
              )}
            </div>
          )}
        </div>
      </BottomSheet>

      {/* 2. + 更多（附件 / 清除上下文 / 预设 / API 管理；导出留在会话参数内不重复） */}
      <BottomSheet
        open={plusMenuOpen}
        title={en ? 'Tools & Files' : '工具与附件'}
        lang={lang}
        onClose={() => setPlusMenuOpen(false)}
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-3.5 rounded-2xl border flex flex-col items-start gap-2 text-left cursor-pointer"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <FolderUp className="w-5 h-5" style={{ color: 'var(--accent)' }} />
              <div>
                <div className="text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'Upload File' : '上传文件'}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'Code, logs, docs' : '代码、日志、文档'}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              className="p-3.5 rounded-2xl border flex flex-col items-start gap-2 text-left cursor-pointer"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <ImagePlus className="w-5 h-5" style={{ color: 'var(--accent)' }} />
              <div>
                <div className="text-[13.5px] font-semibold" style={{ color: 'var(--fg)' }}>
                  {en ? 'Upload Image' : '上传图片'}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--fg-3)' }}>
                  {en ? 'Screenshots, charts' : '截图、图表'}
                </div>
              </div>
            </button>
          </div>

          <div
            className="rounded-2xl border overflow-hidden divide-y"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            <button
              type="button"
              onClick={handleClearContext}
              className="w-full min-h-[48px] px-3.5 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 text-[13.5px]" style={{ color: 'var(--fg)' }}>
                <Eraser className="w-4 h-4" style={{ color: 'var(--fg-2)' }} />
                <span>{en ? 'Clear Context' : '清除上下文'}</span>
              </span>
              <span className="text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                {en ? 'Keep history' : '保留可见记录'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPlusMenuOpen(false);
                setAddingPreset(false);
                setPresetPickerOpen(true);
              }}
              className="w-full min-h-[48px] px-3.5 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 text-[13.5px]" style={{ color: 'var(--fg)' }}>
                <ScrollText className="w-4 h-4" style={{ color: 'var(--fg-2)' }} />
                <span>{en ? 'Presets (or type /)' : '对话预设（支持输入 /）'}</span>
              </span>
              <span className="text-[12px]" style={{ color: 'var(--fg-3)' }}>
                {currentPreset ? lz(lang, currentPreset.name) : en ? 'Default' : '默认'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setPlusMenuOpen(false);
                onOpenProvidersManager();
              }}
              className="w-full min-h-[48px] px-3.5 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-2 text-[13.5px]" style={{ color: 'var(--fg)' }}>
                <Settings2 className="w-4 h-4" style={{ color: 'var(--fg-2)' }} />
                <span>{en ? 'API & Models' : 'API 与模型管理'}</span>
              </span>
              <span className="font-mono-tabular text-[12px]" style={{ color: 'var(--fg-3)' }}>
                {en ? `${enabledProviders.length} active` : `${enabledProviders.length} 个服务商`}
              </span>
            </button>
          </div>
        </div>
      </BottomSheet>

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
      </BottomSheet>

      {/* 4. 左侧边栏：会话记录 */}
      <LeftDrawer
        open={historyOpen}
        title={en ? 'History' : '历史记录'}
        lang={lang}
        onClose={() => setHistoryOpen(false)}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setHistoryOpen(false);
              onCreateSession(currentProvider?.id, currentModel?.id);
            }}
            className="px-2 py-1 text-[12px] font-semibold cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            {en ? '+ New' : '+ 新建'}
          </button>
        }
      >
        <div
          className="mb-2.5 min-h-[38px] px-2.5 rounded-xl border flex items-center gap-2"
          style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
        >
          <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
          <input
            type="search"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder={en ? 'Search' : '搜索'}
            className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[13px]"
            style={{ color: 'var(--fg)' }}
          />
        </div>

        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          {filteredHistory.map((s) => {
            const isCur = s.id === activeSession.id;
            return (
              <div key={s.id} className="py-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession(s.id);
                    setHistoryOpen(false);
                  }}
                  className="flex-1 min-w-0 text-left px-1.5 py-1 rounded-lg cursor-pointer"
                  style={{ background: isCur ? 'var(--accent-weak)' : 'transparent' }}
                >
                  <div
                    className="text-[13.5px] font-semibold truncate"
                    style={{ color: isCur ? 'var(--accent)' : 'var(--fg)' }}
                  >
                    {lz(lang, s.title)}
                  </div>
                  <div className="mt-0.5 font-mono-tabular text-[11px] truncate" style={{ color: 'var(--fg-3)' }}>
                    {s.modelId} · {lz(lang, s.updatedAt)}
                  </div>
                </button>
                {sessions.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteSession(s.id)}
                    aria-label={en ? `Delete ${s.title}` : `删除 ${s.title}`}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                    style={{ color: 'var(--fg-3)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </LeftDrawer>

      {/* 5. 预设选择与新增 Sheet */}
      <BottomSheet
        open={presetPickerOpen}
        title={en ? 'Presets' : '预设'}
        lang={lang}
        onClose={() => setPresetPickerOpen(false)}
        rightSlot={
          <button
            type="button"
            onClick={() => {
              setNewPresetName('');
              setNewPresetPrompt('');
              setAddingPreset((v) => !v);
            }}
            className="px-2.5 py-1 text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{addingPreset ? (en ? 'Cancel' : '取消') : en ? 'Add' : '新增预设'}</span>
          </button>
        }
      >
        {addingPreset && (
          <div
            className="mb-3 p-3 rounded-xl border space-y-2"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            <input
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
              placeholder={en ? 'Preset name' : '预设名称'}
              className="w-full min-h-[38px] px-3 rounded-lg border text-[13px] outline-none"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <textarea
              rows={2}
              value={newPresetPrompt}
              onChange={(e) => setNewPresetPrompt(e.target.value)}
              placeholder={en ? 'System prompt' : '系统提示词'}
              className="w-full p-2.5 rounded-lg border text-[13px] outline-none resize-none"
              style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <button
              type="button"
              onClick={() => {
                if (!newPresetName.trim() || !newPresetPrompt.trim()) {
                  onToast(en ? 'Enter name and prompt' : '请填写名称和提示词', 'warn');
                  return;
                }
                const created = onAddPreset(newPresetName.trim(), newPresetPrompt.trim());
                onUpdateSession(activeSession.id, { presetId: created.id });
                setAddingPreset(false);
                setPresetPickerOpen(false);
              }}
              className="w-full min-h-[38px] rounded-lg text-[13px] font-semibold cursor-pointer"
              style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
            >
              {en ? 'Save & Apply' : '保存并应用'}
            </button>
          </div>
        )}

        <div className="divide-y" style={{ borderColor: 'var(--divider)' }}>
          {presets.map((pr) => {
            const active = pr.id === currentPreset?.id;
            return (
              <div key={pr.id} className="py-2.5 flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateSession(activeSession.id, { presetId: pr.id });
                    setPresetPickerOpen(false);
                  }}
                  className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer"
                >
                  <Check
                    className="w-4 h-4 mt-0.5 shrink-0"
                    style={{ color: 'var(--accent)', opacity: active ? 1 : 0 }}
                  />
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold" style={{ color: 'var(--fg)' }}>
                      {lz(lang, pr.name)}
                    </div>
                    <div className="text-[12px] mt-0.5 line-clamp-2" style={{ color: 'var(--fg-2)' }}>
                      {lz(lang, pr.prompt)}
                    </div>
                  </div>
                </button>
                {presets.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeletePreset(pr.id)}
                    aria-label={en ? `Delete ${pr.name}` : `删除 ${pr.name}`}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-lg shrink-0 cursor-pointer"
                    style={{ color: 'var(--fg-3)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </BottomSheet>

      {/* 6. Living-Agent-OS 伙伴记忆管理 Sheet */}
      <LivingMemorySheet
        open={memorySheetOpen}
        lang={lang}
        overview={memoryOverview}
        activeProviderId={currentProvider?.id}
        onClose={() => setMemorySheetOpen(false)}
        onOverviewChange={onMemoryOverviewChange}
        onProposalResolved={onSyncProposalStatus}
        onToast={onToast}
      />
    </div>
  );
};
