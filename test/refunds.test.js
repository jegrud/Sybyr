import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createApp } from '../src/server/app.js';
import { OrderStore } from '../src/server/orders.js';
import { createRefundMarks, REFUND_FEE, Refunder } from '../src/server/refunds.js';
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
// The addresses in these tests are invented, so only their form is looked at.
import { isShieldedAddress as looksShielded } from '../src/shared/zip321.js';

const PRICE = 157_000n;
const HOME = `utest1${'q'.repeat(60)}`;

// Real server, real files. The wallets and the AI are simulated.
async function start(t, { pay, perDay = 20, aiCode, aiWorks = false, secret = null, largest = null } = {}) {
  let directory = mkdtempSync(join(tmpdir(), 'sybyr-refund-'));
  const marks = secret && createRefundMarks(secret);
  const sent = [];
  const calls = [];
  const clock = { now: Date.now() };
  const now = () => clock.now;
  let payments = [];
  let caughtUp = true;
  let addresses = 0;
  const wallet = {
    newAddress: async () => `utest1${'p'.repeat(60)}${(addresses += 1)}`,
    receivedSince: async () => ({ payments, cursor: 'tip', caughtUp }),
  };
  const REVIEW = JSON.stringify({ is_contract: true, document_type: 'D', summary: 'S', findings: [], missing: [] });
  const client = {
    complete: async ({ idempotencyKey }) => {
      calls.push(idempotencyKey);
      if (aiWorks) return { text: REVIEW, model: 'm', chargedCents: 1 };
      throw Object.assign(new Error('x'), { code: aiCode ?? 'empty_answer' });
    },
  };
  // What the whole chain shows to the shop, our own refunds included.
  const chain = [];
  const look = (list) => { payments = [...chain, ...list]; };
  const boot = (from) => {
    const worker = new Worker({ store: from, wallet, client, retryMs: 0, log: () => {}, now, readRefund: marks?.read });
    const refunder = new Refunder({ isAddress: looksShielded,
      store: from, network: 'test', perDay, now, marks, largest, log: () => {},
      onFailed: (id) => worker.rescan(id),
      pay: pay ?? (async (...list) => {
        const txid = `tx${sent.push(list[0])}`;
        // Outputs that go to the shop come back to it as incoming money.
        list.forEach((output, i) => {
          if (output.address.startsWith('utest1pp')) chain.push({ ...output, id: `${txid}:${i}`, txid, confirmations: 1 });
        });
        return txid;
      }),
    });
    const app = createApp({
      plainUploads: true,
      store: from, wallet, refunder, now, network: 'test', folders: {}, ticketSecret: secret,
      onRestore: (id) => worker.rescan(id),
      price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
    });
    return { store: from, worker, refunder, app };
  };
  let { store, worker, refunder, app } = boot(new OrderStore(directory));
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    app.closeAllConnections();
    app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  // The host forgets everything, only the chain and the customers' tabs remain.
  const wipe = async () => {
    const old = directory;
    directory = mkdtempSync(join(tmpdir(), 'sybyr-refund-'));
    await restart();
    rmSync(old, { recursive: true, force: true });
  };
  const restart = async () => {
    app.closeAllConnections();
    app.close();
    ({ store, worker, refunder, app } = boot(new OrderStore(directory)));
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  };
  const request = async (method, path, body, headers) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, { method, headers, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const order = async () => {
    const key = createOrderKey();
    const id = await deriveOrderId(key);
    const password = await deriveErasePassword(key);
    const document = toBase64Url(await seal(key, 'document', 'Договор'));
    const fields = { id, document, language: 'ru', eraseHash: await fingerprint(password) };
    const { body } = await request('POST', '/orders', fields);
    return {
      id, key, password, address: body.address,
      restore: () => request('POST', '/orders', { ...fields, restore: body }),
      read: async () => (await request('GET', `/orders/${id}`, undefined, { Authorization: `Sybyr ${password}` })).body,
      refund: (address = HOME, secret = password) => request('POST', `/orders/${id}/refund`, { password: secret, address }),
    };
  };
  const show = async (...list) => {
    look(list.map(([to, zatoshis, fields], i) => ({
      id: `p${i}:0`, txid: `p${i}`, address: to.address, zatoshis, confirmations: 1, memo: buildMemo(to.key), ...fields,
    })));
    await worker.poll();
  };
  const arrive = async (...list) => {
    await show(...list);
    clock.now += 61_000; // Until then a missing memo may still turn up.
    await worker.poll();
    await worker.idle();
  };
  return {
    get store() { return store; },
    get refunder() { return refunder; },
    get worker() { return worker; },
    get directory() { return directory; },
    set caughtUp(value) { caughtUp = value; },
    boot, wipe, restart, calls, clock, sent, chain, request, order, arrive, show,
  };
}

test('too little money comes back, less the network fee', async (t) => {
  const s = await start(t);
  const order = await s.order();
  assert.equal((await s.request('GET', '/info')).body.refunds, true);
  assert.equal((await order.refund()).body.error, 'nothing_to_refund');

  await s.arrive([order, 100_000n]);
  assert.deepEqual([(await order.read()).state, (await order.read()).refundableZatoshis], ['underpaid', '85000']);
  const started = await order.refund();
  assert.deepEqual([started.status, started.body.state, started.body.refund.status], [202, 'refund', 'sending']);
  await s.refunder.idle();
  assert.deepEqual(s.sent, [{ address: HOME, zatoshis: 100_000n - REFUND_FEE, memo: `Sybyr: refund for order ${order.id}` }]);
  const { refund, refundableZatoshis } = await order.read();
  assert.deepEqual([refund, refundableZatoshis], [{ zatoshis: '85000', status: 'sent', txid: 'tx1' }, '0']);
  assert.equal(s.store.document(order.id), null, 'the contract is erased');
});

test('money without a memo or with a wrong one comes back as well, all of it', async (t) => {
  const s = await start(t);
  const order = await s.order();
  await s.arrive([order, 50_000n, { memo: null }], [order, 60_000n, { memo: 'hello' }], [order, 70_000n, { confirmations: 0 }]);
  const { refundableZatoshis } = await order.read();
  assert.equal(refundableZatoshis, '95000', 'both confirmed payments, not the one that is still on its way');
  await order.refund();
  await s.refunder.idle();
  assert.equal(s.sent[0].zatoshis, 95_000n);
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
  assert.equal(s.store.document(order.id), null, 'never reviewed now, so the contract is gone at once');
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
    plainUploads: true,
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

// ---- attacks found by Gemini Neon ----

test('attack: a wiped server does not refund twice, and gives no review for returned money', async (t) => {
  const s = await start(t, { secret: 'stable secret', aiWorks: true });
  const order = await s.order();
  await s.arrive([order, 156_000n]);
  await order.refund();
  await s.refunder.idle();
  assert.equal(s.chain.length, 1, 'the refund left its mark on the chain');

  for (const topUp of [[], [[order, 1_000n, { id: 'late:0' }]]]) {
    await s.wipe();
    assert.equal((await order.restore()).status, 201);
    await s.arrive([order, 156_000n], ...topUp);
    const { state, refund, answer } = await order.read();
    assert.deepEqual([state, refund.status, refund.txid, answer], ['refund', 'sent', 'tx1', null]);
    assert.equal((await order.refund()).status, 422);
  }
  assert.equal(s.sent.length, 1);
});

test('attack: while the wallet is still reading the chain, nothing is refunded or reviewed', async (t) => {
  const s = await start(t, { secret: 'stable secret', aiWorks: true });
  const order = await s.order();
  s.caughtUp = false;
  await s.arrive([order, 100_000n]);
  assert.equal((await order.read()).state, 'waiting');
  assert.equal((await order.refund()).status, 422);
  s.caughtUp = true;
  await s.arrive([order, 100_000n]);
  assert.equal((await order.read()).state, 'underpaid');
  // A wallet that never says it has caught up must not stop the shop.
  const other = await s.order();
  s.caughtUp = false;
  await s.arrive([other, PRICE]);
  s.clock.now += 4 * 60_000;
  await s.arrive([other, PRICE]);
  assert.equal((await other.read()).state, 'done');
});

test('attack: a mark cannot be forged to close the order of somebody else', async (t) => {
  const s = await start(t, { secret: 'stable secret', aiWorks: true });
  const order = await s.order();
  const marks = [createRefundMarks('guess').write(order.id), `SYBYR-REFUNDED ${order.id} ${'A'.repeat(22)}`, `SYBYR-REFUNDED ${order.id}`];
  await s.arrive(...marks.map((memo) => [order, 1n, { memo }]));
  assert.equal((await order.read()).state, 'wrong_memo');
  await s.arrive(...marks.map((memo) => [order, 1n, { memo }]), [order, PRICE]);
  assert.equal((await order.read()).state, 'done');
});

test('attack: a refund cannot travel through our own orders', async (t) => {
  const s = await start(t, { secret: 'stable secret' });
  const [first, second] = [await s.order(), await s.order()];
  await s.arrive([first, 100_000n]);
  assert.equal((await first.refund(second.address)).body.error, 'bad_address');
  // An address of ours that this server does not remember: it is not a payment.
  const forgotten = `utest1${'p'.repeat(60)}99`;
  assert.equal((await first.refund(forgotten)).status, 202);
  await s.refunder.idle();
  s.store.update(second.id, { address: forgotten });
  await s.arrive();
  assert.equal((await second.read()).state, 'waiting');
  assert.equal((await second.read()).refundableZatoshis, '0');
});

test('attack: money with the key of another order is not given to whoever shares its address', async (t) => {
  const s = await start(t);
  const [victim, thief] = [await s.order(), await s.order()];
  s.store.remove(victim.id); // Lost by the host, not yet brought back.
  s.store.update(thief.id, { address: victim.address });
  await s.arrive([victim, PRICE]);
  assert.equal((await thief.read()).refundableZatoshis, '0');
  assert.equal((await thief.refund()).status, 422);
});

test('attack: a payment whose memo is not read yet is neither taken nor lost', async (t) => {
  // Two orders on one address, which a rebuilt wallet could hand out again.
  for (const confirmations of [0, 1]) {
    const s = await start(t, { aiWorks: true });
    const [first, second] = [await s.order(), await s.order()];
    s.store.update(second.id, { address: first.address });
    second.address = first.address;
    await s.arrive([first, 50_000n]);
    const look = (fields) => s.show([first, 50_000n], [second, PRICE, fields]);
    await look({ memo: null, confirmations });
    assert.equal((await first.read()).refundableZatoshis, '35000', 'only what is certainly theirs');
    assert.equal((await first.refund()).status, 202);
    await s.refunder.idle();
    assert.equal(s.sent[0].zatoshis, 35_000n);
    await look({});
    await s.worker.idle();
    assert.equal((await second.read()).state, 'done', 'the other customer gets the review');
  }
});

test('attack: what arrives while a refund is on its way is not lost if the refund fails', async (t) => {
  let fail;
  const s = await start(t, {
    aiWorks: true,
    pay: () => new Promise((_, reject) => { fail = () => reject(Object.assign(new Error('x'), { notSent: true })); }),
  });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  await order.refund();
  await s.arrive([order, 100_000n], [order, 57_000n]);
  assert.equal((await order.read()).state, 'refund');
  fail();
  await s.refunder.idle();
  await s.arrive([order, 100_000n], [order, 57_000n]);
  assert.equal((await order.read()).state, 'done', 'all of it counts again');
});

test('attack: a small wallet refuses to give back a fortune it never got', async (t) => {
  const s = await start(t, { largest: 500_000n });
  const [rich, usual] = [await s.order(), await s.order()];
  await s.arrive([rich, 5_000_000_000n, { memo: null }], [usual, 100_000n]);
  assert.equal((await rich.refund()).body.error, 'too_large');
  assert.equal((await rich.read()).state, 'no_memo', 'the order is kept for a person to look at');
  assert.equal((await usual.refund()).status, 202);
});

test('an uncertain refund is settled by its mark on the chain', async (t) => {
  const s = await start(t, { secret: 'stable secret', pay: async () => { throw new Error('timeout'); } });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  await order.refund();
  await s.refunder.idle();
  assert.equal((await order.read()).refund.status, 'unknown');
  const memo = createRefundMarks('stable secret').write(order.id);
  await s.arrive([order, 100_000n], [order, 1n, { memo, txid: 'found' }]);
  assert.deepEqual((await order.read()).refund, { zatoshis: '85000', status: 'sent', txid: 'found' });
});

// ---- found by a teammate in the second review ----

test('review 2: a wiped server whose wallet is slow to read the chain does not refund twice', async (t) => {
  const s = await start(t, { secret: 'stable secret', aiWorks: true });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  assert.equal((await order.refund()).status, 202);
  await s.refunder.idle();
  // The rebuilt wallet has read the block with the payment, not yet the later one with the mark.
  const mark = s.chain.splice(0);
  await s.wipe();
  assert.equal((await order.restore()).status, 201);
  s.caughtUp = false;
  await s.arrive([order, 100_000n]);
  s.clock.now += 4 * 60_000; // After three minutes the watcher stops waiting for the wallet.
  await s.arrive([order, 100_000n]);
  await order.refund();
  await s.refunder.idle();
  s.chain.unshift(...mark);
  assert.equal(s.sent.length, 1, 'the money went back twice');
});

test('review 2: an order with money can come back for as long as it is kept', async (t) => {
  const s = await start(t, { secret: 'stable secret' });
  const order = await s.order();
  await s.arrive([order, 100_000n]);
  assert.equal((await order.read()).state, 'underpaid');
  // Orders with money are kept for a week, so the customer may ask for the refund tomorrow.
  s.clock.now += 25 * 60 * 60 * 1000;
  assert.equal((await order.read()).refundableZatoshis, String(100_000n - REFUND_FEE));
  await s.wipe();
  assert.equal((await order.restore()).status, 201, 'the ticket of an order with money expired after a day');
});

test('review 2: a deleted order stays deleted after a restart', async (t) => {
  const s = await start(t, { secret: 'stable secret', aiWorks: true });
  const order = await s.order();
  await s.arrive([order, PRICE]);
  assert.equal((await s.request('DELETE', `/orders/${order.id}`, { password: order.password })).status, 200);
  await s.restart();
  assert.equal((await order.restore()).status, 422);
});

// A host that wiped everything cannot remember what was deleted. The review is
// then made again for the same payment, but not bought again: the call has the
// same name at Overpay.
test('review 2: after a wipe the same order asks Overpay for the same call', async (t) => {
  const s = await start(t, { secret: 'stable secret', aiWorks: true });
  const order = await s.order();
  await s.arrive([order, PRICE]);
  await s.wipe();
  assert.equal((await order.restore()).status, 201);
  await s.arrive([order, PRICE]);
  assert.equal((await order.read()).state, 'done');
  assert.equal(s.calls.length, 2);
  assert.equal(new Set(s.calls).size, 1);
});

test('a late refund mark while the AI is running never gets overwritten back to failed or done', async (t) => {
  for (const outcome of ['fail', 'succeed']) {
    let finishAi;
    let aiStarted;
    const started = new Promise((resolve) => { aiStarted = resolve; });
    const directory = mkdtempSync(join(tmpdir(), 'sybyr-refund-race-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const store = new OrderStore(directory);
    const marks = createRefundMarks('stable secret');
    const key = createOrderKey();
    const id = await deriveOrderId(key);
    const address = `utest1${'q'.repeat(60)}`;
    store.save({
      id,
      createdAt: Date.now(),
      language: 'ru',
      document: toBase64Url(await seal(key, 'document', 'Договор')),
      eraseHash: await fingerprint(await deriveErasePassword(key)),
      address,
      zatoshis: String(PRICE),
      state: 'waiting',
    });
    let payments = [{ id: 'p:0', txid: 'p', address, zatoshis: PRICE, confirmations: 1, memo: buildMemo(key) }];
    const worker = new Worker({
      store,
      wallet: { receivedSince: async () => ({ payments, cursor: 'tip', caughtUp: true }) },
      client: {
        complete: () =>
          new Promise((resolve, reject) => {
            aiStarted();
            finishAi = () => {
              if (outcome === 'fail') reject(Object.assign(new Error('x'), { code: 'empty_answer' }));
              else {
                resolve({
                  text: JSON.stringify({ is_contract: true, document_type: 'D', summary: 'S', findings: [], missing: [] }),
                  model: 'm',
                  chargedCents: 1,
                });
              }
            };
          }),
      },
      retryMs: 0,
      log: () => {},
      readRefund: marks.read,
    });
    await worker.poll();
    await started;
    assert.equal(store.get(id).state, 'paid');

    // A refund mark arrives on chain before the AI call finishes.
    payments = [...payments, { id: 'm:0', txid: 'mark-tx', address, zatoshis: 1n, confirmations: 1, memo: marks.write(id) }];
    await worker.poll();
    assert.equal(store.get(id).state, 'refund');

    finishAi();
    await worker.idle();
    assert.equal(store.get(id).state, 'refund', outcome);
    assert.equal(store.get(id).refund.txid, 'mark-tx', outcome);
    assert.equal(store.stats.completed, 0, outcome);
  }
});
