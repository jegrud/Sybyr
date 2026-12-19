// Review 2: each of these fails on purpose and shows a fault. They pass once it is fixed.
// All names and addresses are invented.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PaymentWatcher } from '../src/server/payments.js';
import { buildMemo, createOrderKey, deriveOrderId } from '../src/shared/envelope.js';
import { redact } from '../src/shared/redact.js';

test('review 2: one zatoshi with any key in its memo counts as a paid order on the public panel', async () => {
  const orderKey = createOrderKey();
  const order = { id: await deriveOrderId(orderKey), zatoshis: 157_000n };
  const watcher = new PaymentWatcher({
    wallet: {
      receivedSince: async () => ({
        payments: [{ id: 'tx1:0', txid: 'tx1', address: 'order-address', zatoshis: 1n, confirmations: 1, memo: buildMemo(orderKey) }],
        cursor: 'tip',
      }),
    },
    findOrder: (address) => (address === 'order-address' ? order : null),
    onUpdate: async () => {},
  });
  await watcher.poll();
  // The page says "Orders paid on the Zcash network: {n}". Nothing was paid here.
  assert.equal(watcher.ordersOnChain, 0);
});

const leftVisible = (text, parts) => parts.filter((part) => redact(text).text.includes(part));

test('review 2: a Kazakh address written with "к-сі" stays fully visible', () => {
  assert.deepEqual(leftVisible('Тұратын мекенжайы: Кенесары к-сі, 40-үй, 15-пәтер', ['Кенесары', '40-үй', '15-пәтер']), []);
});

test('review 2: a Kazakh address written with "даңғ." stays fully visible', () => {
  assert.deepEqual(leftVisible('Мекенжайы: Мәңгілік Ел даңғ., 55/20, 12 пәтер', ['Мәңгілік Ел', '55/20', '12 пәтер']), []);
});

test('review 2: the flat number after a house number with a slash stays visible', () => {
  assert.deepEqual(leftVisible('Мекенжайы: Мәңгілік Ел даңғылы, 55/20, 12-пәтер', ['/20', '12-пәтер']), []);
  assert.deepEqual(leftVisible('Тіркелген мекенжайы: Республика даңғылы 5-12', ['-12']), []);
});

test('review 2: the flat number of an English address stays visible', () => {
  assert.deepEqual(leftVisible('Address: 10 Abay Ave., apt. 25, Almaty', ['apt. 25']), []);
});
