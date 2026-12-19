import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { DemoPayer } from '../src/server/demo-payer.js';
import { buildMemo, createOrderKey, deriveOrderId, seal, toBase64Url } from '../src/shared/envelope.js';
import { redact } from '../src/shared/redact.js';

const EXAMPLE = readFileSync(new URL('../samples/rental-en.txt', import.meta.url), 'utf8');

async function orderFor(text, fields) {
  const orderKey = createOrderKey();
  const order = {
    id: await deriveOrderId(orderKey),
    state: 'waiting',
    address: 'utest1shop',
    zatoshis: '160000',
    document: toBase64Url(await seal(orderKey, 'document', text)),
    ...fields,
  };
  return { order, memo: buildMemo(orderKey) };
}
const hidden = (text) => redact(text.trim()).text;

function setup({ perDay = 3, pay } = {}) {
  const paid = [];
  const clock = { now: 1_000_000 };
  const payer = new DemoPayer({
    perDay,
    examples: [EXAMPLE],
    now: () => clock.now,
    log: () => {},
    pay: pay ?? (async (payment) => paid.push(payment)),
  });
  return { payer, paid, clock };
}

test('the example is paid with its own memo, to its own address', async () => {
  const { payer, paid } = setup();
  const { order, memo } = await orderFor(hidden(EXAMPLE));
  assert.equal(payer.progress(order.id), null);
  await payer.start(order, memo);
  await payer.idle();
  assert.deepEqual(paid, [{ address: 'utest1shop', zatoshis: 160_000n, memo }]);
  assert.equal(payer.progress(order.id), 'sent');
});

test('nothing that belongs to a visitor is ever paid for or accepted', async () => {
  const { payer, paid } = setup();
  const own = [
    'My own contract with my own landlord.',
    `${hidden(EXAMPLE)}\nP.S. my name is Dana`,
    EXAMPLE.trim(), // The example with the invented names not hidden.
    hidden(EXAMPLE).slice(0, -1),
    '',
  ];
  for (const text of own) {
    const { order, memo } = await orderFor(text);
    await assert.rejects(payer.start(order, memo), { code: 'not_the_example' });
  }
  assert.equal(paid.length, 0);
});

test('a memo of another order, a broken memo and a finished order are refused', async () => {
  const { payer, paid } = setup();
  const [first, second] = [await orderFor(hidden(EXAMPLE)), await orderFor(hidden(EXAMPLE))];
  await assert.rejects(payer.start(first.order, second.memo), { code: 'wrong_memo' });
  for (const memo of [undefined, 5, '', 'SYBYR1 nonsense']) {
    await assert.rejects(payer.start(first.order, memo), { code: 'wrong_memo' });
  }
  for (const state of ['seen', 'paid', 'done']) {
    await assert.rejects(payer.start({ ...first.order, state }, first.memo), { code: 'already_paid' });
  }
  const erased = { ...first.order, state: 'done', document: null };
  await assert.rejects(payer.start(erased, first.memo), { code: 'not_the_example' });
  assert.equal(paid.length, 0);
});

test('a double click pays once', async () => {
  const { payer, paid } = setup();
  const { order, memo } = await orderFor(hidden(EXAMPLE));
  const results = await Promise.allSettled([1, 2, 3].map(() => payer.start(order, memo)));
  await payer.idle();
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected', 'rejected']);
  assert.equal(paid.length, 1);
});

test('there is a limit per day, and it opens again', async () => {
  const { payer, paid, clock } = setup({ perDay: 2 });
  const pay = async () => {
    const { order, memo } = await orderFor(hidden(EXAMPLE));
    return payer.start(order, memo);
  };
  await pay();
  await pay();
  assert.equal(payer.available, false);
  await assert.rejects(pay(), { code: 'limit_reached' });
  clock.now += 24 * 60 * 60 * 1000;
  assert.equal(payer.available, true);
  await pay();
  await payer.idle();
  assert.equal(paid.length, 3);
});

test('payments go one after another, and a failure can be tried again', async () => {
  let running = 0;
  let most = 0;
  let calls = 0;
  const { payer } = setup({
    perDay: 10,
    pay: async () => {
      most = Math.max(most, (running += 1));
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      if ((calls += 1) === 1) throw Object.assign(new Error('x'), { code: 'demo_wallet_empty' });
    },
  });
  const orders = await Promise.all([1, 2, 3].map(() => orderFor(hidden(EXAMPLE))));
  await Promise.all(orders.map(({ order, memo }) => payer.start(order, memo)));
  await payer.idle();
  assert.equal(most, 1);
  const states = orders.map(({ order }) => payer.progress(order.id));
  assert.deepEqual([...states].sort(), ['failed', 'sent', 'sent']);
  const failed = orders[states.indexOf('failed')];
  await payer.start(failed.order, failed.memo);
  await payer.idle();
  assert.equal(payer.progress(failed.order.id), 'sent');
});
