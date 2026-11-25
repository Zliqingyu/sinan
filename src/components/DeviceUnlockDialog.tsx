import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { Device } from '../types/sinan';
import { unlockDevice } from '../utils/deviceUnlock';

export interface DeviceUnlockDialogProps {
  device: Device;
  open: boolean;
  onClose: () => void;
  onUnlocked: () => void;
}

export const DeviceUnlockDialog: React.FC<DeviceUnlockDialogProps> = ({
  device,
  open,
  onClose,
  onUnlocked,
}) => {
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const activeRef = useRef(false);

  useEffect(() => {
    activeRef.current = open;
    if (!open) return;
    setPassword('');
    setRemember(false);
    setShowPassword(false);
    setBusy(false);
    setError('');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, device.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const cancel = () => {
    setPassword('');
    setShowPassword(false);
    setError('');
    onClose();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError('');
    try {
      await unlockDevice(device.id, password, remember);
      setPassword('');
      if (activeRef.current) onUnlocked();
    } catch (err) {
      if (!activeRef.current) return;
      setError(err instanceof Error ? err.message : '解锁失败，请重试');
    } finally {
      if (activeRef.current) setBusy(false);
    }
  };

  if (!open) return null;

  const title = '解锁设备';
  return (
    <div className="absolute inset-0 z-[70] grid place-items-center p-6">
      <button
        type="button"
        aria-label="关闭对话框"
        onClick={cancel}
        className="absolute inset-0 cursor-default border-0 p-0"
        style={{ background: 'var(--scrim)' }}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(event) => void submit(event)}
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
        <p className="mt-1.5 text-[12.5px] leading-relaxed" style={{ color: 'var(--fg-2)' }}>
          输入设备 {device.name} 的登录密码以解锁本次操作。密码不会显示在界面上。
        </p>
        <div className="relative mt-3">
          <input
            ref={inputRef}
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              if (error) setError('');
            }}
            disabled={busy}
            autoComplete="current-password"
            aria-label="设备登录密码"
            placeholder="请输入密码"
            className="w-full min-h-[44px] px-3 pr-11 rounded-xl border text-[13px] outline-none disabled:opacity-60"
            style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? '隐藏密码' : '显示密码'}
            aria-pressed={showPassword}
            className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 inline-flex items-center justify-center rounded-lg cursor-pointer disabled:opacity-50"
            style={{ color: 'var(--fg-2)' }}
          >
            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        <label
          className="mt-3 flex items-center gap-2 text-[12.5px] cursor-pointer"
          style={{ color: 'var(--fg-2)' }}
        >
          <input
            type="checkbox"
            checked={remember}
            disabled={busy}
            onChange={(event) => setRemember(event.target.checked)}
            className="w-4 h-4 accent-current cursor-pointer"
            style={{ accentColor: 'var(--accent)' }}
          />
          <span>记住密码</span>
        </label>
        {error && (
          <div role="alert" className="mt-2 text-[12px] leading-relaxed" style={{ color: 'var(--err)' }}>
            {error}
          </div>
        )}
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={cancel}
            className="flex-1 min-h-[44px] px-3 rounded-xl border text-[14px] font-medium cursor-pointer"
            style={{ borderColor: 'var(--divider)', background: 'var(--raised)', color: 'var(--fg)' }}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !password}
            className="flex-1 min-h-[44px] px-3 rounded-xl text-[14px] font-semibold cursor-pointer disabled:opacity-50"
            style={{ background: 'var(--accent-solid)', color: 'var(--on-accent)' }}
          >
            {busy ? '解锁中…' : '解锁'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default DeviceUnlockDialog;
