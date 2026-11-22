import { buildAgentMjsScript } from './agentHub.ts';
import { getDevicePublic, issuePairingCode, upsertDevice } from './db.ts';
import { ensureRemoteTunnel } from './remoteTunnel.ts';
import { sftpWriteFile, sshExecCommand } from './sshManager.ts';

const FREE_PORT_JS =
  'const net=require("net");const s=net.createServer();s.once("error",()=>process.exit(1));s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})';

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function run(deviceId: string, command: string, timeoutMs = 60000) {
  return sshExecCommand(deviceId, command, undefined, timeoutMs);
}

async function runLogin(deviceId: string, script: string, timeoutMs = 60000) {
  return run(deviceId, `bash -lc ${JSON.stringify(script)}`, timeoutMs);
}

export interface InstallResult {
  already?: boolean;
  remotePort: number;
  mode: 'systemd' | 'launchd' | 'scheduled' | 'background';
  nodePath: string;
}

/**
 * A 侧点「接入」：只用 SSH + 现有密钥，在 B 上装好 agent 并连回 A。
 * 全程是确定的脚本，不调用任何模型。
 */
export async function installAgentOverSsh(deviceId: string, hubPort: number): Promise<InstallResult> {
  const device = getDevicePublic(deviceId);
  if (!device) throw new Error('设备不存在');
  if (device.agentConnected) return { already: true, remotePort: device.tunnelPort || 0, mode: 'systemd', nodePath: '' };
  if (!device.manual && !device.isReal) throw new Error('这台设备没有 SSH 连接信息');

  const agentSource = buildAgentMjsScript();
  const code = issuePairingCode('http://localhost', { ttlDays: 1, replace: false }).code;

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
    return installWindows(deviceId, hubPort, code, agentSource);
  }
  return installPosix(deviceId, hubPort, code, agentSource, uname);
}

async function installPosix(
  deviceId: string,
  hubPort: number,
  code: string,
  agentSource: string,
  uname: string,
): Promise<InstallResult> {
  const nodePath = (await runLogin(deviceId, 'command -v node', 10000)).output.trim();
  if (!nodePath) {
    throw new Error('这台电脑没装 Node.js（需要 18+），先装 Node 再接入');
  }
  const home = (await runLogin(deviceId, 'echo $HOME', 10000)).output.trim();
  if (!home) throw new Error('读不到远程用户目录');

  const portOut = (await runLogin(deviceId, `${shQuote(nodePath)} -e ${shQuote(FREE_PORT_JS)}`, 15000)).output.trim();
  const remotePort = Number(portOut.split('\n').pop());
  if (!remotePort || remotePort < 1 || remotePort > 65535) throw new Error('没能在远程找到空闲端口');

  await ensureRemoteTunnel(deviceId, remotePort, hubPort);

  const dir = `${home}/.sinan-agent`;
  const agentPath = `${dir}/agent.mjs`;
  const wsUrl = `ws://127.0.0.1:${remotePort}/ws/agent`;
  const q = shQuote;
  const execLine = `${q(nodePath)} ${q(agentPath)} --hub ${q(wsUrl)} --code ${q(code)}`;

  await runLogin(deviceId, `mkdir -p ${q(dir)}`, 10000);
  await sftpWriteFile(deviceId, agentPath, Buffer.from(agentSource, 'utf8'));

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
      await markInstalled(deviceId, remotePort);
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
      await markInstalled(deviceId, remotePort);
      return { remotePort, mode: 'systemd', nodePath };
    }
  }

  // 没有 systemd / launchd 就退到后台进程
  const launch = `mkdir -p ${q(dir)}; setsid nohup ${execLine} > ${q(`${dir}/agent-remote.log`)} 2>&1 < /dev/null &`;
  const bg = await runLogin(deviceId, launch, 15000);
  if (bg.exitCode !== 0) throw new Error(bg.output || '远程启动 agent 失败');
  await markInstalled(deviceId, remotePort);
  return { remotePort, mode: 'background', nodePath };
}

async function installWindows(
  deviceId: string,
  hubPort: number,
  code: string,
  agentSource: string,
): Promise<InstallResult> {
  const ps = (script: string, timeoutMs = 30000) =>
    run(deviceId, `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`, timeoutMs);

  const nodePath = (await ps('(Get-Command node -ErrorAction SilentlyContinue).Source')).output.trim();
  if (!nodePath) throw new Error('这台电脑没装 Node.js（需要 18+），先装 Node 再接入');
  const home = (await ps('$env:USERPROFILE')).output.trim();
  if (!home) throw new Error('读不到远程用户目录');

  const psQuote = (v: string) => `'${v.replace(/'/g, "''")}'`;
  const portOut = (await ps(`& ${psQuote(nodePath)} -e ${psQuote(FREE_PORT_JS)}`)).output.trim();
  const remotePort = Number(portOut.split('\n').pop());
  if (!remotePort) throw new Error('没能在远程找到空闲端口');

  await ensureRemoteTunnel(deviceId, remotePort, hubPort);

  const dir = `${home}\\.sinan-agent`;
  const dirSftp = dir.replace(/\\/g, '/');
  const agentPath = `${dir}\\agent.mjs`;
  const wsUrl = `ws://127.0.0.1:${remotePort}/ws/agent`;

  await ps(`New-Item -ItemType Directory -Force -Path ${psQuote(dir)} | Out-Null`);
  await sftpWriteFile(deviceId, `${dirSftp}/agent.mjs`, Buffer.from(agentSource, 'utf8'));

  const cmdPath = `${dir}\\agent-remote.cmd`;
  const cmd = `@echo off\r\n"${nodePath}" "${agentPath}" --hub "${wsUrl}" --code "${code}"\r\n`;
  await sftpWriteFile(deviceId, `${dirSftp}/agent-remote.cmd`, Buffer.from(cmd, 'utf8'));

  await ps(
    `schtasks /Create /TN SinanAgentRemote /TR ${psQuote(cmdPath)} /SC ONLOGON /F | Out-Null; schtasks /Run /TN SinanAgentRemote | Out-Null`,
    30000,
  );
  await markInstalled(deviceId, remotePort);
  return { remotePort, mode: 'scheduled', nodePath };
}

async function markInstalled(deviceId: string, remotePort: number): Promise<void> {
  const device = getDevicePublic(deviceId);
  if (!device) return;
  upsertDevice({ ...device, tunnelPort: remotePort, agentRemote: true }, { isReal: true });
}
