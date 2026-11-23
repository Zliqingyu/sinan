import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trustedHost } from '../server/hostGuard.ts';

test('host guard allows loopback, IP, tailscale and .local', () => {
  delete process.env.APP_URL;
  delete process.env.SINAN_ALLOWED_HOSTS;
  delete process.env.SINAN_ALLOW_ANY_HOST;
  assert.equal(trustedHost('localhost:3000'), true);
  assert.equal(trustedHost('foo.localhost:3000'), true);
  assert.equal(trustedHost('127.0.0.1:3000'), true);
  assert.equal(trustedHost('[::1]:3000'), true);
  assert.equal(trustedHost('192.168.1.2:3000'), true);
  assert.equal(trustedHost('100.64.0.1:3000'), true);
  assert.equal(trustedHost('box.tailnet.ts.net'), true);
  assert.equal(trustedHost('nas.local'), true);
});

test('host guard blocks arbitrary DNS names that could rebind', () => {
  delete process.env.APP_URL;
  delete process.env.SINAN_ALLOWED_HOSTS;
  delete process.env.SINAN_ALLOW_ANY_HOST;
  assert.equal(trustedHost('evil.com'), false);
  assert.equal(trustedHost('127.0.0.1.nip.io:3000'), false);
  assert.equal(trustedHost('attacker.example:3000'), false);
});

test('APP_URL / SINAN_ALLOWED_HOSTS / allow-any escape hatches work', () => {
  delete process.env.SINAN_ALLOWED_HOSTS;
  delete process.env.SINAN_ALLOW_ANY_HOST;
  process.env.APP_URL = 'https://hub.example.com';
  assert.equal(trustedHost('hub.example.com'), true);
  assert.equal(trustedHost('other.example.com'), false);
  delete process.env.APP_URL;
  process.env.SINAN_ALLOWED_HOSTS = 'other.example.com, third.example';
  assert.equal(trustedHost('other.example.com'), true);
  assert.equal(trustedHost('third.example'), true);
  assert.equal(trustedHost('evil.com'), false);
  delete process.env.SINAN_ALLOWED_HOSTS;
  process.env.SINAN_ALLOW_ANY_HOST = '1';
  assert.equal(trustedHost('evil.com'), true);
  delete process.env.SINAN_ALLOW_ANY_HOST;
});
