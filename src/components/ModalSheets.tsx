import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import type { Lang } from '../i18n/translations';

export const BottomSheet: React.FC<{
  open: boolean;
  title: string;
  lang?: Lang;
  onClose: () => void;
  children: React.ReactNode;
  rightSlot?: React.ReactNode;
}> = ({ open, title, lang = 'zh', onClose, children, rightSlot }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-end md:justify-center md:items-center md:p-6">
      <button
        type="button"
        aria-label={lang === 'en' ? 'Close sheet' : '关闭弹窗'}
        onClick={onClose}
        className="absolute inset-0 cursor-default border-0 p-0"
        style={{ background: 'var(--scrim)' }}
      />
      <div
        role="dialog"
        aria-label={title}
        className="relative flex flex-col w-full max-h-[82%] md:max-w-lg md:max-h-[82dvh] rounded-t-[20px] md:rounded-2xl border border-b-0 md:border-b overflow-hidden"
        style={{
          background: 'var(--raised)',
          borderColor: 'var(--divider)',
          boxShadow: 'var(--shadow-2)',
        }}
      >
        <div className="flex justify-center pt-2 pb-1 md:hidden">
          <span className="w-9 h-1 rounded-full" style={{ background: 'var(--divider)' }} />
        </div>
        <div
          className="flex items-center gap-2 min-h-[48px] px-4 pb-2 md:py-2.5 border-b"
          style={{ borderColor: 'var(--divider)' }}
        >
          <h2 className="flex-1 min-w-0 m-0 text-[15px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
            {title}
          </h2>
          {rightSlot}
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'en' ? 'Close' : '关闭'}
            className="w-11 h-11 -mr-2 inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer"
            style={{ color: 'var(--fg-2)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div
          className="sn-scroll px-4 pt-3 pb-4 md:pb-5"
          style={{ paddingBottom: 'calc(18px + var(--safe-bottom))' }}
        >
          {children}
        </div>
      </div>
    </div>
  );
};

export const LeftDrawer: React.FC<{
  open: boolean;
  title: string;
  lang?: Lang;
  onClose: () => void;
  children: React.ReactNode;
  rightSlot?: React.ReactNode;
}> = ({ open, title, lang = 'zh', onClose, children, rightSlot }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="absolute inset-0 z-50 flex">
      <button
        type="button"
        aria-label={lang === 'en' ? 'Close drawer' : '关闭侧边栏'}
        onClick={onClose}
        className="absolute inset-0 cursor-default border-0 p-0"
        style={{ background: 'var(--scrim)' }}
      />
      <aside
        role="dialog"
        aria-label={title}
        className="relative flex flex-col w-[82%] max-w-[320px] h-full border-r overflow-hidden"
        style={{
          background: 'var(--raised)',
          borderColor: 'var(--divider)',
          boxShadow: 'var(--shadow-2)',
        }}
      >
        <div
          className="flex items-center gap-2 min-h-[52px] px-3.5 border-b shrink-0"
          style={{ borderColor: 'var(--divider)' }}
        >
          <h2 className="flex-1 min-w-0 m-0 text-[15px] font-semibold truncate" style={{ color: 'var(--fg)' }}>
            {title}
          </h2>
          {rightSlot}
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'en' ? 'Close' : '关闭'}
            className="w-10 h-10 -mr-1.5 inline-flex items-center justify-center rounded-xl cursor-pointer"
            style={{ color: 'var(--fg-2)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div
          className="sn-scroll flex-1 px-3 pt-3"
          style={{ paddingBottom: 'calc(14px + var(--safe-bottom))' }}
        >
          {children}
        </div>
      </aside>
    </div>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  description?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  lang?: Lang;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  lang = 'zh',
  danger = false,
  onConfirm,
  onCancel,
  children,
}) => {
  const resolvedCancel = cancelLabel ?? (lang === 'en' ? 'Cancel' : '取消');
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="absolute inset-0 z-[60] grid place-items-center p-6">
      <button
        type="button"
        aria-label={lang === 'en' ? 'Close dialog' : '关闭对话框'}
        onClick={onCancel}
        className="absolute inset-0 cursor-default border-0 p-0"
        style={{ background: 'var(--scrim)' }}
      />
      <div
        role="dialog"
        aria-label={title}
        className="relative w-full max-w-[360px] md:max-w-[420px] rounded-[18px] border p-4"
        style={{
          background: 'var(--raised)',
          borderColor: 'var(--divider)',
          boxShadow: 'var(--shadow-2)',
        }}
      >
        <h3 className="m-0 text-base font-semibold" style={{ color: 'var(--fg)' }}>
          {title}
        </h3>
        {description && (
          <div className="mt-1.5 text-[13px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {description}
          </div>
        )}
        {children && <div className="mt-3">{children}</div>}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 min-h-[44px] px-3 rounded-xl border text-[14px] font-medium cursor-pointer"
            style={{ borderColor: 'var(--divider)', background: 'var(--raised)', color: 'var(--fg)' }}
          >
            {resolvedCancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 min-h-[44px] px-3 rounded-xl text-[14px] font-semibold cursor-pointer"
            style={{
              background: danger ? 'var(--err)' : 'var(--accent-solid)',
              color: danger ? 'var(--on-err)' : 'var(--on-accent)',
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
