import React from 'react';
import { Compass, Monitor, Moon, Sun } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import type { AppPrefs, TabId } from '../types/sinan';

export interface AppShellNavItem {
  id: TabId;
  label: string;
  badge?: string | number;
  icon: React.FC<{ className?: string }>;
}

interface AppShellProps {
  children: React.ReactNode;
  prefs: AppPrefs;
  navItems: AppShellNavItem[];
  activeTab: TabId;
  showSidebar: boolean;
  onSelectTab: (tab: TabId) => void;
  onUpdatePrefs: (patch: Partial<AppPrefs>) => void;
}

export const AppShell: React.FC<AppShellProps> = ({
  children,
  prefs,
  navItems,
  activeTab,
  showSidebar,
  onSelectTab,
  onUpdatePrefs,
}) => {
  const en = prefs.lang === 'en';

  const cycleTheme = () => {
    const order: AppPrefs['theme'][] = ['dark', 'light', 'system'];
    const next = order[(order.indexOf(prefs.theme) + 1) % order.length];
    onUpdatePrefs({ theme: next });
  };

  const ThemeIcon = prefs.theme === 'dark' ? Moon : prefs.theme === 'light' ? Sun : Monitor;

  return (
    <div
      className="h-dvh w-full overflow-hidden flex flex-col md:flex-row"
      style={{ background: 'var(--bg)', color: 'var(--fg)' }}
    >
      {/* Tablet Navigation Rail (md) & Desktop Sidebar (lg) */}
      {showSidebar && (
        <aside
          aria-label={en ? 'Primary navigation' : '主导航栏'}
          className="hidden md:flex flex-col w-[78px] lg:w-[236px] shrink-0 border-r select-none"
          style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
        >
          {/* Brand Header */}
          <div
            className="min-h-[56px] px-3 lg:px-4 flex items-center justify-center lg:justify-start gap-2.5 border-b shrink-0"
            style={{ borderColor: 'var(--divider)' }}
          >
            <div
              className="w-9 h-9 rounded-xl grid place-items-center shrink-0 border"
              style={{
                background: 'var(--accent-weak)',
                borderColor: 'var(--divider)',
                color: 'var(--accent)',
              }}
            >
              <Compass className="w-[18px] h-[18px]" />
            </div>
            <span
              className="hidden lg:inline text-[15px] font-semibold tracking-tight whitespace-nowrap truncate"
              style={{ color: 'var(--fg)' }}
            >
              {en ? 'Sinan' : '司南 Sinan'}
            </span>
          </div>

          {/* Navigation Items */}
          <nav className="flex-1 p-2 lg:p-3 space-y-1 overflow-y-auto sn-scroll">
            {navItems.map(({ id, label, badge, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelectTab(id)}
                  className="w-full min-h-[54px] lg:min-h-[44px] px-2 lg:px-3 py-1.5 rounded-xl flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-2.5 cursor-pointer transition-colors"
                  style={{
                    background: active ? 'var(--accent-weak)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--fg-2)',
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  <Icon className="w-[20px] h-[20px] lg:w-[18px] lg:h-[18px] shrink-0" />
                  <span className="text-[11px] lg:text-[13.5px] leading-tight whitespace-nowrap truncate lg:flex-1 lg:text-left">
                    {label}
                  </span>
                  {badge !== undefined && badge !== '' && (
                    <span
                      className="hidden lg:inline-block font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md shrink-0"
                      style={{
                        background: active ? 'var(--raised)' : 'var(--input)',
                        color: active ? 'var(--accent)' : 'var(--fg-3)',
                      }}
                    >
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Compact Footer Controls: Theme & Language */}
          <div
            className="p-2 lg:p-3 border-t space-y-2 shrink-0"
            style={{ borderColor: 'var(--divider)' }}
          >
            {/* Tablet compact controls */}
            <div className="flex flex-col items-center gap-1.5 lg:hidden">
              <button
                type="button"
                onClick={cycleTheme}
                aria-label={en ? 'Switch theme' : '切换主题'}
                title={en ? 'Switch theme' : '切换主题'}
                className="w-11 h-11 rounded-xl border grid place-items-center cursor-pointer"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                <ThemeIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onUpdatePrefs({ lang: prefs.lang === 'zh' ? 'en' : 'zh' })}
                className="w-11 h-9 rounded-xl border font-mono-tabular text-[11px] font-semibold cursor-pointer"
                style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg-2)' }}
              >
                {prefs.lang === 'zh' ? '中文' : 'EN'}
              </button>
            </div>

            {/* Desktop expanded controls */}
            <div className="hidden lg:block space-y-2">
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl" style={{ background: 'var(--input)' }}>
                {(
                  [
                    { k: 'dark', label: en ? 'Dark' : '深色', icon: Moon },
                    { k: 'light', label: en ? 'Light' : '浅色', icon: Sun },
                    { k: 'system', label: en ? 'Auto' : '跟随', icon: Monitor },
                  ] as const
                ).map(({ k, label, icon: Icon }) => {
                  const active = prefs.theme === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => onUpdatePrefs({ theme: k })}
                      className="min-h-[30px] rounded-lg text-[11.5px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                      style={{
                        background: active ? 'var(--raised)' : 'transparent',
                        color: active ? 'var(--fg)' : 'var(--fg-2)',
                        boxShadow: active ? 'var(--shadow-1)' : 'none',
                      }}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl" style={{ background: 'var(--input)' }}>
                {(['zh', 'en'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => onUpdatePrefs({ lang: l })}
                    className="min-h-[30px] rounded-lg text-[11.5px] font-semibold cursor-pointer"
                    style={{
                      background: prefs.lang === l ? 'var(--raised)' : 'transparent',
                      color: prefs.lang === l ? 'var(--fg)' : 'var(--fg-2)',
                      boxShadow: prefs.lang === l ? 'var(--shadow-1)' : 'none',
                    }}
                  >
                    {l === 'zh' ? '中文' : 'English'}
                  </button>
                ))}
              </div>
            </div>

            <PWAInstallButton lang={prefs.lang} variant="compact" />
          </div>
        </aside>
      )}

      {/* Main Content Canvas */}
      <main
        className="flex-1 min-w-0 min-h-0 flex flex-col relative"
        style={{ paddingTop: 'var(--safe-top)' }}
      >
        {children}
      </main>
    </div>
  );
};
