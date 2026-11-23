import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { Lang } from '../../i18n/translations';
import { apiFetch } from '../../utils/apiClient';
import { useIsMobileClient } from '../../utils/platform';

export interface MachineDossierView {
  machine: {
    id: string;
    name: string;
    role: string;
    identityStrength: string;
    tags: string[];
    env: string;
    policy: Record<string, unknown>;
  };
  connections: Array<{ id: string; name: string; transport: string; status: string; os: string }>;
  conflicts: Array<{
    id: string;
    identifierType: string;
    detectedMs: number;
    candidateMachineIds: string[];
  }>;
  facts: Array<{
    section: string;
    latest_valid: { status: string; observedMs: number; stale: boolean; data: Record<string, unknown> } | null;
    latest_attempt: { status: string; observedMs: number } | null;
  }>;
  knowledge: Array<{
    path: string;
    title: string;
    origin: string;
    status: string;
    risk: string;
    verifiedBy: string | null;
    contentHash: string;
    updatedMs: number;
    needsReview: boolean;
  }>;
  events: Array<{ id: string; kind: string; summary: string; riskLevel: string; occurredMs: number }>;
}

interface KnowledgeEditor {
  mode: 'new' | 'edit';
  path: string;
  title: string;
  content: string;
  risk: 'normal' | 'dangerous';
  baseHash?: string;
}

interface FactSnapshot {
  id: number;
  section: string;
  observedMs: number;
  status: string;
  stale: boolean;
  data: Record<string, unknown>;
}

interface MetadataDraft {
  role: string;
  tags: string;
  env: string;
  policyText: string;
}

