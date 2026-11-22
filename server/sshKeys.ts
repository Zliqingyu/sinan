import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface GeneratedKey {
  privateKey: string;
  publicKey: string;
  fp: string;
  type: 'Ed25519' | 'RSA';
}

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-key-'));
  try {
    return fn(dir);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

function fingerprint(publicKeyPath: string): string {
  const res = spawnSync('ssh-keygen', ['-lf', publicKeyPath], { timeout: 10000 });
  if (res.status !== 0) return '';
  const parts = String(res.stdout || '').trim().split(/\s+/);
  return parts[1] || '';
}

/** 生成新密钥。依赖系统自带 ssh-keygen（Linux/macOS/Windows OpenSSH 都有）。 */
export function generateSshKey(type: 'ed25519' | 'rsa' = 'ed25519', comment = 'sinan'): GeneratedKey {
  return withTempDir((dir) => {
    const keyPath = path.join(dir, 'id');
    const args = ['-q', '-t', type, '-N', '', '-C', comment, '-f', keyPath];
    const res = spawnSync('ssh-keygen', args, { timeout: 20000 });
    if (res.status !== 0) {
      throw new Error(
        res.error?.message?.includes('ENOENT')
          ? '这台电脑没有 ssh-keygen，装 OpenSSH 后再试'
          : String(res.stderr || 'ssh-keygen failed').slice(0, 300),
      );
    }
    const privateKey = fs.readFileSync(keyPath, 'utf8');
    const publicKey = fs.readFileSync(`${keyPath}.pub`, 'utf8').trim();
    return {
      privateKey,
      publicKey,
      fp: fingerprint(`${keyPath}.pub`),
      type: type === 'rsa' ? 'RSA' : 'Ed25519',
    };
  });
}

/** 从私钥推出公钥和指纹；带口令的私钥也可以。 */
export function inspectPrivateKey(privateKey: string, passphrase?: string): { publicKey: string; fp: string } | null {
  try {
    return withTempDir((dir) => {
      const keyPath = path.join(dir, 'id');
      fs.writeFileSync(keyPath, privateKey, { mode: 0o600 });
      const args = ['-y', '-f', keyPath];
      if (passphrase) args.push('-P', passphrase);
      const pub = spawnSync('ssh-keygen', args, { timeout: 10000 });
      if (pub.status !== 0) return null;
      const publicKey = String(pub.stdout || '').trim();
      fs.writeFileSync(`${keyPath}.pub`, publicKey + '\n');
      return { publicKey, fp: fingerprint(`${keyPath}.pub`) };
    });
  } catch {
    return null;
  }
}
