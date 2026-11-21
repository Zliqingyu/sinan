import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownLiteProps {
  text: string;
  lang?: 'zh' | 'en';
  onCopyCode?: (code: string) => void;
}

function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  // Split by **bold** and `inline code`
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold" style={{ color: 'var(--fg)' }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="font-mono-tabular px-1.5 py-0.5 rounded text-[0.82em] border"
          style={{
            background: 'var(--code-bg)',
            borderColor: 'var(--kbd-border)',
            color: 'var(--code-fg)',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
  });
}

export const MarkdownLite: React.FC<MarkdownLiteProps> = ({ text, lang: uiLang = 'zh', onCopyCode }) => {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  // Split fenced code blocks ```lang ... ```
  const segments = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[14px] leading-[1.6] break-words">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNl = inner.indexOf('\n');
          const lang = firstNl > -1 ? inner.slice(0, firstNl).trim() : '';
          const code = firstNl > -1 ? inner.slice(firstNl + 1) : inner;

          return (
            <div
              key={`code-${sIdx}`}
              className="rounded-xl border overflow-hidden my-1.5"
              style={{ background: 'var(--code-bg)', borderColor: 'var(--kbd-border)' }}
            >
              <div
                className="flex items-center justify-between px-3 py-1.5 border-b text-[11px] font-mono-tabular"
                style={{ borderColor: 'var(--kbd-border)', color: 'var(--fg-3)' }}
              >
                <span>{lang || 'code'}</span>
                <button
                  type="button"
                  onClick={() => {
                    onCopyCode?.(code);
                    setCopiedIdx(sIdx);
                    window.setTimeout(() => setCopiedIdx((cur) => (cur === sIdx ? null : cur)), 1500);
                  }}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:opacity-80 cursor-pointer"
                  style={{ color: copiedIdx === sIdx ? 'var(--ok)' : 'var(--fg-2)' }}
                >
                  {copiedIdx === sIdx ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>
                    {copiedIdx === sIdx
                      ? uiLang === 'en'
                        ? 'Copied'
                        : '已复制'
                      : uiLang === 'en'
                        ? 'Copy'
                        : '复制'}
                  </span>
                </button>
              </div>
              <pre
                className="m-0 p-3 overflow-x-auto text-[12px] leading-[1.55] font-mono-tabular"
                style={{ color: 'var(--code-fg)' }}
              >
                <code>{code}</code>
              </pre>
            </div>
          );
        }

        const lines = seg.split('\n');
        return (
          <div key={`txt-${sIdx}`} className="space-y-1">
            {lines.map((line, lIdx) => {
              if (!line.trim()) return <div key={`sp-${lIdx}`} className="h-1" />;
              if (line.startsWith('> ')) {
                return (
                  <div
                    key={`qt-${lIdx}`}
                    className="rounded-lg px-2.5 py-1.5 text-[12.5px] border"
                    style={{
                      background: 'var(--input)',
                      borderColor: 'var(--divider)',
                      color: 'var(--fg-2)',
                    }}
                  >
                    {renderInline(line.slice(2), `${sIdx}-${lIdx}`)}
                  </div>
                );
              }
              return <p key={`p-${lIdx}`} className="m-0">{renderInline(line, `${sIdx}-${lIdx}`)}</p>;
            })}
          </div>
        );
      })}
    </div>
  );
};
