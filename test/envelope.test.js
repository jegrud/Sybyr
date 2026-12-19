import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildMemo,
  createOrderKey,
  deriveOrderId,
  fromBase64Url,
  parseMemo,
  seal,
  toBase64Url,
  unseal,
} from '../src/shared/envelope.js';

const CONTRACT = 'Жалға беру шарты. Договор аренды: оплата 250 000 ₸ в месяц.';

test('the key from the memo opens the document', async () => {
  const orderKey = createOrderKey();
  const sealed = await seal(orderKey, 'document', CONTRACT);
  const fromMemo = parseMemo(buildMemo(orderKey));
  assert.equal(await unseal(fromMemo, 'document', sealed), CONTRACT);
});

test('a large document survives the round trip', async () => {
  const orderKey = createOrderKey();
  const text = CONTRACT.repeat(5_000);
  assert.equal(await unseal(orderKey, 'document', await seal(orderKey, 'document', text)), text);
});

test('what the server stores before payment does not contain the text', async () => {
  const sealed = await seal(createOrderKey(), 'document', CONTRACT);
  assert.ok(!Buffer.from(sealed).toString('utf8').includes('Договор'));
});

test('another key, another purpose and a changed byte are all rejected', async () => {
  const orderKey = createOrderKey();
  const sealed = await seal(orderKey, 'document', CONTRACT);
  await assert.rejects(unseal(createOrderKey(), 'document', sealed));
  await assert.rejects(unseal(orderKey, 'answer', sealed));

  for (const index of [0, 20, sealed.length - 1]) {
    const changed = Uint8Array.from(sealed);
    changed[index] ^= 1;
    await assert.rejects(unseal(orderKey, 'document', changed));
  }
  await assert.rejects(unseal(orderKey, 'document', sealed.subarray(0, 10)));
});

test('sealing the same text twice gives different bytes', async () => {
  const orderKey = createOrderKey();
  const [first, second] = await Promise.all([
    seal(orderKey, 'document', CONTRACT),
    seal(orderKey, 'document', CONTRACT),
  ]);
  assert.notDeepEqual(first, second);
});

test('the order id is stable, distinct per key and does not reveal the key', async () => {
  const orderKey = createOrderKey();
  const id = await deriveOrderId(orderKey);
  assert.equal(id, await deriveOrderId(orderKey));
  assert.notEqual(id, await deriveOrderId(createOrderKey()));
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.ok(!toBase64Url(orderKey).includes(id));
});

test('the memo is one line of printable ASCII and fits in 512 bytes', () => {
  const memo = buildMemo(createOrderKey());
  assert.match(memo, /^[\x20-\x7e]+$/);
  assert.equal(memo.length, 50);
});

test('padding and lines added by the wallet are tolerated', () => {
  const orderKey = createOrderKey();
  const memo = buildMemo(orderKey);
  for (const added of ['', '\n', '\0\0\0', '\n\0', ' ', '\nReply to:\nutest1qqqq', '\r\nthanks']) {
    assert.deepEqual(parseMemo(memo + added), orderKey, JSON.stringify(added));
  }
});

test('foreign and damaged memos are ignored, not trusted', () => {
  const memo = buildMemo(createOrderKey());
  const nonCanonical = `SYBYR1 ${'A'.repeat(42)}B`;
  const bad = ['', 'thanks!', memo.slice(0, -1), `${memo}A`, ` ${memo}`, memo.toLowerCase()];
  for (const value of [...bad, nonCanonical, null, undefined, 42]) {
    assert.equal(parseMemo(value), null, String(value));
  }
});

test('base64url round trip covers every byte value', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
});
