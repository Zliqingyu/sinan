import { apiFetch } from './apiClient';

export interface UnlockStatus {
  unlocked: boolean;
  remembered: boolean;
}

function unlockUrl(deviceId: string, action: 'unlock-status' | 'unlock'): string {
  return `/api/devices/${encodeURIComponent(deviceId)}/${action}`;
}

/** 查询设备是否需要按需解锁，以及是否已记住密码。 */
export async function fetchUnlockStatus(deviceId: string): Promise<UnlockStatus> {
  const data = await apiFetch<Partial<UnlockStatus>>(unlockUrl(deviceId, 'unlock-status'));
  return {
    unlocked: data?.unlocked === true,
    remembered: data?.remembered === true,
  };
}

/** 提交密码解锁设备；apiFetch 会把服务端 { error } 中的消息作为 Error.message 抛出。 */
export async function unlockDevice(deviceId: string, password: string, remember: boolean): Promise<void> {
  await apiFetch(unlockUrl(deviceId, 'unlock'), {
    method: 'POST',
    body: JSON.stringify({ password, remember }),
  });
}
