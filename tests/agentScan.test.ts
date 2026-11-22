import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.SINAN_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sinan-scan-test-'));
const { parseAgentScan } = await import('../server/agentCliScan.ts');

test('parseAgentScan reads only known CLIs and keeps version/path', () => {
  const out = [
    'claude|/usr/local/bin/claude|1.2.3',
    'unknown|/usr/bin/unknown|9',
    'pi|/usr/bin/pi|',
    'noise line',
  ].join('\n');
  const agents = parseAgentScan(out);
  assert.equal(agents.length, 2);
  assert.deepEqual(agents[0], { name: 'Claude Code', ver: '1.2.3', path: '/usr/local/bin/claude', state: 'ok' });
  assert.equal(agents[1].name, 'pi');
  assert.equal(agents[1].ver, 'installed');
});
