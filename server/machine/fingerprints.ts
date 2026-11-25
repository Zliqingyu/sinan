import { getDbHandle, getDevicePublic } from '../db.ts';
import { sshExecCommand } from '../sshManager.ts';
import {
  ensureSshHostKeyFingerprint as bindSshHostKeyFingerprint,
  ensureStrongIdentifier,
  recordIdentityReview,
  SSH_HOST_KEY_IDENTIFIER,
  type ResolveResult,
} from './identity.ts';

/** SSH host key 指纹绑定（与 sshManager 的连接前校验共用同一套规则）。 */
export function ensureSshHostKeyFingerprint(
  db: Parameters<typeof bindSshHostKeyFingerprint>[0],
  deviceId: string,
  fingerprint: string,
): ResolveResult {
  return bindSshHostKeyFingerprint(db, deviceId, fingerprint);
}

/** host key 变化：只登记 needs_review，不覆盖已知指纹，也不改绑机器。 */
export function reportSshHostKeyChange(
  db: Parameters<typeof recordIdentityReview>[0],
  deviceId: string,
  fingerprint: string,
): ResolveResult {
  return recordIdentityReview(db, deviceId, SSH_HOST_KEY_IDENTIFIER, fingerprint, 'host_key_mismatch');
}

/**
 * SSH-only 机器没有 agent_node_id 时，尽量读 Linux 系统指纹。
 * 只跑固定只读命令；读不到就返回 null，不猜。
 */
export async function collectSshFingerprint(deviceId: string): Promise<ResolveResult | null> {
  const device = getDevicePublic(deviceId);
  if (!device || device.agentConnected || !device.keyPath) return null;
  const command =
    "sh -c 'if [ -r /etc/machine-id ]; then cat /etc/machine-id; elif [ -r /var/lib/dbus/machine-id ]; then cat /var/lib/dbus/machine-id; fi'";
  let result: { exitCode: number | null; output: string };
  try {
    result = await sshExecCommand(deviceId, command, undefined, 5000);
  } catch {
    return null;
  }
  const value = String(result.output || '').trim().split(/\s+/)[0] || '';
  if (result.exitCode !== 0 || !/^[0-9a-fA-F-]{8,128}$/.test(value)) return null;
  return ensureStrongIdentifier(getDbHandle(), deviceId, {
    type: 'linux_machine_id',
    value,
    strength: 'strong',
    source: 'ssh',
  });
}
