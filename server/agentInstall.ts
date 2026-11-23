import os from 'node:os';
import { buildAgentMjsScript } from './agentHub.ts';
import { getDevicePublic, issuePairingCode, upsertDevice } from './db.ts';
import { ensureRemoteTunnel } from './remoteTunnel.ts';
import { sftpWriteFile, sshExecCommand } from './sshManager.ts';

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function run(deviceId: string, command: string, timeoutMs = 60000) {
  return sshExecCommand(deviceId, command, undefined, timeoutMs);
}

async function runLogin(deviceId: string, script: string, timeoutMs = 60000) {
  return run(deviceId, `bash -lc ${JSON.stringify(script)}`, timeoutMs);
}

function hubHostCandidates(origin?: string): string[] {
  const out: string[] = [];
  if (origin) {
    try {
      const host = new URL(origin).hostname;
      if (host && !/^(localhost|127\.|::1$)/i.test(host)) out.push(host);
    } catch {
      // ignore bad origin
    }
  }
  for (const infos of Object.values(os.networkInterfaces())) {
    for (const info of infos || []) {
      if (info.family === 'IPv4' && !info.internal && info.address && !info.address.startsWith('127.')) {
        out.push(info.address);
      }
    }
  }
  return [...new Set(out)];
}

const NODE_VERSION = '22.23.0';
// A 通过 SSH 接入时统一走 stdio，B 不需要知道 A 的地址或端口
const FORCE_STDIO = true;

function nodeArch(uname: string): 'x64' | 'arm64' | null {
  if (/aarch64|arm64/i.test(uname)) return 'arm64';
  if (/x86_64|amd64/i.test(uname)) return 'x64';
  return null;
}

/** B 上没有 Node 时，装一个便携版到 ~/.sinan-agent/node，不碰系统环境。 */
async function ensurePortableNodePosix(deviceId: string, home: string): Promise<string> {
  const dir = `${home}/.sinan-agent/node`;
  const installed = `${dir}/bin/node`;
  const exists = await runLogin(deviceId, `test -x ${shQuote(installed)} && ${shQuote(installed)} -v`, 15000).catch(() => null);
  if (exists && exists.exitCode === 0) return installed;

  const uname = (await run(deviceId, 'uname -s -m', 8000)).output.trim();
  const platform = /darwin/i.test(uname) ? 'darwin' : 'linux';
  const arch = nodeArch(uname);
  if (!arch) throw new Error('识别不了 B 的 CPU 架构，没法自动装 Node');
  const name = `node-v${NODE_VERSION}-${platform}-${arch}`;
  const url = `https://nodejs.org/dist/v${NODE_VERSION}/${name}.tar.gz`;
  const archive = `${dir}/node.tar.gz`;
  const script = `set -e; mkdir -p ${shQuote(dir)}; curl -fL --max-time 240 ${shQuote(url)} -o ${shQuote(archive)}; tar -xzf ${shQuote(archive)} -C ${shQuote(dir)} --strip-components=1; rm -f ${shQuote(archive)}; ${shQuote(installed)} -v`;
  const res = await runLogin(deviceId, script, 300000);
  if (res.exitCode !== 0) {
    throw new Error('B 上没 Node，自动下载便携版失败（可能连不上 nodejs.org 或缺 curl/tar）');
  }
  return installed;
}

async function ensurePortableNodeWindows(
  deviceId: string,
  home: string,
  ps: (script: string, timeoutMs?: number) => Promise<{ output: string; exitCode: number | null }>,
): Promise<string> {
  const dir = `${home}\\.sinan-agent\\node`;
  const installed = `${dir}\\node.exe`;
  const exists = await ps(`if (Test-Path ${JSON.stringify(installed)}) { & ${JSON.stringify(installed)} -v }`, 15000).catch(() => null);
  if (exists && exists.exitCode === 0) return installed;

  const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const script = `$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {'arm64'} else {'x64'}
$name = "node-v${NODE_VERSION}-win-$arch"
$url = "https://nodejs.org/dist/v${NODE_VERSION}/$name.zip"
$tmp = Join-Path $env:TEMP "sinan-node.zip"
New-Item -ItemType Directory -Force -Path ${q(dir)} | Out-Null
Invoke-WebRequest -Uri $url -OutFile $tmp
Expand-Archive -Path $tmp -DestinationPath ${q(dir)} -Force
Move-Item -Path (Join-Path ${q(dir)} "$name\\node.exe") -Destination ${q(installed)} -Force
Remove-Item $tmp -Force
& ${q(installed)} -v`;
  const res = await ps(script, 300000).catch(() => null);
  if (!res || res.exitCode !== 0) {
    throw new Error('B 上没 Node，自动下载便携版失败（可能连不上 nodejs.org）');
  }
  return installed;
}

export interface InstallResult {
  already?: boolean;
  remotePort: number;
  mode: 'systemd' | 'launchd' | 'scheduled' | 'background' | 'stdio';
  nodePath: string;
}

