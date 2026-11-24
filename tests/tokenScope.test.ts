import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopedTokenKey } from '../src/utils/tokenScope.ts';

test('saved token key is scoped to the connected hub origin', () => {
  assert.equal(scopedTokenKey('http://hub-a:3000', 'http://local-hub'), 'sinan:token:http://hub-a:3000');
  assert.equal(scopedTokenKey('http://hub-b:3000', 'http://local-hub'), 'sinan:token:http://hub-b:3000');
  assert.equal(scopedTokenKey('', 'http://local-hub'), 'sinan:token:http://local-hub');
});
