import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PaymentWatcher } from '../src/server/payments.js';
import { ZecdClient, ZecdError, toZatoshis } from '../src/server/zecd.js';
import { buildMemo, createOrderKey, deriveOrderId } from '../src/shared/envelope.js';

const PRICE = 156_000n;

async function setup({ minConfirmations = 1, now } = {}) {
  const orderKey = createOrderKey();
  const order = { id: await deriveOrderId(orderKey), zatoshis: PRICE };
  const updates = [];
  const cursors = [];
  let payments = [];
  const handler = { run: async (update) => updates.push(update) };
  const watcher = new PaymentWatcher({
    wallet: {
      receivedSince: async (cursor) => {
        cursors.push(cursor);
        return { payments, cursor: `block-${cursors.length}` };
      },
    },
    findOrder: (address) => (address === 'order-address' ? order : null),
    onUpdate: (update) => handler.run(update),
    minConfirmations,
    now,
  });
  const payment = (fields) => ({
    id: 'tx1:0',
    txid: 'tx1',
    address: 'order-address',
    zatoshis: PRICE,
    confirmations: 1,
    memo: buildMemo(orderKey),
    ...fields,
  });
  return {
    orderKey,
    updates,
    cursors,
    handler,
    payment,
    states: () => updates.map((update) => update.state),
    poll: (...next) => {
      payments = next;
      return watcher.poll();
    },
  };
}

test('a payment is seen in the mempool, then paid once when confirmed', async () => {
  const t = await setup();
  await t.poll(t.payment({ confirmations: 0 }));
  await t.poll(t.payment({ confirmations: 0 }));
  await t.poll(t.payment({ confirmations: 1 }));
  await t.poll(t.payment({ confirmations: 5 }));
  assert.deepEqual(t.states(), ['seen', 'paid']);
  assert.equal(t.updates[0].orderKey, undefined);
  assert.deepEqual(t.updates[1].orderKey, t.orderKey);
});

test('the required number of confirmations is respected', async () => {
  const t = await setup({ minConfirmations: 3 });
  await t.poll(t.payment({ confirmations: 2 }));
  assert.deepEqual(t.states(), ['seen']);
  await t.poll(t.payment({ confirmations: 3 }));
  assert.deepEqual(t.states(), ['seen', 'paid']);
});

test('a memo that arrives after the output is still picked up, without a false alarm', async () => {
  const clock = { now: 0 };
  const t = await setup({ now: () => clock.now });
  await t.poll(t.payment({ memo: null }));
  clock.now = 50_000;
  await t.poll(t.payment({ memo: null }));
  assert.deepEqual(t.states(), ['seen'], 'nobody is told to pay again yet');
  clock.now = 70_000;
  await t.poll(); // The wallet no longer repeats it.
  assert.deepEqual(t.states(), ['seen', 'no_memo']);
  await t.poll(t.payment({}));
  assert.deepEqual(t.states(), ['seen', 'no_memo', 'paid']);
});

test('too little money does not unlock the order, more than enough does', async () => {
  const t = await setup();
  await t.poll(t.payment({ zatoshis: PRICE - 1n }));
  assert.deepEqual(t.states(), ['underpaid']);
  await t.poll(t.payment({ id: 'tx2:0', zatoshis: PRICE + 1n }));
  assert.deepEqual(t.states(), ['underpaid', 'paid']);
});

test('the key of another order and foreign memos are refused', async () => {
  const t = await setup();
  await t.poll(
    t.payment({ id: 'a:0', memo: buildMemo(createOrderKey()) }),
    t.payment({ id: 'b:0', memo: 'hello' }),
  );
  assert.deepEqual(t.states(), ['wrong_memo']);
  assert.ok(t.updates.every((update) => update.orderKey === undefined));
});

test('several payments for one order add up, and each output counts once', async () => {
  const t = await setup();
  const part = (id, zatoshis, fields) => t.payment({ id, zatoshis, ...fields });
  await t.poll(part('a:0', 100_000n));
  await t.poll(part('a:0', 100_000n, { confirmations: 2 }));
  await t.poll(part('a:0', 100_000n, { confirmations: 3 }), part('b:0', 50_000n, { confirmations: 0 }));
  assert.deepEqual(t.states(), ['underpaid', 'underpaid']);
  assert.deepEqual(t.updates.map((update) => update.received), [100_000n, 150_000n]);
  await t.poll(part('c:0', 6_000n, { confirmations: 0 }));
  assert.equal(t.states().at(-1), 'seen', 'enough money, but part of it is not in a block yet');
  await t.poll(part('b:0', 50_000n), part('c:0', 6_000n));
  assert.deepEqual(t.states(), ['underpaid', 'underpaid', 'seen', 'paid']);
  assert.deepEqual(t.updates.at(-1).orderKey, t.orderKey);
  assert.equal(t.updates.at(-1).received, PRICE);
});