/**
 * A 侧点「接入」：只用 SSH + 现有密钥，在 B 上装好 agent 并连回 A。
 * 全程是确定的脚本，不调用任何模型。
 */
export async function installAgentOverSsh(deviceId: string, hubPort: number, origin?: string): Promise<InstallResult> {
  const device = getDevicePublic(deviceId);
  if (!device) throw new Error('设备不存在');
  if (device.agentConnected) return { already: true, remotePort: device.tunnelPort || 0, mode: 'systemd', nodePath: '' };
  if (!device.manual && !device.isReal) throw new Error('这台设备没有 SSH 连接信息');

  const agentSource = buildAgentMjsScript();
  const code = issuePairingCode('http://localhost', { ttlDays: 1, reusable: true, replace: false }).code;

  let uname = '';
  try {
    uname = (await run(deviceId, 'uname -s', 8000)).output.trim();
  } catch {
    uname = '';
  }
  const isWindows = !uname;

  // 记住远端 hostname，agent 连上来时才能和这条 SSH 设备合并，而不是多一条
  try {
    const remoteHost = isWindows
      ? (await run(deviceId, `powershell -NoProfile -NonInteractive -Command "$env:COMPUTERNAME"`, 8000)).output.trim()
      : (await runLogin(deviceId, 'hostname', 8000)).output.trim();
    if (remoteHost) upsertDevice({ ...device, remoteHostname: remoteHost }, { isReal: true });
  } catch {
    // 读不到也不影响安装
  }

  if (isWindows) {
    return installWindows(deviceId, hubPort, code, agentSource, origin);
  }
  return installPosix(deviceId, hubPort, code, agentSource, uname, origin);
}

async function installPosix(
  deviceId: string,
  hubPort: number,
  code: string,
  agentSource: string,
  uname: string,
  origin?: string,
): Promise<InstallResult> {
  const home = (await runLogin(deviceId, 'echo $HOME', 10000)).output.trim();
  if (!home) throw new Error('读不到远程用户目录');
  const systemNode = (await runLogin(deviceId, 'command -v node', 10000)).output.trim();
  const nodePath = systemNode || (await ensurePortableNodePosix(deviceId, home));

  // 先看 B 能不能直接访问 A；能直连就不在 B 上开任何端口
  let directHost = '';
  if (!FORCE_STDIO) {
    for (const host of hubHostCandidates(origin)) {
      const probe = `fetch("http://${host}:${hubPort}/api/health",{signal:AbortSignal.timeout(2500)}).then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`;
      try {
        const res = await runLogin(deviceId, `${shQuote(nodePath)} -e ${shQuote(probe)}`, 8000);
        if (res.exitCode === 0) {
          directHost = host;
          break;
        }
      } catch {
        // try next address
      }
    }
  }

  const dir = `${home}/.sinan-agent`;
  const agentPath = `${dir}/agent.mjs`;
  const q = shQuote;
  await runLogin(deviceId, `mkdir -p ${q(dir)}`, 10000);
  await sftpWriteFile(deviceId, agentPath, Buffer.from(agentSource, 'utf8'));

  if (!directHost) {
    // B 连不到 A：不装常驻服务、不开任何端口，A 以后通过 SSH 直接跑这个脚本
    await runLogin(
      deviceId,
      `export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"; systemctl --user disable --now sinan-agent-remote >/dev/null 2>&1 || true; rm -f ${q(`${home}/.config/systemd/user/sinan-agent-remote.service`)}; systemctl --user daemon-reload >/dev/null 2>&1 || true; launchctl unload ${q(`${home}/Library/LaunchAgents/app.sinan.agent-remote.plist`)} >/dev/null 2>&1 || true; rm -f ${q(`${home}/Library/LaunchAgents/app.sinan.agent-remote.plist`)}`,
      20000,
    );
    await markInstalled(deviceId, 0, true, nodePath);
    return { remotePort: 0, mode: 'stdio', nodePath };
  }

  const remotePort = 0;
  const wsUrl = `ws://${directHost}:${hubPort}/ws/agent`;
  const execLine = `${q(nodePath)} ${q(agentPath)} --hub ${q(wsUrl)} --code ${q(code)}`;

  if (uname === 'Darwin') {
    const plistPath = `${home}/Library/LaunchAgents/app.sinan.agent-remote.plist`;
    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>app.sinan.agent-remote</string>
<key>ProgramArguments</key><array>
<string>${esc(nodePath)}</string><string>${esc(agentPath)}</string><string>--hub</string><string>${esc(wsUrl)}</string><string>--code</string><string>${esc(code)}</string>
</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
</dict></plist>
`;
    await runLogin(deviceId, `mkdir -p ${q(`${home}/Library/LaunchAgents`)}`, 10000);
    await sftpWriteFile(deviceId, plistPath, Buffer.from(plist, 'utf8'));
    const load = await runLogin(deviceId, `launchctl unload ${q(plistPath)} 2>/dev/null; launchctl load -w ${q(plistPath)}`, 20000);
    if (load.exitCode === 0) {
      await markInstalled(deviceId, remotePort, false, nodePath);
      return { remotePort, mode: 'launchd', nodePath };
    }
  } else {
    const unitPath = `${home}/.config/systemd/user/sinan-agent-remote.service`;
    const unit = `[Unit]
Description=Sinan remote agent
After=network-online.target
[Service]
ExecStart=${nodePath} ${agentPath} --hub ${wsUrl} --code ${code}
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
`;
    await runLogin(deviceId, `mkdir -p ${q(`${home}/.config/systemd/user`)}`, 10000);
    await sftpWriteFile(deviceId, unitPath, Buffer.from(unit, 'utf8'));
    const enable = await runLogin(
      deviceId,
      `export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"; systemctl --user daemon-reload && systemctl --user enable --now sinan-agent-remote && (loginctl enable-linger "$USER" >/dev/null 2>&1 || true)`,
      30000,
    );
    if (enable.exitCode === 0) {
      await markInstalled(deviceId, remotePort, false, nodePath);
      return { remotePort, mode: 'systemd', nodePath };
    }
  }

  // 没有 systemd / launchd 就退到后台进程
  const launch = `mkdir -p ${q(dir)}; setsid nohup ${execLine} > ${q(`${dir}/agent-remote.log`)} 2>&1 < /dev/null &`;
  const bg = await runLogin(deviceId, launch, 15000);
  if (bg.exitCode !== 0) throw new Error(bg.output || '远程启动 agent 失败');
  await markInstalled(deviceId, remotePort, false, nodePath);
  return { remotePort, mode: 'background', nodePath };
}

