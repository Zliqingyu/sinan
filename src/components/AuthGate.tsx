import React, { useState } from 'react';
import { ArrowRight, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import type { Lang } from '../i18n/translations';
import { apiFetch } from '../utils/apiClient';

interface AuthGateProps {
  lang: Lang;
  configured: boolean;
  envManaged: boolean;
  onToggleLang: (lang: Lang) => void;
  onAuthenticated: (token: string) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({
  lang,
  configured,
  envManaged,
  onToggleLang,
  onAuthenticated,
}) => {
  const en = lang === 'en';
  const [passcode, setPasscode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const clean = passcode.trim();
    if (clean.length < 4) {
      setError(en ? 'At least 4 characters' : '密码至少 4 位');
      return;
    }
    if (!configured && clean !== confirm.trim()) {
      setError(en ? 'Passcodes do not match' : '两次输入的密码不一致');
      return;
    }

    setBusy(true);
    try {
      const endpoint = configured ? '/api/auth/login' : '/api/auth/claim';
      const data = await apiFetch<{ token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ passcode: clean }),
      });
      onAuthenticated(data.token);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message === 'Invalid passcode'
            ? en
              ? 'Incorrect passcode'
              : '密码错误'
            : err.message
          : en
            ? 'Authentication failed'
            : '验证失败',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="flex-1 min-h-0 flex flex-col justify-between p-6 md:p-10"
      style={{ background: 'var(--bg)', color: 'var(--fg)' }}
    >
      <div className="w-full max-w-[400px] mx-auto flex items-center justify-between">
        <span className="font-mono-tabular text-[12px] font-semibold" style={{ color: 'var(--fg-3)' }}>
          SINAN CONSOLE
        </span>
        <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg" style={{ background: 'var(--input)' }}>
          {(['zh', 'en'] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => onToggleLang(l)}
              className="px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer"
              style={{
                background: lang === l ? 'var(--raised)' : 'transparent',
                color: lang === l ? 'var(--fg)' : 'var(--fg-2)',
              }}
            >
              {l === 'zh' ? '中文' : 'EN'}
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="w-full max-w-[400px] mx-auto space-y-4 my-auto">
        <div
          className="w-12 h-12 rounded-2xl border grid place-items-center"
          style={{ background: 'var(--raised)', borderColor: 'var(--divider)', color: 'var(--accent)' }}
        >
          {configured ? <Lock className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
        </div>

        <div className="space-y-1">
          <h1 className="text-[20px] font-semibold tracking-tight" style={{ color: 'var(--fg)' }}>
            {configured
              ? en
                ? 'Unlock Console'
                : '解锁控制台'
              : en
                ? 'Set Console Passcode'
                : '设置控制台密码'}
          </h1>
          <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
            {configured
              ? envManaged
                ? en
                  ? 'Enter admin passcode configured via environment.'
                  : '请输入环境变量配置的控制台密码。'
                : en
                  ? 'Enter your passcode to access devices, SSH, and API keys.'
                  : '输入密码以访问设备控制、SSH 终端与密钥库。'
              : en
                ? 'First-run setup: create an admin passcode (min 4 chars) to protect SSH, API keys, and paired nodes.'
                : '首次启动：请设置管理员密码（至少 4 位），用于保护 SSH 凭据、API Key 与已配对设备。'}
          </p>
        </div>

        <div className="space-y-2.5">
          <div
            className="min-h-[46px] px-3 rounded-xl border flex items-center gap-2.5"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
          >
            <KeyRound className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
            <input
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={configured ? (en ? 'Passcode' : '输入密码') : en ? 'New passcode (4+ chars)' : '设置密码（至少 4 位）'}
              className="flex-1 bg-transparent border-0 outline-none text-[14px]"
              style={{ color: 'var(--fg)' }}
            />
          </div>

          {!configured && (
            <div
              className="min-h-[46px] px-3 rounded-xl border flex items-center gap-2.5"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)' }}
            >
              <KeyRound className="w-4 h-4 shrink-0" style={{ color: 'var(--fg-3)' }} />
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={en ? 'Confirm passcode' : '确认密码'}
                className="flex-1 bg-transparent border-0 outline-none text-[14px]"
                style={{ color: 'var(--fg)' }}
              />
            </div>
          )}

          {error && (
            <div className="text-[12px] px-1" style={{ color: 'var(--err)' }}>
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[46px] rounded-xl text-[14px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            <span>
              {busy
                ? en
                  ? 'Verifying…'
                  : '验证中…'
                : configured
                  ? en
                    ? 'Unlock'
                    : '解锁进入'
                  : en
                    ? 'Save & Continue'
                    : '保存并进入'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </form>

      <div className="text-[11px] font-mono-tabular text-center" style={{ color: 'var(--fg-3)' }}>
        SQLite · SSH2 PTY · WSS Hub
      </div>
    </div>
  );
};
