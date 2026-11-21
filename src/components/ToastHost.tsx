import React from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import type { ToastItem } from '../types/sinan';

export const ToastHost: React.FC<{ toasts: ToastItem[]; hasTabbar: boolean }> = ({ toasts, hasTabbar }) => {
  if (!toasts.length) return null;
  return (
    <div
      className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-[70] flex flex-col items-center gap-2 w-[calc(100%-32px)] max-w-md ${
        hasTabbar ? 'bottom-[calc(var(--tabbar-h)+max(var(--safe-bottom),8px)+14px)] md:bottom-6' : 'bottom-6'
      }`}
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="max-w-full rounded-full px-3.5 py-2 text-[13px] font-medium flex items-center gap-2 border shadow-lg"
          style={{
            background: 'var(--input)',
            borderColor: 'var(--kbd-border)',
            color: 'var(--fg)',
            boxShadow: 'var(--shadow-2)',
          }}
        >
          {t.kind === 'err' ? (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--err)' }} />
          ) : (
            <Check className="w-3.5 h-3.5 shrink-0" style={{ color: t.kind === 'warn' ? 'var(--warn)' : 'var(--ok)' }} />
          )}
          <span className="truncate">{t.text}</span>
        </div>
      ))}
    </div>
  );
};