async function installWindows(
  deviceId: string,
  hubPort: number,
  code: string,
  agentSource: string,
  origin?: string,
): Promise<InstallResult> {
  const ps = (script: string, timeoutMs = 30000) =>
    run(deviceId, `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`, timeoutMs);

  const home = (await ps('$env:USERPROFILE')).output.trim();
  if (!home) throw new Error('读不到远程用户目录');
  const systemNode = (await ps('(Get-Command node -ErrorAction SilentlyContinue).Source')).output.trim();
  const nodePath = systemNode || (await ensurePortableNodeWindows(deviceId, home, ps));

  const psQuote = (v: string) => `'${v.replace(/'/g, "''")}'`;
  let directHost = '';
  if (!FORCE_STDIO) {
    for (const host of hubHostCandidates(origin)) {
      const probe = `fetch("http://${host}:${hubPort}/api/health",{signal:AbortSignal.timeout(2500)}).then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))`;
      try {
        const res = await ps(`& ${psQuote(nodePath)} -e ${psQuote(probe)}`, 8000);
        if (res.exitCode === 0) {
          directHost = host;
          break;
        }
      } catch {
        // try next
      }
    }
  }
  const dir = `${home}\\.sinan-agent`;
  const dirSftp = dir.replace(/\\/g, '/');
  const agentPath = `${dir}\\agent.mjs`;

  await ps(`New-Item -ItemType Directory -Force -Path ${psQuote(dir)} | Out-Null`);
  await sftpWriteFile(deviceId, `${dirSftp}/agent.mjs`, Buffer.from(agentSource, 'utf8'));

  if (!directHost) {
    await ps(`schtasks /Delete /TN SinanAgentRemote /F 2>$null | Out-Null`, 15000);
    await markInstalled(deviceId, 0, true, nodePath);
    return { remotePort: 0, mode: 'stdio', nodePath };
  }

  const remotePort = 0;
  const wsUrl = `ws://${directHost}:${hubPort}/ws/agent`;

  const cmdPath = `${dir}\\agent-remote.cmd`;
  const cmd = `@echo off\r\n"${nodePath}" "${agentPath}" --hub "${wsUrl}" --code "${code}"\r\n`;
  await sftpWriteFile(deviceId, `${dirSftp}/agent-remote.cmd`, Buffer.from(cmd, 'utf8'));

  await ps(
    `schtasks /Create /TN SinanAgentRemote /TR ${psQuote(cmdPath)} /SC ONLOGON /F | Out-Null; schtasks /Run /TN SinanAgentRemote | Out-Null`,
    30000,
  );
  await markInstalled(deviceId, remotePort, false, nodePath);
  return { remotePort, mode: 'scheduled', nodePath };
}

async function markInstalled(deviceId: string, remotePort: number, stdio: boolean, nodePath: string): Promise<void> {
  const device = getDevicePublic(deviceId);
  if (!device) return;
  upsertDevice(
    { ...device, tunnelPort: remotePort || undefined, agentRemote: true, stdioAgent: stdio || undefined, nodePath },
    { isReal: true },
  );
}
