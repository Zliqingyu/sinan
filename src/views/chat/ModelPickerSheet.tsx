import React from 'react';
import { Check, Search, X } from 'lucide-react';
import { BottomSheet } from '../../components/ModalSheets';
import type { ApiProviderConfig, StandaloneSession } from '../../types/sinan';
import type { Lang } from '../../i18n/translations';

export interface ModelPickerSheetProps {
  modelPickerOpen: boolean;
  setModelPickerOpen: (open: boolean) => void;
  activeSession: StandaloneSession;
  enabledProviders: ApiProviderConfig[];
  filteredPickerProviders: ApiProviderConfig[];
  modelSearch: string;
  setModelSearch: (v: string) => void;
  lang: Lang;
  en: boolean;
  localAgents: Array<{ id: string; name: string; path: string }>;
  onUpdateSession: (id: string, patch: Partial<StandaloneSession>) => void;
  onOpenProvidersManager: () => void;
}

/** 模型切换：搜索 + 按服务商分组 */
export const ModelPickerSheet: React.FC<ModelPickerSheetProps> = ({
  modelPickerOpen,
  setModelPickerOpen,
  activeSession,
  enabledProviders,
  filteredPickerProviders,
  modelSearch,
  setModelSearch,
  lang,
  en,
  localAgents,
  onUpdateSession,
  onOpenProvidersManager,
}) => (
  <>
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
  </>
);