test('money with a foreign key never helps to reach the price', async () => {
  const t = await setup();
  await t.poll(
    t.payment({ id: 'a:0', zatoshis: PRICE - 1n }),
    t.payment({ id: 'b:0', zatoshis: PRICE, memo: buildMemo(createOrderKey()) }),
    t.payment({ id: 'c:0', zatoshis: PRICE, memo: null }),
    t.payment({ id: 'd:0', zatoshis: PRICE, address: 'someone-else' }),
  );
  assert.deepEqual(t.states(), ['underpaid']);
  assert.equal(t.updates[0].received, PRICE - 1n);
});

test('a part that a reorganisation took out of the chain no longer pays the order', async () => {
  const t = await setup({ minConfirmations: 2 });
  await t.poll(t.payment({ id: 'a:0', zatoshis: PRICE - 10n, confirmations: 2 }));
  await t.poll(t.payment({ id: 'a:0', zatoshis: PRICE - 10n, confirmations: 0 }), t.payment({ id: 'b:0', zatoshis: 10n, confirmations: 2 }));
  assert.deepEqual(t.states(), ['underpaid', 'seen']);
});

test('a payment that lost to another one does not count, and its customer can pay again', async () => {
  const t = await setup();
  await t.poll(t.payment({ id: 'a:0', zatoshis: 100_000n, confirmations: 0 }));
  await t.poll(t.payment({ id: 'a:0', zatoshis: 100_000n, confirmations: -1 }));
  assert.deepEqual(t.updates.map(({ state, received }) => [state, received]), [['underpaid', 100_000n], ['waiting', 0n]]);
  await t.poll(t.payment({ id: 'a:0', zatoshis: 100_000n, confirmations: -1 }), t.payment({ id: 'b:0', zatoshis: 56_000n }));
  assert.equal(t.states().at(-1), 'underpaid');
  await t.poll(t.payment({ id: 'c:0', zatoshis: 100_000n }));
  assert.equal(t.states().at(-1), 'paid');
});

test('a payment is handed over when its memo names another order on the same address', async () => {
  const keys = [createOrderKey(), createOrderKey()];
  const orders = await Promise.all(keys.map(async (key) => ({ id: await deriveOrderId(key), zatoshis: PRICE })));
  const clock = { now: 0 };
  const states = new Map();
  let payments = [];
  const watcher = new PaymentWatcher({
    wallet: { receivedSince: async () => ({ payments, cursor: 'tip' }) },
    findOrder: (_, paidId) => orders.find(({ id }) => id === paidId) ?? orders[0],
    onUpdate: async ({ order, state }) => states.set(order.id, state),
    now: () => clock.now,
  });
  const payment = { id: 'a:0', txid: 'a', address: 'shared', zatoshis: PRICE, confirmations: 1, memo: null };
  payments = [payment];
  await watcher.poll();
  payments = [{ ...payment, memo: buildMemo(keys[1]) }];
  await watcher.poll();
  clock.now = 5 * 60_000;
  await watcher.poll();
  assert.deepEqual(orders.map(({ id }) => states.get(id)), ['waiting', 'paid']);
});

test('a payment that never got into a block is forgotten after it expired', async () => {
  const clock = { now: 0 };
  const t = await setup({ now: () => clock.now });
  await t.poll(t.payment({ confirmations: 0 }));
  clock.now = 10 * 60_000;
  await t.poll();
  assert.deepEqual(t.states(), ['seen'], 'a short gap in the list means nothing');
  clock.now = 21 * 60_000;
  await t.poll();
  assert.deepEqual(t.states(), ['seen', 'waiting']);

  const confirmed = await setup({ now: () => clock.now, minConfirmations: 1 });
  await confirmed.poll(confirmed.payment({ zatoshis: 1n }));
  clock.now += 60 * 60_000;
  await confirmed.poll();
  assert.deepEqual(confirmed.states(), ['underpaid'], 'money in a block stays');
});

