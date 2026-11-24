import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface SshConfigHost {
  alias: string;
  host: string;
  user: string;
  port: number;
  identityFile: string | null;
  keyExists: boolean;
}

interface Block {
  aliases: string[];
  host?: string;
  user?: string;
  port?: string;
  identity?: string;
}

function expandIdentity(value: string, host: string, user: string): string | null {
  const home = os.homedir();
  let out = value.trim();
  if (out.startsWith('~/')) out = path.join(home, out.slice(2));
  out = out.replace(/%d/g, home).replace(/%h/g, host).replace(/%r/g, user).replace(/%%/g, '%');
  if (out.includes('%')) return null;
  return path.isAbsolute(out) ? out : path.join(home, '.ssh', out);
}

/**
 * 只读解析本机 ~/.ssh/config，给出可以直接用的主机列表。
 * 不碰私钥内容，只记录 IdentityFile 路径，连接时再由 ssh2 读取。
 */
function configCandidates(): string[] {
  const homes = [
    os.homedir(),
    process.env.USERPROFILE,
    process.env.HOME,
    process.env.HOMEDRIVE && process.env.HOMEPATH ? `${process.env.HOMEDRIVE}${process.env.HOMEPATH}` : '',
  ].filter((h): h is string => Boolean(h && h.trim()));
  return [...new Set(homes.map((home) => path.join(home, '.ssh', 'config')))];
}

export function discoverSshConfig(): { path: string; host: string; hosts: SshConfigHost[]; error?: string } {
  const candidates = configCandidates();
  const configPath = candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
  const hostName = os.hostname();
  let text = '';
  try {
    text = fs.readFileSync(configPath, 'utf8');
  } catch {
    return { path: configPath, host: hostName, hosts: [], error: 'not-found' };
  }

  const defaultUser = os.userInfo().username;
  const blocks: Block[] = [];
  let cur: Block | null = null;

  const flush = () => {
    if (cur && cur.aliases.length) blocks.push(cur);
    cur = null;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const m = line.match(/^(\S+)\s+(.+)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'host') {
      flush();
      // 通配/取反的 pattern 不是具体主机，跳过
      const aliases = value.split(/\s+/).filter((a) => a && !/[*?!]/.test(a));
      cur = { aliases };
      continue;
    }
    if (!cur) continue;
    if (key === 'hostname') cur.host = value;
    else if (key === 'user') cur.user = value;
    else if (key === 'port') cur.port = value;
    else if (key === 'identityfile') cur.identity = value;
  }
  flush();

  const skipHosts = new Set(['github.com', 'ssh.github.com', 'gitlab.com', 'bitbucket.org', 'gitee.com']);
  const seen = new Set<string>();
  const hosts: SshConfigHost[] = [];
  for (const b of blocks) {
    for (const alias of b.aliases) {
      const dedupe = alias.toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      const host = b.host || alias;
      if (skipHosts.has(host.toLowerCase())) continue;
      const user = b.user || defaultUser;
      const port = Math.max(1, Math.min(65535, Number(b.port) || 22));
      const identityFile = b.identity ? expandIdentity(b.identity, host, user) : null;
      hosts.push({
        alias,
        host,
        user,
        port,
        identityFile,
        keyExists: Boolean(identityFile && fs.existsSync(identityFile)),
      });
    }
  }

  return { path: configPath, host: hostName, hosts };
}