export function MachinePanel({
  machineId,
  lang,
  onToast,
  onPurged,
  deviceId,
  onBound,
}: {
  machineId: string;
  lang: Lang;
  onToast?: (text: string, kind?: 'ok' | 'err' | 'warn') => void;
  onPurged?: () => void;
  deviceId?: string;
  onBound?: (machineId: string) => void;
}) {
  const en = lang === 'en';
  const isMobile = useIsMobileClient();
  const [data, setData] = useState<MachineDossierView | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [review, setReview] = useState<{
    path: string;
    title: string;
    body: string;
    status: string;
    contentHash: string;
  } | null>(null);
  const [editor, setEditor] = useState<KnowledgeEditor | null>(null);
  const [metaDraft, setMetaDraft] = useState<MetadataDraft | null>(null);
  const [search, setSearch] = useState('');
  const [showAllKnowledge, setShowAllKnowledge] = useState(false);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [machines, setMachines] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [bindId, setBindId] = useState('');
  const [factHistory, setFactHistory] = useState<Record<string, FactSnapshot[] | undefined>>({});
  const [brief, setBrief] = useState('');

  const load = () => {
    if (!machineId) return;
    setLoading(true);
    setError('');
    apiFetch<MachineDossierView>(`/api/machines/${encodeURIComponent(machineId)}/dossier`)
      .then((d) => setData(d))
      .catch((err) => setError(err instanceof Error ? err.message : 'load failed'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machineId]);

  useEffect(() => {
    if (machineId) return;
    void apiFetch<{ machines: Array<{ id: string; name: string; role: string }> }>('/api/machines')
      .then((r) => setMachines(r.machines || []))
      .catch(() => setMachines([]));
  }, [machineId]);

  const run = async (label: string, task: () => Promise<void>, success?: string) => {
    if (acting) return;
    setActing(label);
    setError('');
    try {
      await task();
      if (success) onToast?.(success, 'ok');
    } catch (err) {
      const message = err instanceof Error ? err.message : `${label} failed`;
      setError(message);
      onToast?.(message, 'err');
    } finally {
      setActing(null);
    }
  };

  const knowledgePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

  const approve = (row: MachineDossierView['knowledge'][number]) => {
    if (
      row.risk === 'dangerous' &&
      !window.confirm(
        en
          ? 'Approve dangerous knowledge? The Agent will be allowed to use it as confirmed context.'
          : '通过危险知识？Agent 将把它当作已确认上下文使用。',
      )
    ) {
      return;
    }
    void run(
      'approve',
      async () => {
        await apiFetch(
          `/api/machines/${encodeURIComponent(machineId)}/knowledge/${knowledgePath(row.path)}/approve`,
          { method: 'POST', body: JSON.stringify({ baseHash: row.contentHash }) },
        );
        setReview(null);
        load();
      },
      en ? 'Knowledge approved' : '知识已通过',
    );
  };

  const archive = (row: MachineDossierView['knowledge'][number]) => {
    if (!window.confirm(en ? 'Archive this knowledge?' : '归档这条知识？')) return;
    void run(
      'archive',
      async () => {
        await apiFetch(
          `/api/machines/${encodeURIComponent(machineId)}/knowledge/${knowledgePath(row.path)}/archive`,
          { method: 'POST', body: JSON.stringify({ baseHash: row.contentHash }) },
        );
        setReview(null);
        load();
      },
      en ? 'Knowledge archived' : '知识已归档',
    );
  };

  const remove = (row: MachineDossierView['knowledge'][number]) => {
    if (
      !window.confirm(
        en
          ? `Delete "${row.path}" permanently? This cannot be undone.`
          : `永久删除「${row.path}」？此操作不可撤销。`,
      )
    ) {
      return;
    }
    void run(
      'delete',
      async () => {
        await apiFetch(
          `/api/machines/${encodeURIComponent(machineId)}/knowledge/${knowledgePath(row.path)}`,
          { method: 'DELETE' },
        );
        if (review?.path === row.path) setReview(null);
        load();
      },
      en ? 'Knowledge deleted' : '知识已删除',
    );
  };

  const view = (path: string) => {
    void run('view', async () => {
      const doc = await apiFetch<{
        path: string;
        title: string;
        body: string;
        status: string;
        contentHash: string;
      }>(
        `/api/machines/${encodeURIComponent(machineId)}/knowledge/content?path=${encodeURIComponent(path)}`,
      );
      setReview({
        path: doc.path,
        title: doc.title,
        body: doc.body,
        status: doc.status,
        contentHash: doc.contentHash,
      });
    });
  };

  const edit = (row: MachineDossierView['knowledge'][number]) => {
    void run('edit', async () => {
      const doc = await apiFetch<{
        path: string;
        title: string;
        body: string;
        contentHash: string;
        risk: string;
      }>(
        `/api/machines/${encodeURIComponent(machineId)}/knowledge/content?path=${encodeURIComponent(row.path)}`,
      );
      setEditor({
        mode: 'edit',
        path: doc.path,
        title: doc.title,
        content: doc.body,
        risk: doc.risk === 'dangerous' ? 'dangerous' : 'normal',
        baseHash: doc.contentHash,
      });
      setReview(null);
    });
  };

  const saveEditor = () => {
    if (!editor) return;
    if (!editor.path.trim() || !editor.content.trim()) {
      setError(en ? 'Path and content are required' : '路径和正文不能为空');
      return;
    }
    void run(
      'save',
      async () => {
        await apiFetch(`/api/machines/${encodeURIComponent(machineId)}/knowledge`, {
          method: 'POST',
          body: JSON.stringify({
            path: editor.path,
            title: editor.title,
            content: editor.content,
            risk: editor.risk,
            baseHash: editor.mode === 'edit' ? editor.baseHash : undefined,
          }),
        });
        setEditor(null);
        load();
      },
      en ? 'Knowledge saved as proposed' : '知识已保存为待审核',
    );
  };

  const loadHistory = (section: string) => {
    void run('history', async () => {
      const result = await apiFetch<{ history: FactSnapshot[] }>(
        `/api/machines/${encodeURIComponent(machineId)}/facts?section=${encodeURIComponent(section)}&history=1&limit=20`,
      );
      setFactHistory((prev) => ({ ...prev, [section]: result.history || [] }));
    });
  };

  const previewBrief = () => {
    void run('brief', async () => {
      const result = await apiFetch<{ text: string }>(
        `/api/machines/${encodeURIComponent(machineId)}/brief?q=${encodeURIComponent(review?.title || '')}&lang=${en ? 'en' : 'zh'}`,
      );
      setBrief(result.text || '');
    });
  };

  const collect = () => {
    void run(
      'collect',
      async () => {
        await apiFetch(`/api/machines/${encodeURIComponent(machineId)}/collect`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        load();
      },
      en ? 'Facts collected' : '事实已采集',
    );
  };

  const rebuild = () => {
    void run(
      'rebuild',
      async () => {
        const result = await apiFetch<{ indexed: number; dirty: number }>(
          `/api/machines/${encodeURIComponent(machineId)}/knowledge/rebuild`,
          { method: 'POST', body: JSON.stringify({}) },
        );
        load();
        onToast?.(
          en
            ? `Index rebuilt: ${result.indexed} files, ${result.dirty} dirty`
            : `索引已重建：${result.indexed} 个文件，${result.dirty} 个待同步`,
          'ok',
        );
      },
      en ? 'Index rebuilt' : '索引已重建',
    );
  };

  const clearEvents = () => {
    if (
      !window.confirm(
        en
          ? 'Clear normal machine events? High/critical audit events are kept.'
          : '清理普通机器事件？高风险/严重审计会保留。',
      )
    ) {
      return;
    }
    void run(
      'clear',
      async () => {
        await apiFetch(`/api/machines/${encodeURIComponent(machineId)}/events/clear`, {
          method: 'POST',
          body: JSON.stringify({ confirm: true }),
        });
        load();
      },
      en ? 'Normal events cleared' : '普通事件已清理',
    );
  };

  const bind = () => {
    if (!deviceId || !bindId) return;
    void run(
      'bind',
      async () => {
        await apiFetch(`/api/devices/${encodeURIComponent(deviceId)}/machine`, {
          method: 'POST',
          body: JSON.stringify({ machineId: bindId }),
        });
        onBound?.(bindId);
      },
      en ? 'Device bound to machine' : '设备已绑定到机器',
    );
  };

  const purge = () => {
    if (
      !window.confirm(
        en
          ? 'Delete this machine, ALL its connection devices, knowledge files, facts and events? This cannot be undone.'
          : '删除这台机器、它的所有连接设备、知识文件、Facts 和 Events？此操作不可撤销。',
      )
    ) {
      return;
    }
    if (!window.confirm(en ? 'Really delete everything? Last confirmation.' : '真的全部删除？最后一次确认。')) {
      return;
    }
    void run(
      'purge',
      async () => {
        await apiFetch(`/api/machines/${encodeURIComponent(machineId)}/purge`, {
          method: 'POST',
          body: JSON.stringify({ confirm: true, deleteDevices: true }),
        });
        onPurged?.();
      },
      en ? 'Machine purged' : '机器及数据已删除',
    );
  };

  const keepSeparate = (conflictId: string) => {
    void run(
      'conflict',
      async () => {
        await apiFetch(`/api/machines/conflicts/${encodeURIComponent(conflictId)}/resolve`, {
          method: 'POST',
          body: JSON.stringify({ resolution: 'keep_separate' }),
        });
        load();
      },
      en ? 'Identifier kept separate' : '已保持分开',
    );
  };

  const startMetaEdit = () => {
    if (!data) return;
    setMetaDraft({
      role: data.machine.role || '',
      tags: (data.machine.tags || []).join(', '),
      env: data.machine.env || '',
      policyText: JSON.stringify(data.machine.policy || {}, null, 2),
    });
  };

  const saveMeta = () => {
    if (!metaDraft) return;
    let policy: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(metaDraft.policyText || '{}') as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('policy must be a JSON object');
      }
      policy = parsed as Record<string, unknown>;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'invalid policy JSON');
      return;
    }
    void run(
      'meta',
      async () => {
        await apiFetch(`/api/machines/${encodeURIComponent(machineId)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            role: metaDraft.role,
            tags: metaDraft.tags.split(',').map((t) => t.trim()).filter(Boolean),
            env: metaDraft.env,
            policy,
          }),
        });
        setMetaDraft(null);
        load();
      },
      en ? 'Machine updated' : '机器信息已更新',
    );
  };

  const card = 'rounded-2xl border p-3.5';
  const cardStyle = { background: 'var(--raised)', borderColor: 'var(--divider)' };
  const time = (ms: number) => (ms ? new Date(ms).toLocaleString() : '—');
  const actionButton =
    'min-h-[32px] px-2.5 rounded-md border text-[11.5px] cursor-pointer disabled:opacity-50';

  if (!machineId) {
    return (
      <div className={card} style={cardStyle}>
        <div className="text-[13px]" style={{ color: 'var(--fg-2)' }}>
          {en ? 'This device is not bound to a machine identity yet.' : '这台设备尚未绑定机器身份。'}
        </div>
        <div className="text-[11.5px] mt-1 mb-2" style={{ color: 'var(--fg-3)' }}>
          {en
            ? 'Bind it to an existing machine, or re-pair the agent to establish a strong identity.'
            : '可以绑定到已有机器，或重新配对 Agent 建立强身份。'}
        </div>
        {deviceId && machines.length > 0 && (
          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={bindId}
              onChange={(e) => setBindId(e.target.value)}
              className="min-h-[34px] px-2 rounded-lg border text-[12px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              <option value="">{en ? 'Choose machine' : '选择机器'}</option>
              {machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.role || 'unknown'}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={bind}
              disabled={!bindId || Boolean(acting)}
              className={actionButton}
              style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
            >
              {en ? 'Bind' : '绑定'}
            </button>
          </div>
        )}
        {error && <div className="text-[11.5px] mt-2" style={{ color: 'var(--err)' }}>{error}</div>}
      </div>
    );
  }

  const knowledgeQuery = search.trim().toLowerCase();
  const filteredKnowledge = (data?.knowledge || []).filter((k) => {
    if (!knowledgeQuery) return true;
    return `${k.title}\n${k.path}\n${k.status}`.toLowerCase().includes(knowledgeQuery);
  });
  const visibleKnowledge = showAllKnowledge
    ? filteredKnowledge
    : filteredKnowledge.slice(0, 20);
  const visibleEvents = showAllEvents ? data?.events || [] : (data?.events || []).slice(0, 10);

  return (
    <div className="space-y-3">
      <div className={`${card} flex items-start justify-between gap-3`} style={cardStyle}>
        <div className="min-w-0">
          <div className="text-[14px] font-medium" style={{ color: 'var(--fg)' }}>
            {data?.machine.name || machineId}
          </div>
          <div className="text-[12px] mt-0.5 truncate font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
            {machineId} · {data?.machine.role || '—'} · {data?.machine.identityStrength || '—'}
          </div>
          {(data?.machine.tags?.length || data?.machine.env) && (
            <div className="text-[11.5px] mt-1" style={{ color: 'var(--fg-2)' }}>
              {data?.machine.tags?.length ? `#${data.machine.tags.join(' #')}` : ''}
              {data?.machine.tags?.length && data?.machine.env ? ' · ' : ''}
              {data?.machine.env || ''}
            </div>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={startMetaEdit}
            aria-label={en ? 'Edit machine' : '编辑机器'}
            className="min-h-[36px] px-2.5 rounded-lg border text-[12px] flex items-center gap-1.5 cursor-pointer"
            style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
          >
            <Pencil className="w-3.5 h-3.5" />
            {en ? 'Edit' : '编辑'}
          </button>
          <button
            type="button"
            onClick={load}
            disabled={loading || Boolean(acting)}
            className="min-h-[36px] px-2.5 rounded-lg border text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {en ? 'Refresh' : '刷新'}
          </button>
        </div>
      </div>

      {metaDraft && (
        <div className={card} style={cardStyle}>
          <div className="text-[12.5px] font-medium mb-2" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Machine metadata' : '机器元数据'}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <input
              value={metaDraft.role}
              onChange={(e) => setMetaDraft({ ...metaDraft, role: e.target.value })}
              placeholder={en ? 'Role, e.g. server' : '角色，如 server'}
              className="min-h-[36px] px-3 rounded-lg border text-[12.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <input
              value={metaDraft.tags}
              onChange={(e) => setMetaDraft({ ...metaDraft, tags: e.target.value })}
              placeholder={en ? 'Tags, comma separated' : '标签，逗号分隔'}
              className="min-h-[36px] px-3 rounded-lg border text-[12.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <input
              value={metaDraft.env}
              onChange={(e) => setMetaDraft({ ...metaDraft, env: e.target.value })}
              placeholder={en ? 'Environment, e.g. production' : '环境，如 production'}
              className="min-h-[36px] px-3 rounded-lg border text-[12.5px] outline-none md:col-span-2"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <textarea
              value={metaDraft.policyText}
              onChange={(e) => setMetaDraft({ ...metaDraft, policyText: e.target.value })}
              rows={5}
              placeholder="{}"
              className="px-3 py-2 rounded-lg border font-mono-tabular text-[11.5px] outline-none md:col-span-2"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
          </div>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={saveMeta}
              disabled={Boolean(acting)}
              className={actionButton}
              style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
            >
              {en ? 'Save' : '保存'}
            </button>
            <button
              type="button"
              onClick={() => setMetaDraft(null)}
              className={actionButton}
              style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
            >
              {en ? 'Cancel' : '取消'}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className={card} style={{ ...cardStyle, color: 'var(--err)' }}>
          {error}
        </div>
      )}

      {(data?.conflicts || []).length > 0 && (
        <div className={card} style={{ ...cardStyle, borderColor: 'var(--warn)' }}>
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--warn)' }} />
            <div className="min-w-0">
              <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg)' }}>
                {en ? 'Identity conflict needs review' : '身份标识存在歧义'}
              </div>
              <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--fg-2)' }}>
                {en
                  ? 'This machine shares an identifier with another machine. Keep them separate to stop automatic resolution from using the ambiguous identifier.'
                  : '这台机器与另一台机器共享标识。选择“保持分开”后，该标识会退出自动解析。'}
              </div>
              {data!.conflicts.map((c) => (
                <div key={c.id} className="mt-2 flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="truncate font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
                    {c.identifierType} · {time(c.detectedMs)}
                  </span>
                  <button
                    type="button"
                    onClick={() => keepSeparate(c.id)}
                    disabled={Boolean(acting)}
                    className="shrink-0 min-h-[32px] px-2.5 rounded-md border text-[11.5px] cursor-pointer disabled:opacity-50"
                    style={{ borderColor: 'var(--warn)', color: 'var(--warn)' }}
                  >
                    {en ? 'Keep separate' : '保持分开'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className={card} style={cardStyle}>
        <div className="text-[12.5px] font-medium mb-2" style={{ color: 'var(--fg-2)' }}>
          {en ? 'Connections' : '连接入口'}
        </div>
        {(data?.connections || []).length ? (
          <div className="space-y-1.5">
            {data!.connections.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 text-[12.5px]">
                <span className="truncate" style={{ color: 'var(--fg)' }}>
                  {c.name} <span style={{ color: 'var(--fg-2)' }}>({c.id})</span>
                </span>
                <span style={{ color: c.status === 'online' ? 'var(--ok)' : 'var(--fg-2)' }}>
                  {c.transport} · {c.status}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
            {en ? 'No connection entry.' : '没有连接入口。'}
          </div>
        )}
      </div>

      <div className={card} style={cardStyle}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Latest observations' : '最新事实'}
          </div>
          <button
            type="button"
            onClick={collect}
            disabled={Boolean(acting) || loading}
            className={actionButton}
            style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}
          >
            {acting === 'collect' ? (en ? 'Collecting…' : '采集中…') : en ? 'Collect' : '采集'}
          </button>
        </div>
        <div className="space-y-2">
          {(data?.facts || []).map((f) => (
            <details key={f.section} className="text-[12.5px]">
              <summary className="cursor-pointer flex items-center justify-between gap-2">
                <span className="font-mono-tabular" style={{ color: 'var(--fg)' }}>{f.section}</span>
                <span style={{ color: f.latest_valid?.stale ? 'var(--warn)' : 'var(--fg-2)' }}>
                  {f.latest_valid
                    ? `${f.latest_valid.status}${f.latest_valid.stale ? (en ? ' · stale' : ' · 已过期') : ''}`
                    : f.latest_attempt?.status || '—'}
                </span>
              </summary>
              {f.latest_valid ? (
                <div className="mt-1.5">
                  <div className="text-[11px] font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
                    {time(f.latest_valid.observedMs)}
                  </div>
                  <pre
                    className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] m-0"
                    style={{ color: 'var(--fg-2)' }}
                  >
                    {JSON.stringify(f.latest_valid.data, null, 2)}
                  </pre>
                  <button
                    type="button"
                    onClick={() => loadHistory(f.section)}
                    disabled={Boolean(acting)}
                    className="mt-1 text-[11px] cursor-pointer"
                    style={{ color: 'var(--accent)' }}
                  >
                    {en ? 'Load history' : '查看历史'}
                  </button>
                  {factHistory[f.section] && (
                    <div className="mt-1 space-y-1">
                      {factHistory[f.section]!.map((h) => (
                        <div key={h.id} className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular" style={{ color: 'var(--fg-3)' }}>
                          <span>{time(h.observedMs)}</span>
                          <span>{h.status}{h.stale ? ' · stale' : ''}</span>
                        </div>
                      ))}
                      {!factHistory[f.section]!.length && <div className="text-[10.5px]" style={{ color: 'var(--fg-3)' }}>{en ? 'No history.' : '没有历史。'}</div>}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-1.5 text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
                  {f.latest_attempt
                    ? `${f.latest_attempt.status} · ${time(f.latest_attempt.observedMs)}`
                    : en ? 'No snapshot yet.' : '还没有快照。'}
                </div>
              )}
            </details>
          ))}
          {!data?.facts?.length && (
            <div className="text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
              {en ? 'No facts collected yet.' : '还没有采集事实。'}
            </div>
          )}
        </div>
      </div>

      <div className={card} style={cardStyle}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Knowledge' : '机器知识'}
          </div>
          <button
            type="button"
            onClick={() =>
              setEditor({
                mode: 'new',
                path: `notes/note-${Date.now().toString(36)}.md`,
                title: '',
                content: '',
                risk: 'normal',
              })
            }
            disabled={Boolean(acting)}
            className={actionButton}
            style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
          >
            <Plus className="w-3.5 h-3.5 inline -mt-0.5" /> {en ? 'New' : '新建'}
          </button>
        </div>
        <div className="relative mb-2">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--fg-3)' }} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={en ? 'Search title/path/status' : '搜索标题/路径/状态'}
            className="w-full min-h-[34px] pl-8 pr-3 rounded-lg border text-[12px] outline-none"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
        </div>
        <div className="space-y-2">
          {visibleKnowledge.map((k) => (
            <div key={k.path} className="text-[12.5px] border-b pb-2 last:border-0 last:pb-0" style={{ borderColor: 'var(--divider)' }}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate" style={{ color: 'var(--fg)' }}>{k.title}</div>
                  <div className="truncate font-mono-tabular text-[11px]" style={{ color: 'var(--fg-2)' }}>
                    {k.path}
                  </div>
                </div>
                <div className="shrink-0 text-[11px] text-right" style={{ color: 'var(--fg-2)' }}>
                  {k.status}{k.risk === 'dangerous' ? ' · dangerous' : ''}
                  {k.verifiedBy ? ` · ${k.verifiedBy}` : ''}
                  {k.needsReview ? (en ? ' · review' : ' · 待复核') : ''}
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button type="button" onClick={() => view(k.path)} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}>
                  {en ? 'Review' : '查看'}
                </button>
                <button type="button" onClick={() => edit(k)} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}>
                  {en ? 'Edit' : '编辑'}
                </button>
                {k.status === 'proposed' && (
                  <button type="button" onClick={() => approve(k)} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}>
                    {en ? 'Approve' : '通过'}
                  </button>
                )}
                {k.status !== 'archived' && (
                  <button type="button" onClick={() => archive(k)} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}>
                    <Archive className="w-3 h-3 inline -mt-0.5" /> {en ? 'Archive' : '归档'}
                  </button>
                )}
                <button type="button" onClick={() => remove(k)} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--err)', color: 'var(--err)' }}>
                  <Trash2 className="w-3 h-3 inline -mt-0.5" /> {en ? 'Delete' : '删除'}
                </button>
              </div>
            </div>
          ))}
          {!visibleKnowledge.length && (
            <div className="text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
              {en ? 'No matching knowledge.' : '没有匹配的知识。'}
            </div>
          )}
        </div>
        {filteredKnowledge.length > 20 && (
          <button
            type="button"
            onClick={() => setShowAllKnowledge((v) => !v)}
            className="mt-2 text-[11.5px] cursor-pointer"
            style={{ color: 'var(--accent)' }}
          >
            {showAllKnowledge
              ? en ? 'Show less' : '收起'
              : en ? `Show all ${filteredKnowledge.length}` : `显示全部 ${filteredKnowledge.length} 条`}
          </button>
        )}
        {editor && (
          <div className="mt-3 rounded-xl border p-2.5 space-y-2" style={{ borderColor: 'var(--divider)' }}>
            <div className="text-[12px] font-medium" style={{ color: 'var(--fg)' }}>
              {editor.mode === 'new' ? (en ? 'New knowledge' : '新建知识') : (en ? 'Edit knowledge' : '编辑知识')}
            </div>
            <input
              value={editor.path}
              onChange={(e) => setEditor({ ...editor, path: e.target.value })}
              placeholder="notes/example.md"
              className="w-full min-h-[34px] px-3 rounded-lg border font-mono-tabular text-[11.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <input
              value={editor.title}
              onChange={(e) => setEditor({ ...editor, title: e.target.value })}
              placeholder={en ? 'Title' : '标题'}
              className="w-full min-h-[34px] px-3 rounded-lg border text-[12px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <select
              value={editor.risk}
              onChange={(e) => setEditor({ ...editor, risk: e.target.value === 'dangerous' ? 'dangerous' : 'normal' })}
              className="min-h-[34px] px-2 rounded-lg border text-[12px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              <option value="normal">normal</option>
              <option value="dangerous">dangerous</option>
            </select>
            <textarea
              value={editor.content}
              onChange={(e) => setEditor({ ...editor, content: e.target.value })}
              rows={8}
              placeholder={en ? 'Markdown body' : 'Markdown 正文'}
              className="w-full px-3 py-2 rounded-lg border font-mono-tabular text-[11.5px] outline-none"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            />
            <div className="flex gap-2">
              <button type="button" onClick={saveEditor} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}>
                {en ? 'Save as proposed' : '保存为待审核'}
              </button>
              <button type="button" onClick={() => setEditor(null)} className={actionButton} style={{ borderColor: 'var(--divider)', color: 'var(--fg-2)' }}>
                {en ? 'Cancel' : '取消'}
              </button>
            </div>
          </div>
        )}
        {review && (
          <div className="mt-3 rounded-xl border p-2.5" style={{ borderColor: 'var(--divider)' }}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[12px] truncate" style={{ color: 'var(--fg)' }}>{review.title}</div>
                <div className="text-[11px] truncate font-mono-tabular" style={{ color: 'var(--fg-2)' }}>
                  {review.path} · {review.status}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReview(null)}
                className="w-7 h-7 rounded-md flex items-center justify-center cursor-pointer"
                style={{ color: 'var(--fg-2)' }}
                aria-label={en ? 'Close review' : '关闭预览'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[11.5px] m-0" style={{ color: 'var(--fg-2)' }}>
              {review.body}
            </pre>
          </div>
        )}
      </div>

      <div className={card} style={cardStyle}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Recent events' : '最近事件'}
          </div>
          {(data?.events || []).length > 10 && (
            <button type="button" onClick={() => setShowAllEvents((v) => !v)} className="text-[11.5px] cursor-pointer" style={{ color: 'var(--accent)' }}>
              {showAllEvents ? (en ? 'Show less' : '收起') : (en ? 'Show all' : '查看全部')}
            </button>
          )}
        </div>
        <div className="space-y-1.5">
          {visibleEvents.map((e) => (
            <div key={e.id} className="flex items-start justify-between gap-2 text-[12px]">
              <div className="min-w-0">
                <div className="truncate" style={{ color: 'var(--fg)' }}>{e.summary || e.kind}</div>
                <div className="text-[10.5px] font-mono-tabular" style={{ color: 'var(--fg-3)' }}>{e.kind} · {e.riskLevel}</div>
              </div>
              <span className="shrink-0" style={{ color: e.riskLevel === 'high' || e.riskLevel === 'critical' ? 'var(--err)' : 'var(--fg-2)' }}>
                {time(e.occurredMs)}
              </span>
            </div>
          ))}
          {!data?.events?.length && (
            <div className="text-[12.5px]" style={{ color: 'var(--fg-2)' }}>
              {en ? 'No events yet.' : '还没有事件。'}
            </div>
          )}
        </div>
      </div>

      <div className={card} style={cardStyle}>
        <div className="flex items-center justify-between gap-2 mb-2">
          <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Agent brief preview' : 'Agent 上下文预览'}
          </div>
          <button type="button" onClick={previewBrief} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}>
            {en ? 'Preview' : '预览'}
          </button>
        </div>
        {brief ? (
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-[11px] m-0" style={{ color: 'var(--fg-2)' }}>{brief}</pre>
        ) : (
          <div className="text-[11.5px]" style={{ color: 'var(--fg-3)' }}>
            {en
              ? 'See the machine context the Agent receives: identity, observed facts, approved knowledge, and labeling rules.'
              : '查看 Agent 实际收到的机器上下文：身份、Facts、approved 知识和标签规则。'}
          </div>
        )}
      </div>

      <div className={card} style={cardStyle}>
        <div className="flex items-center gap-2 mb-2">
          <Wrench className="w-4 h-4" style={{ color: 'var(--fg-2)' }} />
          <div className="text-[12.5px] font-medium" style={{ color: 'var(--fg-2)' }}>
            {en ? 'Maintenance' : '维护'}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={rebuild} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--divider)', color: 'var(--fg)' }}>
            {en ? 'Rebuild knowledge index' : '重建知识索引'}
          </button>
          {!isMobile && (
            <button type="button" onClick={clearEvents} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--err)', color: 'var(--err)' }}>
              {en ? 'Clear normal events' : '清理普通事件'}
            </button>
          )}
          <button type="button" onClick={purge} disabled={Boolean(acting)} className={actionButton} style={{ borderColor: 'var(--err)', color: 'var(--err)' }}>
            <Trash2 className="w-3 h-3 inline -mt-0.5" /> {en ? 'Delete machine + data' : '删除机器及数据'}
          </button>
        </div>
        <div className="text-[10.5px] mt-2" style={{ color: 'var(--fg-3)' }}>
          {en
            ? 'Clear keeps high/critical audit events. Facts remain re-collectable.'
            : '清理会保留高风险/严重审计事件；Facts 可重新采集。'}
        </div>
      </div>
    </div>
  );
}
