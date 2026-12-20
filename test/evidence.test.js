import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countKinds, ends, tryTampered, tryToOpen } from '../src/shared/evidence.js';
import { createOrderKey, seal, toBase64Url } from '../src/shared/envelope.js';

test('hidden values are counted by kind and never named', () => {
  const entries = [
    { kind: 'ИМЯ', value: 'Сериков' }, { kind: 'ИИН', value: '020202500456' }, { kind: 'ИМЯ', value: 'Иванов' },
  ];
  assert.deepEqual(countKinds(entries), [['ИМЯ', 2], ['ИИН', 1]]);
  assert.deepEqual(countKinds([]), []);
});

test('long ciphertext is shown by its ends, a short one whole', () => {
  assert.equal(ends('abc'), 'abc');
  const text = `${'a'.repeat(500)}${'b'.repeat(500)}`;
  assert.equal(ends(text), `${'a'.repeat(48)} … ${'b'.repeat(48)}`);
});

test('what was sent opens with its own key and with no other', async () => {
  const key = createOrderKey();
  const sent = { document: toBase64Url(await seal(key, 'document', '\n\nДОГОВОР АРЕНДЫ\nвторая строка')) };
  assert.deepEqual(await tryToOpen(sent, toBase64Url(key)), { wrong: null, firstLine: 'ДОГОВОР АРЕНДЫ' });
  const other = toBase64Url(createOrderKey());
  assert.deepEqual(await tryToOpen(sent, other), { wrong: null, firstLine: null });
});

test('flipping even one bit of the sent ciphertext fails with the real key', async () => {
  const key = createOrderKey();
  const sent = { document: toBase64Url(await seal(key, 'document', 'ДОГОВОР АРЕНДЫ')) };
  assert.equal(await tryTampered(sent, toBase64Url(key)), null);
  assert.equal(await tryTampered({ document: '' }, toBase64Url(key)), null);
});
