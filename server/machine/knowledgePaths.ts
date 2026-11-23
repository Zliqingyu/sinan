import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from '../db.ts';

const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MACHINE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export class KnowledgePathError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** 只接受安全相对路径：.md、无反斜杠、无空段/./..、无控制字符。 */
export function normalizeKnowledgePath(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw new KnowledgePathError('invalid_path', 'knowledge path is empty');
  if (text.length > 300) throw new KnowledgePathError('invalid_path', 'knowledge path is too long');
  if (text.includes('\\')) throw new KnowledgePathError('invalid_path', 'backslashes are not allowed');
  if (text.startsWith('/') || /^[A-Za-z]:/.test(text)) {
    throw new KnowledgePathError('invalid_path', 'absolute paths are not allowed');
  }
  if (CONTROL_RE.test(text)) {
    throw new KnowledgePathError('invalid_path', 'control characters are not allowed');
  }
  const segments = text.split('/');
  if (segments.length > 12 || segments.some((s) => !s || s === '.' || s === '..')) {
    throw new KnowledgePathError('invalid_path', 'path contains an unsafe segment');
  }
  if (segments.some((s) => s.length > 120)) {
    throw new KnowledgePathError('invalid_path', 'path segment is too long');
  }
  if (!text.toLowerCase().endsWith('.md')) {
    throw new KnowledgePathError('invalid_path', 'only .md files are allowed');
  }
  const normalized = path.posix.normalize(text);
  if (normalized !== text) throw new KnowledgePathError('invalid_path', 'path is not normalized');
  return normalized;
}

function assertMachineId(machineId: string): void {
  if (!MACHINE_ID_RE.test(machineId)) {
    throw new KnowledgePathError('invalid_machine_id', 'invalid machine id');
  }
}

function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent + path.sep);
}

function ensureDirNoSymlink(dir: string): void {
  try {
    const st = fs.lstatSync(dir);
    if (st.isSymbolicLink()) {
      throw new KnowledgePathError('unsafe_path', 'symbolic links are not allowed');
    }
    if (!st.isDirectory()) {
      throw new KnowledgePathError('unsafe_path', 'path component is not a directory');
    }
    return;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  fs.mkdirSync(dir, { recursive: false });
}

export interface ResolvedKnowledgePath {
  root: string;
  absPath: string;
  relativePath: string;
}

/**
 * 解析并创建机器知识根目录/父目录。每一级都拒绝符号链接，
 * 最后用 realpath 再确认父目录仍在机器根目录内。
 */
export function resolveKnowledgePath(machineId: string, rawPath: unknown): ResolvedKnowledgePath {
  assertMachineId(machineId);
  const relativePath = normalizeKnowledgePath(rawPath);
  const machinesRoot = path.join(getDataDir(), 'machines');
  fs.mkdirSync(machinesRoot, { recursive: true });
  if (fs.lstatSync(machinesRoot).isSymbolicLink()) {
    throw new KnowledgePathError('unsafe_path', 'machines root must not be a symbolic link');
  }
  const realMachinesRoot = fs.realpathSync(machinesRoot);
  const root = path.join(machinesRoot, machineId);
  ensureDirNoSymlink(root);
  const realRoot = fs.realpathSync(root);
  if (!isInside(realRoot, realMachinesRoot)) {
    throw new KnowledgePathError('unsafe_path', 'machine root escapes data directory');
  }

  const segments = relativePath.split('/');
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    ensureDirNoSymlink(current);
  }
  const realParent = fs.realpathSync(current);
  if (!isInside(realParent, realRoot)) {
    throw new KnowledgePathError('unsafe_path', 'knowledge path escapes machine root');
  }

  const absPath = path.join(current, segments[segments.length - 1]);
  try {
    const st = fs.lstatSync(absPath);
    if (st.isSymbolicLink()) {
      throw new KnowledgePathError('unsafe_path', 'symbolic links are not allowed');
    }
    if (!st.isFile()) {
      throw new KnowledgePathError('unsafe_path', 'knowledge path is not a file');
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }

  return { root, absPath, relativePath };
}
