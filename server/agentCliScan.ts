import type { Device, DetectedAgent } from '../src/types/sinan.ts';
import { getDevicePublic, upsertDevice } from './db.ts';
import { sshExecCommand } from './sshManager.ts';

interface CliSpec {
  id: string;
  name: string;
  bin: string;
  install?: string;
}

/** 和 src/data/cliAgents.ts 的 id 对齐；install 只放官方、非交互的命令。 */
export const CLI_SPECS: CliSpec[] = [
  { id: 'claude', name: 'Claude Code', bin: 'claude', install: 'npm install -g @anthropic-ai/claude-code' },
  { id: 'pi', name: 'pi', bin: 'pi' },
  { id: 'codex', name: 'Codex', bin: 'codex', install: 'npm install -g @openai/codex' },
  { id: 'gemini', name: 'Gemini CLI', bin: 'gemini', install: 'npm install -g @google/gemini-cli' },
  { id: 'opencode', name: 'OpenCode', bin: 'opencode', install: 'curl -fsSL https://opencode.ai/install | bash' },
  { id: 'grok', name: 'Grok Build', bin: 'grok' },
  { id: 'kimi', name: 'Kimi Code', bin: 'kimi' },
  { id: 'copilot', name: 'Copilot CLI', bin: 'copilot', install: 'npm install -g @github/copilot' },
  { id: 'dsh', name: 'DSH', bin: 'dsh' },
  { id: 'omp', name: 'Oh My Pi', bin: 'omp' },
  { id: 'agy', name: 'Antigravity CLI', bin: 'agy' },
  { id: 'mcode', name: 'MiniMax Code', bin: 'mcode' },
  { id: 'hermes', name: 'Hermes', bin: 'hermes' },
];

export function installCommandFor(id: string): string | null {
  return CLI_SPECS.find((s) => s.id === id)?.install || null;
}

const POSIX_SCRIPT = `for c in ${CLI_SPECS.map((s) => s.bin).join(' ')}; do p=$(command -v "$c" 2>/dev/null) || continue; v=$(if command -v timeout >/dev/null 2>&1; then timeout 2 "$c" --version 2>/dev/null | head -n 1; elif command -v perl >/dev/null 2>&1; then perl -e "alarm 2; exec @ARGV" "$c" --version 2>/dev/null | head -n 1; fi); printf "%s|%s|%s\n" "$c" "$p" "$v"; done`;
const POSIX_SCAN = `bash -lc '${POSIX_SCRIPT}'`;

const POWERSHELL_SCRIPT = [
  "$names = @(" + CLI_SPECS.map((s) => `'${s.bin}'`).join(',') + ")",
  'foreach ($n in $names) {',
  '  $c = Get-Command $n -ErrorAction SilentlyContinue',
  '  if (-not $c) { continue }',
  '  $v = (& $n --version 2>$null | Select-Object -First 1)',
  '  "{0}|{1}|{2}" -f $n, $c.Source, $v',
  '}',
].join("\n");
const POWERSHELL_SCAN = `powershell -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(
  POWERSHELL_SCRIPT,
  'utf16le',
).toString('base64')}`;

export function parseAgentScan(output: string): DetectedAgent[] {
  const byBin = new Map(CLI_SPECS.map((s) => [s.bin, s]));
  const out: DetectedAgent[] = [];
  for (const line of output.split(/\r?\n/)) {
    const [bin, path, ver] = line.split('|');
    const spec = byBin.get((bin || '').trim());
    if (!spec || !path?.trim()) continue;
    out.push({ name: spec.name, ver: ver?.trim() || 'installed', path: path.trim(), state: 'ok' });
  }
  return out;
}

/** 通过 SSH 读远端装了哪些 CLI；agent 在线时直接用它上报的结果。 */
export async function scanAgentsForDevice(deviceId: string): Promise<DetectedAgent[]> {
  const device = getDevicePublic(deviceId);
  if (!device) throw new Error('Device not found');
  if (device.agentConnected) return device.agents || [];
  if (!device.manual && !device.isReal) throw new Error('Device has no SSH credentials');

  let output = '';
  try {
    const res = await sshExecCommand(deviceId, POSIX_SCAN, undefined, 60000);
    output = res.output;
  } catch {
    const res = await sshExecCommand(deviceId, POWERSHELL_SCAN, undefined, 60000);
    output = res.output;
  }

  const agents = parseAgentScan(output);
  upsertDevice({ ...(device as Device), agents });
  return agents;
}
