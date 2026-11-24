import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cidrTargets,
  isPrivateIPv4,
  parseNeighbors,
  parseTailscaleStatus,
  parseZeroTierNetworks,
} from '../server/discovery.ts';

test('isPrivateIPv4 only accepts RFC1918', () => {
  assert.equal(isPrivateIPv4('192.168.1.10'), true);
  assert.equal(isPrivateIPv4('10.8.0.3'), true);
  assert.equal(isPrivateIPv4('172.16.5.5'), true);
  assert.equal(isPrivateIPv4('172.32.5.5'), false);
  assert.equal(isPrivateIPv4('100.64.0.1'), false);
  assert.equal(isPrivateIPv4('8.8.8.8'), false);
});

test('cidrTargets expands a /24 without network/broadcast', () => {
  const hosts = cidrTargets('192.168.1.0/24');
  assert.equal(hosts.length, 254);
  assert.equal(hosts[0], '192.168.1.1');
  assert.equal(hosts.at(-1), '192.168.1.254');
  assert.equal(cidrTargets('192.168.1.0/8').length, 0, 'refuses giant ranges');
});

test('parseTailscaleStatus keeps self and peers, prefers IPv4', () => {
  const raw = JSON.stringify({
    Self: { HostName: 'hub', DNSName: 'hub.tailnet.ts.net.', TailscaleIPs: ['100.64.0.1', 'fd7a::1'], Online: true, OS: 'linux' },
    Peer: {
      a: { HostName: 'laptop', DNSName: 'laptop.tailnet.ts.net.', TailscaleIPs: ['100.64.0.2', 'fd7a::2'], Online: true, OS: 'windows' },
      b: { HostName: 'phone', TailscaleIPs: ['fd7a::3'], Online: true },
    },
  });
  const peers = parseTailscaleStatus(raw);
  assert.equal(peers.length, 1, 'self is not offered as a host');
  assert.equal(peers[0].name, 'laptop');
  assert.equal(peers[0].ip, '100.64.0.2');
  assert.equal(peers[0].dnsName, 'laptop.tailnet.ts.net');
});

test('parseTailscaleStatus keeps offline peers and LastSeen', () => {
  const raw = JSON.stringify({
    Peer: {
      a: {
        HostName: 'old-laptop',
        TailscaleIPs: ['100.64.0.9'],
        Online: false,
        LastSeen: '2026-11-18T02:03:04Z',
        OS: 'windows',
      },
    },
  });
  const peers = parseTailscaleStatus(raw);
  assert.equal(peers.length, 1);
  assert.equal(peers[0].online, false);
  assert.equal(peers[0].lastSeen, '2026-11-18T02:03:04Z');
});

test('parseNeighbors reads ip neigh and arp output, drops public IPs', () => {
  const linux = `192.168.1.1 dev eth0 lladdr aa:bb:cc:dd:ee:ff REACHABLE\n8.8.8.8 dev eth0 lladdr 00:11:22:33:44:55 STALE\nfe80::1 dev eth0 lladdr aa:bb:cc:dd:ee:ff router`;
  assert.deepEqual(parseNeighbors(linux, 'linux'), ['192.168.1.1']);
  const win = `Interface: 192.168.1.5 --- 0x5\n  192.168.1.1           aa-bb-cc-dd-ee-ff     dynamic\n  192.168.1.9           aa-bb-cc-dd-ee-00     dynamic\n  203.0.113.7           aa-bb-cc-dd-ee-11     dynamic`;
  assert.deepEqual(parseNeighbors(win, 'win32').sort(), ['192.168.1.1', '192.168.1.9']);
});

test('parseZeroTierNetworks picks a scannable /24', () => {
  const raw = JSON.stringify([
    { name: 'home', assignedAddresses: ['10.147.17.5/24'] },
    { name: 'big', assignedAddresses: ['10.9.8.7/16'] },
    { name: 'none', assignedAddresses: [] },
  ]);
  const nets = parseZeroTierNetworks(raw);
  assert.equal(nets.length, 2);
  assert.deepEqual(nets[0].subnets, ['10.147.17.5/24']);
  assert.deepEqual(nets[1].subnets, ['10.9.8.0/24']);
});