test('money on an address without an order is ignored', async () => {
  const t = await setup();
  await t.poll(t.payment({ address: 'someone-else' }));
  assert.deepEqual(t.updates, []);
});

test('if handling a payment fails, it is retried and not lost', async () => {
  const t = await setup();
  const record = t.handler.run;
  t.handler.run = async () => {
    throw new Error('disk full');
  };
  await assert.rejects(t.poll(t.payment({})), /disk full/);
  t.handler.run = record;
  await t.poll(t.payment({}));
  assert.deepEqual(t.states(), ['paid']);
  assert.deepEqual(t.cursors, [null, null]);
});

test('zecd amounts become exact zatoshis', () => {
  assert.equal(toZatoshis(0.00156), 156_000n);
  assert.equal(toZatoshis(0.1 + 0.2), 30_000_000n);
  assert.equal(toZatoshis(20_999_999.99999999), 2_099_999_999_999_999n);
});

function zecd(status, body) {
  const requests = [];
  const client = new ZecdClient({
    url: 'http://wallet',
    user: 'u',
    password: 'p',
    fetch: async (url, options) => {
      requests.push({ url, ...options, body: JSON.parse(options.body) });
      const answer = typeof body === 'function' ? body(JSON.parse(options.body).method) : body;
      return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer), { status });
    },
  });
  return { client, requests };
}

test('received payments are read from the wallet history', async () => {
  const entry = {
    txid: 'ab', vout: 1, address: 'utest1x', amount: 0.00156, confirmations: 0, memoStr: 'hi',
  };
  const history = {
    transactions: [
      { ...entry, category: 'receive', confirmations: 3, blockheight: 98 },
      { ...entry, category: 'send', amount: -1 },
      { ...entry, category: 'receive', vout: 2, memoStr: undefined },
    ],
    lastblock: 'ff',
  };
  let scanning = false;
  let chain = { chain: 'test', blocks: 100, headers: 100 };
  const answers = { getwalletinfo: () => ({ scanning }), getblockchaininfo: () => chain };
  const { client, requests } = zecd(200, (method) => ({ result: answers[method]?.() ?? history, error: null }));
  const payments = [
    { id: 'ab:1', txid: 'ab', address: 'utest1x', zatoshis: 156_000n, confirmations: 3, memo: 'hi', block: 98 },
    { id: 'ab:2', txid: 'ab', address: 'utest1x', zatoshis: 156_000n, confirmations: 0, memo: null, block: null },
  ];
  assert.deepEqual(await client.receivedSince(null, 10), { payments, cursor: 'ff', caughtUp: true });
  const list = requests.find(({ body }) => body.method === 'listsinceblock');
  assert.deepEqual(list.body.params, ['', 10]);
  assert.equal(list.headers.Authorization, `Basic ${btoa('u:p')}`);

  // A wallet that is still reading old blocks may not have the memos yet.
  scanning = { progress: 1, pending_enhancements: 4 };
  assert.deepEqual(await client.receivedSince(null, 10), { payments, cursor: null, caughtUp: false });
  assert.deepEqual(await client.receivedSince('ee', 10), { payments, cursor: 'ee', caughtUp: false });

  // With every memo there it has all it needs, whatever it says about itself.
  history.transactions.pop();
  const { caughtUp, cursor } = await client.receivedSince('ee', 10);
  assert.deepEqual([caughtUp, cursor], [true, 'ff']);
  chain = { ...chain, blocks: 99 };
  assert.equal((await client.receivedSince('ee', 10)).caughtUp, false, 'a block is missing');
  chain = { ...chain, blocks: 100 };
  scanning = { progress: 0.9, pending_enhancements: 0 };
  assert.equal((await client.receivedSince('ee', 10)).caughtUp, false, 'old blocks are missing');
});

test('wallet errors keep their code, and a bad page is an error too', async () => {
  const failing = zecd(500, { result: null, error: { code: -28, message: 'warming up' } });
  await assert.rejects(failing.client.status(), { name: 'ZecdError', code: -28 });
  await assert.rejects(zecd(401, '').client.status(), { message: 'zecd answered HTTP 401' });
  assert.throws(() => new ZecdClient({ url: 'http://wallet', user: 'u', password: '' }), ZecdError);
});
