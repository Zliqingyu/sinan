import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateTokens, modelContextTokens, parseImageAttachments } from '../server/textUtils.ts';

test('estimateTokens counts CJK near one per char', () => {
  assert.ok(estimateTokens('你好世界') >= 4);
  assert.ok(estimateTokens('hello world') < 4);
});

test('modelContextTokens knows the common families', () => {
  assert.equal(modelContextTokens('gemini-2.5-flash'), 1_000_000);
  assert.equal(modelContextTokens('gpt-6-luna'), 1_000_000);
  assert.equal(modelContextTokens('glm-5.3-flash'), 200_000);
  assert.equal(modelContextTokens('glm-4.5'), 128_000);
  assert.equal(modelContextTokens('deepseek-v4.1-flash'), 128_000);
});

test('modelContextTokens honours the per-model override', () => {
  assert.equal(modelContextTokens('whatever-model', 1_000_000), 1_000_000);
});

test('parseImageAttachments keeps only data-url images, capped at 4', () => {
  const dataUrl = 'data:image/png;base64,AAAA';
  const atts = [
    { id: '1', name: 'a.png', size: '1 KB', kind: 'image' as const, previewUrl: dataUrl },
    { id: '2', name: 'b.txt', size: '1 KB', kind: 'file' as const, previewUrl: dataUrl },
    { id: '3', name: 'c.png', size: '1 KB', kind: 'image' as const, previewUrl: 'blob:http://x/1' },
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `x${i}`, name: `x${i}.png`, size: '1 KB', kind: 'image' as const, previewUrl: dataUrl,
    })),
  ];
  const out = parseImageAttachments(atts);
  assert.equal(out.length, 4);
  assert.equal(out[0].mime, 'image/png');
  assert.equal(out[0].data, 'AAAA');
});
