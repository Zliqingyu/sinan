import React, { useState } from 'react';
import { ChevronRight, Download, WifiOff } from 'lucide-react';
import { BottomSheet } from './ModalSheets';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import type { Lang } from '../i18n/translations';

interface PWAInstallButtonProps {
  lang: Lang;
  variant?: 'row' | 'compact';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ lang, variant = 'row' }) => {
  const en = lang === 'en';
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;
  if (!isInstallable && !isIOS) return null;

  const handleClick = () => {
    if (isInstallable) {
      void install();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'compact' ? (
        <button
          type="button"
          onClick={handleClick}
          title={en ? 'Install App' : '安装应用'}
          aria-label={en ? 'Install App' : '安装应用'}
          className="w-full min-h-[34px] px-2.5 rounded-xl border text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors hover:bg-[var(--input)]"
          style={{
            background: 'var(--accent-weak)',
            borderColor: 'var(--divider)',
            color: 'var(--accent)',
          }}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline truncate">{en ? 'Install App' : '安装到桌面'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="w-full min-h-[50px] px-4 py-2.5 flex items-center gap-3 text-left cursor-pointer"
        >
          <Download className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
          <div className="flex-1 min-w-0 text-[14.5px]" style={{ color: 'var(--fg)' }}>
            {en ? 'Install App' : '安装应用'}
          </div>
          <span className="text-[12px]" style={{ color: 'var(--accent)' }}>
            {isInstallable ? (en ? 'Install' : '安装') : 'iOS'}
          </span>
          <ChevronRight className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
        </button>
      )}

      <BottomSheet
        open={showIOSGuide}
        title={en ? 'Install on iPhone / iPad' : '添加到主屏幕'}
        lang={lang}
        onClose={() => setShowIOSGuide(false)}
      >
        <div className="space-y-3 pb-2 text-[13.5px]" style={{ color: 'var(--fg-2)' }}>
          <div
            className="rounded-xl border p-3 space-y-2"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            <div>
              {en
                ? '1. Tap the Share button in Safari.'
                : '1. 点击 Safari 底部或顶部的“分享”按钮。'}
            </div>
            <div>
              {en
                ? '2. Scroll down and tap "Add to Home Screen".'
                : '2. 向下滑动并选择“添加到主屏幕”。'}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="w-full min-h-[42px] rounded-xl text-[13.5px] font-semibold cursor-pointer"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            {en ? 'Done' : '知道了'}
          </button>
        </div>
      </BottomSheet>
    </>
  );
};

export const OfflineIndicator: React.FC<{ lang: Lang }> = ({ lang }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  const en = lang === 'en';
  return (
    <div
      role="status"
      className="fixed top-3 right-3 z-50 px-3 py-1.5 rounded-xl border text-[12px] font-medium inline-flex items-center gap-1.5 shadow-sm"
      style={{
        background: 'var(--warn-weak)',
        borderColor: 'var(--warn)',
        color: 'var(--warn)',
      }}
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>{en ? 'Offline' : '离线模式'}</span>
    </div>
  );
};
