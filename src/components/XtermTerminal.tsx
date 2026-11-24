import React, { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { Code2, RefreshCw, Terminal as TerminalIcon } from 'lucide-react';
import type { Lang } from '../i18n/translations';
import type { Device, SnippetItem } from '../types/sinan';
import { openSshSocket } from '../utils/apiClient';
import { AppHeader } from './UiPrimitives';

interface XtermTerminalProps {
  lang: Lang;
  device: Device;
  snippets: SnippetItem[];
  onBack: () => void;
  onExit: () => void;
}

export const XtermTerminal: React.FC<XtermTerminalProps> = ({
  lang,
  device,
  snippets,
  onBack,
  onExit,
}) => {
  const en = lang === 'en';
  const hostRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [connState, setConnState] = useState<'connecting' | 'ready' | 'error' | 'demo'>('connecting');
  const [errorMsg, setErrorMsg] = useState('');
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      theme: {
        background: '#0d1016',
        foreground: '#e5e9f0',
        cursor: '#4f8df7',
        selectionBackground: 'rgba(79, 141, 247, 0.35)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();

    termRef.current = term;
    fitRef.current = fit;

    const sendInput = (data: string) => {
      if (connState === 'demo') return;
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'ssh:input', data }));
      }
    };

    const dispData = term.onData(sendInput);

    let demoLine = '';
    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: 'ssh:resize', cols: term.cols, rows: term.rows }),
          );
        }
      } catch {
        // ignore resize errors
      }
    });
    ro.observe(el);

    setConnState('connecting');
    setErrorMsg('');
    term.writeln(
      `\x1b[90m[Terminal] Connecting ${device.user ? `${device.user}@` : ''}${device.ip}:${device.port || '22'}...\x1b[0m`,
    );

    const ws = openSshSocket(device.id, term.cols || 80, term.rows || 24);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          data?: string;
          banner?: string;
          message?: string;
        };
        if (msg.type === 'ssh:ready') {
          setConnState('ready');
          term.writeln(`\x1b[32m[${String(msg.banner || '').includes('agent') ? 'Agent' : 'SSH'}] Connected (${msg.banner})\x1b[0m`);
          term.focus();
        } else if (msg.type === 'ssh:data' && typeof msg.data === 'string') {
          term.write(msg.data);
        } else if (msg.type === 'ssh:error') {
          const raw = msg.message || 'Connection failed';
          const hint = /ECONNREFUSED/i.test(raw)
            ? en
              ? ' (no SSH on target; connect its Sinan agent to this hub instead)'
              : '（目标机没有 SSH；让它的司南 Agent 接入当前 hub 即可走终端）'
            : '';
          setConnState('error');
          setErrorMsg(`${raw}${hint}`);
          term.writeln(`\x1b[31m[Terminal Error] ${raw}\x1b[0m\r\n\x1b[33m${hint.trim()}\x1b[0m`);
        } else if (msg.type === 'ssh:exit') {
          term.writeln('\r\n\x1b[90m[Terminal] Session closed.\x1b[0m');
          onExit();
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      setConnState('error');
      setErrorMsg(en ? 'WebSocket error' : 'WebSocket 连接失败');
    };

    // Keep demoLine referenced cleanly if needed
    void demoLine;

    return () => {
      ro.disconnect();
      dispData.dispose();
      try {
        ws.close();
      } catch {
        // ignore
      }
      term.dispose();
      termRef.current = null;
      wsRef.current = null;
    };
  }, [device.id, device.ip, device.port, device.user, retrySeq, en, onExit]);

  const sendRaw = (seq: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'ssh:input', data: seq }));
      termRef.current?.focus();
    } else if (connState === 'demo' && termRef.current) {
      termRef.current.write(seq === '\r' ? '\r\n$ ' : seq);
    }
  };

  const enterDemoShell = () => {
    setConnState('demo');
    setErrorMsg('');
    const term = termRef.current;
    if (!term) return;
    term.writeln('');
    term.writeln(`\x1b[33m[Local Demo Preview] ${device.user ? `${device.user}@` : ''}${device.name}\x1b[0m`);
    term.write(`${device.user ? `${device.user}@` : ''}${device.name}:~$ `);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col" style={{ background: 'var(--term-bg)' }}>
      <AppHeader
        title={`${device.user ? `${device.user}@` : ''}${device.name}`}
        sub={
          connState === 'ready'
            ? `${device.ip}:${device.port || '22'}`
            : connState === 'connecting'
              ? en
                ? `Connecting ${device.ip}...`
                : `正在连接 ${device.ip}...`
              : connState === 'demo'
                ? en
                  ? 'Preview Mode'
                  : '本地演示模式'
                : `${device.ip}:${device.port || '22'}`
        }
        mono
        lang={lang}
        onBack={() => {
          wsRef.current?.close();
          onBack();
        }}
        right={
          <div className="flex items-center gap-1 pr-1">
            <button
              type="button"
              onClick={() => setSnippetsOpen((v) => !v)}
              aria-label={en ? 'Snippets' : '快捷片段'}
              className="w-9 h-9 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: snippetsOpen ? 'var(--fg)' : 'var(--fg-2)' }}
            >
              <Code2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setRetrySeq((n) => n + 1)}
              aria-label={en ? 'Reconnect' : '重连'}
              className="w-9 h-9 inline-flex items-center justify-center rounded-xl cursor-pointer"
              style={{ color: 'var(--fg-2)' }}
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        }
      />

      {connState === 'error' && (
        <div
          className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 text-[12px]"
          style={{ background: 'var(--err-weak)', borderColor: 'var(--divider)', color: 'var(--err)' }}
        >
          <span className="truncate flex-1">{errorMsg || (en ? 'Unreachable' : '无法连接主机')}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRetrySeq((n) => n + 1)}
              className="px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer"
              style={{ borderColor: 'var(--err)', color: 'var(--fg)' }}
            >
              {en ? 'Retry' : '重试'}
            </button>
            <button
              type="button"
              onClick={enterDemoShell}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
              style={{ background: 'var(--raised)', color: 'var(--fg-2)' }}
            >
              {en ? 'Demo' : '演示'}
            </button>
          </div>
        </div>
      )}

      {snippetsOpen && snippets.length > 0 && (
        <div
          className="px-3 py-2 border-b flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          style={{ background: 'var(--raised)', borderColor: 'var(--divider)' }}
        >
          {snippets.map((sn, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                sendRaw(`${sn.cmd}\r`);
                setSnippetsOpen(false);
              }}
              className="px-2.5 py-1 rounded-lg border text-[11.5px] shrink-0 cursor-pointer"
              style={{ background: 'var(--input)', borderColor: 'var(--divider)', color: 'var(--fg)' }}
            >
              <TerminalIcon className="w-3 h-3 inline mr-1" style={{ color: 'var(--accent)' }} />
              {sn.name}
            </button>
          ))}
        </div>
      )}

      <div ref={hostRef} className="flex-1 min-h-0 p-2 overflow-hidden" style={{ background: '#0d1016' }} />

      {/* Mobile SSH Quick Key Toolbar */}
      <div
        className="flex items-center gap-1.5 px-2.5 py-2 border-t overflow-x-auto no-scrollbar shrink-0"
        style={{
          background: 'var(--raised)',
          borderColor: 'var(--divider)',
          paddingBottom: 'calc(8px + var(--safe-bottom))',
        }}
      >
        {[
          { label: 'Tab', seq: '\t' },
          { label: 'Ctrl+C', seq: '\x03' },
          { label: 'Ctrl+D', seq: '\x04' },
          { label: 'Ctrl+L', seq: '\x0c' },
          { label: 'Ctrl+Z', seq: '\x1a' },
          { label: 'Ctrl+A', seq: '\x01' },
          { label: 'Ctrl+E', seq: '\x05' },
          { label: 'Esc', seq: '\x1b' },
          { label: '↑', seq: '\x1b[A' },
          { label: '↓', seq: '\x1b[B' },
          { label: '←', seq: '\x1b[D' },
          { label: '→', seq: '\x1b[C' },
          { label: 'Home', seq: '\x1b[H' },
          { label: 'End', seq: '\x1b[F' },
          { label: 'PgUp', seq: '\x1b[5~' },
          { label: 'PgDn', seq: '\x1b[6~' },
          { label: '|', seq: '|' },
          { label: '~', seq: '~' },
          { label: '/', seq: '/' },
          { label: 'Enter', seq: '\r' },
        ].map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={() => sendRaw(k.seq)}
            className="min-h-[32px] px-2.5 rounded-lg border font-mono-tabular text-[11.5px] font-medium shrink-0 cursor-pointer"
            style={{ background: 'var(--input)', borderColor: 'var(--kbd-border)', color: 'var(--fg)' }}
          >
            {k.label}
          </button>
        ))}
      </div>
    </div>
  );
};
