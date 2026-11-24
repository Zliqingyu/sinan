import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateLegacyToken, scopedTokenKey } from '../src/utils/tokenScope.ts';

test('saved token key is scoped to the connected hub origin', () => {
  assert.equal(scopedTokenKey('http://hub-a:3000', 'http://local-hub'), 'sinan:token:http://hub-a:3000');
  assert.equal(scopedTokenKey('http://hub-b:3000', 'http://local-hub'), 'sinan:token:http://hub-b:3000');
  assert.equal(scopedTokenKey('', 'http://local-hub'), 'sinan:token:http://local-hub');
});

test('legacy token is migrated once to the scoped key', () => {
  const data = new Map([['sinan:token', 'legacy-token']]);
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const key = scopedTokenKey('http://hub-a:3000', 'http://local-hub');
  assert.equal(migrateLegacyToken(store, key), 'legacy-token');
  assert.equal(data.get(key), 'legacy-token');
  assert.equal(data.has('sinan:token'), false);
  assert.equal(migrateLegacyToken(store, key), 'legacy-token');
});
