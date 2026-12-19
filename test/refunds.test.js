import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createApp } from '../src/server/app.js';
import { OrderStore } from '../src/server/orders.js';
import { REFUND_FEE, Refunder } from '../src/server/refunds.js';
import { Worker } from '../src/server/worker.js';
import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  seal,
  toBase64Url,
} from '../src/shared/envelope.js';

const PRICE = 157_000n;
const HOME = `utest1${'q'.repeat(60)}`;

// Real server, real files. The wallets and the AI are simulated.
async function start(t, { pay, perDay = 20, aiCode } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-refund-'));
  const sent = [];
  const clock = { now: Date.now() };
  const now = () => clock.now;
  let payments = [];
  let addresses = 0;
  const wallet = {
    newAddress: async () => `utest1${'p'.repeat(60)}${(addresses += 1)}`,
    receivedSince: async () => ({ payments, cursor: 'tip' }),
  };
  const client = { complete: async () => { throw Object.assign(new Error('x'), { code: aiCode ?? 'empty_answer' }); } };
  const store = new OrderStore(directory);
  const worker = new Worker({ store, wallet, client, retryMs: 0, log: () => {}, now });
  const boot = (from = store) => new Refunder({
    store: from, network: 'test', perDay, now, log: () => {},
    pay: pay ?? (async (payment) => `tx${sent.push(payment)}`),
  });
  const refunder = boot();
  const app = createApp({
    store, wallet, refunder, now, network: 'test', folders: {},
    price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    app.closeAllConnections();
    app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const request = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, { method, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const order = async () => {
    const key = createOrderKey();
    const id = await deriveOrderId(key);
    const password = await deriveErasePassword(key);
    const document = toBase64Url(await seal(key, 'document', 'Договор'));
    const { body } = await request('POST', '/orders', { id, document, language: 'ru', eraseHash: await fingerprint(password) });
    return {
      id, key, password, address: body.address,
      read: async () => (await request('GET', `/orders/${id}`)).body,
      refund: (address = HOME, secret = password) => request('POST', `/orders/${id}/refund`, { password: secret, address }),
    };
  };
  const arrive = async (...list) => {
    payments = list.map(([to, zatoshis, fields], i) => ({
      id: `p${i}:0`, txid: `p${i}`, address: to.address, zatoshis, confirmations: 1, memo: buildMemo(to.key), ...fields,
    }));
    await worker.poll();
    clock.now += 61_000; // Until then a missing memo may still turn up.
    await worker.poll();
    await worker.idle();
  };
  return { store, refunder, boot, clock, sent, request, order, arrive, directory };
}

test('too little money comes back, less the network fee', async (t) => {
  const s = await start(t);
  const order = await s.order();
  assert.equal((await s.request('GET', '/info')).body.refunds, true);
  assert.equal((await order.refund()).body.error, 'nothing_to_refund');

  await s.arrive([order, 100_000n]);
  assert.deepEqual([(await order.read()).state, (await order.read()).refundableZatoshis], ['underpaid', '90000']);
  const started = await order.refund();
  assert.deepEqual([started.status, started.body.state, started.body.refund.status], [202, 'refund', 'sending']);
  await s.refunder.idle();
  assert.deepEqual(s.sent, [{ address: HOME, zatoshis: 100_000n - REFUND_FEE, memo: `Sybyr: refund for order ${order.id}` }]);
  const { refund, refundableZatoshis } = await order.read();
  assert.deepEqual([refund, refundableZatoshis], [{ zatoshis: '90000', status: 'sent', txid: 'tx1' }, '0']);
  assert.equal(s.store.document(order.id), null, 'the contract is erased');
});

test('money without a memo or with a wrong one comes back as well, all of it', async (t) => {
  const s = await start(t);
  const order = await s.order();
  await s.arrive([order, 50_000n, { memo: null }], [order, 60_000n, { memo: 'hello' }], [order, 70_000n, { confirmations: 0 }]);
  const { refundableZatoshis } = await order.read();
  assert.equal(refundableZatoshis, '100000', 'both confirmed payments, not the one that is still on its way');
  await order.refund();
  await s.refunder.idle();
  assert.equal(s.sent[0].zatoshis, 100_000n);
});

test('when the AI cannot review the contract, the whole price comes back', async (t) => {
  const s = await start(t);
  const order = await s.order();
  await s.arrive([order, PRICE]);
  assert.equal((await order.read()).state, 'failed');
  await order.refund();
  await s.refunder.idle();
  assert.equal(s.sent[0].zatoshis, PRICE - REFUND_FEE);
});

test('a refund is sent once, whatever arrives or is clicked afterwards', async (t) => {
  const s = await start(t);
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  const answers = await Promise.all([1, 2, 3].map(() => order.refund()));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [202, 422, 422]);
  await s.refunder.idle();
  await s.arrive([order, 100_000n], [order, PRICE]);
  assert.equal((await order.read()).state, 'refund', 'a refunded order is not reviewed any more');
  assert.equal((await order.refund()).status, 422);
  assert.equal(s.sent.length, 1);
});

test('only the customer gets the money, and only to a shielded address of the same network', async (t) => {
  const s = await start(t);
  const [order, other] = [await s.order(), await s.order()];
  await s.arrive([order, 100_000n]);
  for (const secret of [undefined, 'guess', other.password, null]) {
    assert.equal((await s.request('POST', `/orders/${order.id}/refund`, { address: HOME, password: secret })).status, 403);
  }
  const bad = [undefined, '', 5, 'tmTransparentAddress1111111111111111', `u1${'q'.repeat(60)}`, order.address, `${HOME} <script>`];
  for (const address of bad) {
    const { status, body } = await s.request('POST', `/orders/${order.id}/refund`, { address, password: order.password });
    assert.deepEqual([status, body.error], [422, 'bad_address'], String(address));
  }
  assert.equal(s.sent.length, 0);
  assert.equal((await order.refund(` ${HOME}\n`)).status, 202);
});

test('nothing comes back for a paid order, for crumbs, or for a payment of our own', async (t) => {
  const s = await start(t);
  const [crumbs, ours, waiting] = [await s.order(), await s.order(), await s.order()];
  await s.arrive([crumbs, REFUND_FEE], [ours, 100_000n]);
  s.store.update(ours.id, { demo: true });
  for (const state of ['seen', 'paid', 'delayed', 'done', 'waiting']) {
    s.store.update(waiting.id, { state, arrivedZatoshis: '157000' });
    assert.equal((await waiting.refund()).body.error, 'nothing_to_refund', state);
  }
  assert.equal((await crumbs.refund()).body.error, 'nothing_to_refund');
  assert.equal((await ours.refund()).body.error, 'nothing_to_refund');
  assert.equal(s.sent.length, 0);
});

test('if nothing left the wallet, the customer can try again or pay the rest', async (t) => {
  let fail = true;
  const s = await start(t, {
    pay: async () => {
      if (fail) throw Object.assign(new Error('x'), { code: 'demo_wallet_empty', notSent: true });
      return 'tx';
    },
  });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  await order.refund();
  await s.refunder.idle();
  const { state, refund } = await order.read();
  assert.deepEqual([state, refund.status], ['underpaid', 'failed']);
  assert.ok(s.store.document(order.id), 'the contract is still there');
  fail = false;
  await order.refund();
  await s.refunder.idle();
  assert.equal((await order.read()).refund.status, 'sent');
});

test('if we cannot tell whether the money left, it is never sent again', async (t) => {
  let calls = 0;
  const s = await start(t, { pay: async () => { calls += 1; throw new Error('timeout'); } });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  await order.refund();
  await s.refunder.idle();
  assert.equal((await order.read()).refund.status, 'unknown');
  assert.equal((await order.refund()).status, 422);
  assert.equal(calls, 1);
});

test('a crash while sending leaves a question, not a second payment', async (t) => {
  const s = await start(t, { pay: () => new Promise(() => {}) });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  await order.refund();
  assert.equal((await s.request('DELETE', `/orders/${order.id}`, { password: order.password })).status, 409);
  const restarted = new OrderStore(s.directory);
  s.boot(restarted);
  assert.equal(restarted.get(order.id).refund.status, 'unknown');
  assert.equal(restarted.get(order.id).state, 'refund');
});

test('there is a limit of refunds per day, and a customer has a week to ask', async (t) => {
  const s = await start(t, { perDay: 1 });
  const [first, second] = [await s.order(), await s.order()];
  await s.arrive([first, 100_000n], [second, 100_000n]);
  assert.equal((await first.refund()).status, 202);
  await s.refunder.idle();
  assert.equal((await second.refund()).body.error, 'limit_reached');
  s.clock.now += 6 * 24 * 60 * 60 * 1000;
  s.store.removeExpired(s.clock.now);
  assert.equal((await second.refund()).status, 202);
});

test('without a wallet that can spend, refunds are not offered', async (t) => {
  const s = await start(t);
  const app = createApp({
    store: s.store, network: 'test', folders: {}, wallet: {},
    price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => { app.closeAllConnections(); app.close(); });
  const base = `http://127.0.0.1:${app.address().port}/api`;
  assert.equal((await (await fetch(`${base}/info`)).json()).refunds, false);
  const order = await s.order();
  assert.equal((await fetch(`${base}/orders/${order.id}/refund`, { method: 'POST', body: '{}' })).status, 404);
});
