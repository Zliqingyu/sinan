import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  discoverConnectableHubs,
  probeHubStatus,
} from '../server/connectDiscovery.ts';

test('probeHubStatus reads name/version/configured from a live Sinan status endpoint', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/api/auth/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ configured: false, envManaged: false, autoAuth: true, name: 'kossg', port: 3000, version: '0.7.0-beta.20' }));
      return;
    }
    res.writeHead(404);
    res.end('nope');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    const ok = await probeHubStatus('127.0.0.1', addr.port, 1200);
    assert.deepEqual(ok, { name: 'kossg', configured: false, version: '0.7.0-beta.20' });
    const missing = await probeHubStatus('127.0.0.1', addr.port + 1, 300);
    assert.equal(missing, null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('discoverConnectableHubs merges tailscale and lan candidates, skips offline/self/unresponsive', async () => {
  const probed: string[] = [];
  const result = await discoverConnectableHubs({
    ports: [3000, 8420],
    tailscalePeers: [
      { name: 'kossg', ip: '100.64.12.34', online: true },
      { name: 'offline-box', ip: '100.10.10.10', online: false },
      { name: 'self-box', ip: '127.0.0.1', online: true },
    ],
    lanIps: ['192.168.1.20', '192.168.1.21', '192.168.1.20'],
    tailscaleAvailable: true,
    probe: async (host, port) => {
      probed.push(`${host}:${port}`);
      if (host === '100.64.12.34' && port === 3000) {
        return { name: 'kossg', configured: false, version: '0.7.0-beta.20' };
      }
      if (host === '192.168.1.20' && port === 8420) {
        return { name: 'desktop-lan', configured: false };
      }
      return null;
    },
  });

  assert.equal(result.tailscale.available, true);
  assert.equal(result.tailscale.online, 2);
  assert.equal(result.candidates.length, 2);
  assert.deepEqual(result.candidates[0], {
    url: 'http://100.64.12.34:3000',
    host: '100.64.12.34',
    port: 3000,
    name: 'kossg',
    source: 'tailscale',
    configured: false,
    version: '0.7.0-beta.20',
  });
  assert.deepEqual(result.candidates[1], {
    url: 'http://192.168.1.20:8420',
    host: '192.168.1.20',
    port: 8420,
    name: 'desktop-lan',
    source: 'lan',
    configured: false,
    version: undefined,
  });
  // offline peer and self ip are never probed
  assert.equal(probed.some((x) => x.startsWith('100.10.10.10')), false);
  assert.equal(probed.some((x) => x.startsWith('127.0.0.1')), false);
  // duplicate lan ip only probed once per port
  assert.equal(probed.filter((x) => x === '192.168.1.20:8420').length, 1);
});

test('discoverConnectableHubs falls back to peer name when status has no name', async () => {
  const result = await discoverConnectableHubs({
    ports: [3000],
    tailscalePeers: [{ name: 'work-hub', ip: '100.101.52.75', online: true }],
    lanIps: [],
    tailscaleAvailable: true,
    probe: async () => ({ configured: false }),
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].name, 'work-hub');
  assert.equal(result.candidates[0].source, 'tailscale');
});
