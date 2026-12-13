import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { isTrustedAutoAuthRequest, type AutoAuthRequest } from '../server/autoAuth.ts';

function req(remoteAddress: string, headers: Record<string, string>): AutoAuthRequest {
  return { socket: { remoteAddress }, headers };
}

test('loopback with a loopback Host and Origin is trusted', () => {
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', { host: '127.0.0.1:8420', origin: 'http://127.0.0.1:8420' }),
    ),
    true,
  );
  assert.equal(isTrustedAutoAuthRequest(req('::1', { host: '[::1]:8420' })), true);
  assert.equal(isTrustedAutoAuthRequest(req('::ffff:127.0.0.1', { host: 'localhost:8420' })), true);
  assert.equal(isTrustedAutoAuthRequest(req('127.0.0.1', { host: 'localhost:8420' })), true);
});

test('loopback opened via a local IP or hostname is still trusted', () => {
  const localIp = Object.values(os.networkInterfaces())
    .flat()
    .find((info) => info && !info.internal && info.family === 'IPv4')?.address;
  assert.ok(localIp);
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', { host: `${localIp}:8420`, origin: `http://${localIp}:8420` }),
    ),
    true,
  );
  assert.equal(isTrustedAutoAuthRequest(req(localIp, { host: `${localIp}:8420` })), true);
  assert.equal(
    isTrustedAutoAuthRequest(
      req('::1', {
        host: `${os.hostname().toLowerCase()}.local:8420`,
        origin: `http://${os.hostname().toLowerCase()}.local:8420`,
      }),
    ),
    true,
  );
});

test('loopback with a foreign Host or Origin is rejected', () => {
  assert.equal(isTrustedAutoAuthRequest(req('127.0.0.1', { host: 'evil.example.com' })), false);
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', { host: '127.0.0.1:8420', origin: 'https://evil.example.com' }),
    ),
    false,
  );
});

test('LAN clients never get automatic admin login', () => {
  assert.equal(isTrustedAutoAuthRequest(req('192.168.1.20', { host: '192.168.1.2:8420' })), false);
  assert.equal(isTrustedAutoAuthRequest(req('10.0.0.5', { host: '10.0.0.2:8420' })), false);
  assert.equal(isTrustedAutoAuthRequest(req('203.0.113.9', { host: 'hub.example.com' })), false);
});

test('Tailscale clients are trusted for their own address, IP and MagicDNS names', () => {
  assert.equal(
    isTrustedAutoAuthRequest(req('100.64.1.2', { host: '100.64.1.2:8420' })),
    true,
  );
  assert.equal(
    isTrustedAutoAuthRequest(req('100.127.0.9', { host: 'laptop.tailnet.ts.net' })),
    true,
  );
  assert.equal(
    isTrustedAutoAuthRequest(req('fd7a:115c:a1e0::1234', { host: '[fd7a:115c:a1e0::1]:8420' })),
    true,
  );
  assert.equal(isTrustedAutoAuthRequest(req('100.64.1.2', { host: 'evil.example.com' })), false);
});

test('Capacitor app origin is allowed, other cross origins are not', () => {
  const tailscale = { host: '100.64.1.2:8420' };
  assert.equal(
    isTrustedAutoAuthRequest(req('100.64.1.2', { ...tailscale, origin: 'https://localhost' })),
    true,
  );
  assert.equal(
    isTrustedAutoAuthRequest(req('100.64.1.2', { ...tailscale, origin: 'capacitor://localhost' })),
    true,
  );
  assert.equal(
    isTrustedAutoAuthRequest(req('100.64.1.2', { ...tailscale, origin: 'https://evil.example.com' })),
    false,
  );
});

test('Tailscale Serve is trusted only when it forwards a ts.net Host', () => {
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', {
        host: 'laptop.tailnet.ts.net',
        'x-forwarded-for': '100.64.1.2',
      }),
    ),
    true,
  );
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', { host: '127.0.0.1:8420', 'x-forwarded-for': '100.64.1.2' }),
    ),
    false,
  );
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', {
        host: 'laptop.tailnet.ts.net',
        'x-real-ip': '100.64.1.2',
        'x-forwarded-for': '100.64.1.2',
      }),
    ),
    true,
  );
  assert.equal(
    isTrustedAutoAuthRequest(
      req('127.0.0.1', { host: 'laptop.tailnet.ts.net', 'x-forwarded-for': '203.0.113.9' }),
    ),
    false,
  );
});

test('a remote client cannot spoof forwarding headers', () => {
  assert.equal(
    isTrustedAutoAuthRequest(
      req('100.64.1.2', { host: '100.64.1.2:8420', 'x-forwarded-for': '127.0.0.1' }),
    ),
    false,
  );
});
