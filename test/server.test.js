import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { MODELS } from '../src/server/analyze.js';
import { createApp, MAX_SEALED_CHARS, visitorName } from '../src/server/app.js';
import { KEEP_MS, KEEP_PAID_MS, OrderStore } from '../src/server/orders.js';
import { createRecordedReviews, RECORDED_ON } from '../src/server/recorded.js';
import { PriceFeed, TESTNET_ESTIMATE, tengeToZatoshis } from '../src/server/price.js';
import { callName, Worker } from '../src/server/worker.js';
import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  fromBase64Url,
  seal,
  toBase64Url,
  unseal,
} from '../src/shared/envelope.js';

const DOCUMENT = 'Депозит 500 000 тенге не возвращается.';
const REVIEW = JSON.stringify({
  is_contract: true,
  document_type: 'Аренда',
  summary: 'Невыгодно.',
  findings: [
    { severity: 'high', quote: 'не возвращается', problem: 'Потеря денег.', suggestion: 'Вернуть.' },
  ],
  missing: [],
});

const eraseHashOf = async (orderKey) => fingerprint(await deriveErasePassword(orderKey));

// A real HTTP server and real files. The wallet, the model and the exchange
// rate are simulated; live versions are in scripts/.
async function start(t, { replies = [], retryMs = 0, options = {}, price, complete, recorded } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-'));
  let payments = [];
  let addresses = 0;
  const calls = [];
  const logs = [];
  const clock = { ahead: 0 };
  const wallet = {
    newAddress: async () => `address-${(addresses += 1)}`,
    receivedSince: async () => ({ payments, cursor: 'tip' }),
  };
  const client = {
    complete: complete ?? (async (call) => {
      calls.push(call);
      const reply = replies.shift() ?? REVIEW;
      if (reply instanceof Error) throw reply;
      return { text: reply, model: 'm', chargedCents: 3 };
    }),
  };
  const boot = () => {
    const store = new OrderStore(directory);
    const log = (line) => logs.push(line);
    return { store, worker: new Worker({ store, wallet, client, minConfirmations: 1, retryMs, log, now: () => Date.now() + clock.ahead, recorded }) };
  };
  const running = boot();
  const app = createApp({
    plainUploads: true,
    store: running.store,
    wallet,
    network: 'test',
    aiProblem: () => running.worker.aiProblem,
    ...options,
    price: price ?? { quote: async () => ({ tenge: 500, zatoshis: 157_000n, tengePerZec: 319_649, usdPerZec: 686 }) },
    folders: {
      '/': new URL('./fixtures/', import.meta.url),
      '/shared/': new URL('../src/shared/', import.meta.url),
    },
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    app.closeAllConnections();
    app.close();
    rmSync(directory, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${app.address().port}`;
  const request = async (method, path, body, headers) => {
    const response = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const order = async (fields) => {
    const orderKey = createOrderKey();
    const id = await deriveOrderId(orderKey);
    const document = toBase64Url(await seal(orderKey, 'document', DOCUMENT));
    const eraseHash = await eraseHashOf(orderKey);
    const created = await request('POST', '/api/orders', { id, document, language: 'ru', eraseHash, ...fields });
    const erase = async () => request('DELETE', `/api/orders/${id}`, { password: await deriveErasePassword(orderKey) });
    // As the customer's page asks: with the password in a header.
    const look = async () =>
      (await request('GET', `/api/orders/${id}`, undefined, { Authorization: `Sybyr ${await deriveErasePassword(orderKey)}` })).body;
    return { orderKey, id, document, eraseHash, created, erase, look };
  };
  const pay = ({ orderKey, created }, fields) => {
    payments = [{
      id: 'tx:0', txid: 'tx', address: created.body.address, zatoshis: 157_000n,
      confirmations: 1, memo: buildMemo(orderKey), ...fields,
    }];
  };
  const disk = () => readdirSync(join(directory, 'orders'))
    .map((name) => readFileSync(join(directory, 'orders', name), 'utf8')).join('\n');
  return { ...running, clock, base, boot, request, order, pay, disk, calls, logs, directory };
}

test('an order goes from upload to an answer only its customer can read', async (t) => {
  const s = await start(t);
  const order = await s.order();
  assert.equal(order.created.status, 201);
  assert.deepEqual(order.created.body, { address: 'address-1', zatoshis: '157000', network: 'test' });
  const state = order.look;
  assert.equal((await state()).state, 'waiting');

  s.pay(order, { confirmations: 0 });
  await s.worker.poll();
  assert.equal((await state()).state, 'seen');
  assert.equal(s.calls.length, 0);

  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  const done = await state();
  assert.equal(done.state, 'done');
  assert.deepEqual(done.txids, ['tx'], 'the customer can look the payment up');
  const review = JSON.parse(await unseal(order.orderKey, 'answer', fromBase64Url(done.answer)));
  assert.equal(review.findings[0].quote, 'не возвращается');
  assert.equal(review.costCents, 3, 'the customer sees what the AI cost');

  const { stats, priceCents } = (await s.request('GET', '/api/info')).body;
  assert.equal(stats.completed, 1);
  assert.equal(stats.spentCents, 3);
  assert.ok(stats.earnedCents > 100 && stats.earnedCents < 110);
  assert.equal(priceCents, 108);
});

test('neither the key nor any readable text is ever on disk', async (t) => {
  const s = await start(t);
  const order = await s.order();
  const secrets = [toBase64Url(order.orderKey), 'Депозит', 'не возвращается', 'Потеря денег'];
  const clean = () => secrets.forEach((secret) => assert.ok(!s.disk().includes(secret), secret));
  clean();
  s.pay(order);
  await s.worker.poll();
  clean();
  await s.worker.idle();
  clean();
  assert.ok(!s.disk().includes(order.document), 'the document must be gone after the answer');
});

test('without the right payment the AI is never called', async (t) => {
  const s = await start(t);
  const cases = [
    ['underpaid', { zatoshis: 156_999n }],
    ['wrong_memo', { memo: buildMemo(createOrderKey()) }],
    ['no_memo', { memo: null }],
  ];
  for (const [expected, fields] of cases) {
    const order = await s.order();
    s.pay(order, { id: expected, ...fields });
    await s.worker.poll();
    s.clock.ahead += 61_000; // A missing memo is certain only after a minute.
    await s.worker.poll();
    assert.equal((await s.request('GET', `/api/orders/${order.id}`)).body.state, expected);
    assert.equal(s.calls.length, 0);
    s.pay(order, { id: `good after ${expected}` });
    await s.worker.poll();
    await s.worker.idle();
    assert.equal(s.store.get(order.id).state, 'done');
    s.calls.length = 0;
  }
});

test('an order the server has lost comes back with its ticket and is still paid for', async (t) => {
  const options = { ticketSecret: 'secret', onRestore: (id) => s.worker.rescan(id) };
  const s = await start(t, { options });
  const order = await s.order();
  const { address, zatoshis, createdAt, ticket } = order.created.body;
  const restore = { address, zatoshis, createdAt, ticket };
  const bringBack = (changes = {}, id = order.id) =>
    s.request('POST', '/api/orders', { id, document: order.document, eraseHash: order.eraseHash, language: 'ru', restore: { ...restore, ...changes } });

  // The disk is wiped, and the payment is passed over: nobody knows the order.
  s.store.remove(order.id);
  s.pay(order);
  await s.worker.poll();

  const other = (await s.order()).created.body;
  for (const changes of [{ zatoshis: '1' }, { address: other.address }, { createdAt: createdAt + 1 }, { ticket: other.ticket }, { ticket: undefined }]) {
    const refused = await bringBack(changes);
    assert.deepEqual([refused.status, refused.body.error], [422, 'bad_ticket']);
  }
  assert.equal((await bringBack({}, 'A'.repeat(22))).status, 422);

  const back = await bringBack();
  assert.deepEqual([back.status, back.body], [201, order.created.body]);
  assert.equal((await bringBack()).status, 409);
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.get(order.id).state, 'done');
});

test('a ticket is for one document: it cannot be swapped, and a deleted order stays deleted', async (t) => {
  const options = { ticketSecret: 'secret', onRestore: (id) => s.worker.rescan(id) };
  const s = await start(t, { options });
  const order = await s.order();
  const restore = order.created.body;
  const bringBack = (fields) =>
    s.request('POST', '/api/orders', { id: order.id, document: order.document, eraseHash: order.eraseHash, language: 'ru', restore, ...fields });

  // Somebody lets us pay for our example and then brings a contract of their own.
  s.store.remove(order.id);
  const own = toBase64Url(await seal(order.orderKey, 'document', 'Договор, за который никто не платил.'));
  assert.equal((await bringBack({ document: own })).status, 422);
  assert.equal((await bringBack({ language: 'en' })).status, 422);
  assert.equal((await bringBack()).status, 201);

  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.stats.completed, 1);
  await order.erase();
  assert.equal((await bringBack()).status, 422, 'one payment buys one review');
  assert.equal(s.store.stats.completed, 1);
});

test('two requests for one order at the same moment make one order', async (t) => {
  const s = await start(t);
  const orderKey = createOrderKey();
  const document = toBase64Url(await seal(orderKey, 'document', DOCUMENT));
  const body = { id: await deriveOrderId(orderKey), language: 'ru', document, eraseHash: await eraseHashOf(orderKey) };
  const answers = await Promise.all([1, 2, 3].map(() => s.request('POST', '/api/orders', body)));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409, 409]);
  const { address } = answers.find(({ status }) => status === 201).body;
  assert.equal(s.store.get(body.id).address, address);
});

test('if two orders share an address, the memo decides whose money it is', async (t) => {
  const s = await start(t);
  const [first, second] = [await s.order(), await s.order()];
  s.store.update(second.id, { address: first.created.body.address });
  s.pay({ ...second, created: first.created });
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.get(second.id).state, 'done');
  assert.equal(s.store.get(first.id).state, 'waiting');
});

test('a ticket is worth nothing after a week, or on a server that gives none', async (t) => {
  const clock = { now: Date.now() };
  const s = await start(t, { options: { ticketSecret: 'secret', now: () => clock.now } });
  const order = await s.order();
  s.store.remove(order.id);
  clock.now += KEEP_PAID_MS;
  const body = { id: order.id, document: order.document, eraseHash: order.eraseHash, language: 'ru', restore: order.created.body };
  assert.equal((await s.request('POST', '/api/orders', body)).status, 422);

  const plain = await start(t);
  assert.equal((await plain.order()).created.body.ticket, undefined);
  assert.equal((await plain.request('POST', '/api/orders', body)).status, 422);
});

test('a temporary AI failure is retried, and a later payment does not disturb it', async (t) => {
  const failure = Object.assign(new Error('secret text'), { code: 'upstream_unavailable' });
  // One refusal for each model, then the next run.
  const s = await start(t, { replies: [...MODELS.map(() => failure), REVIEW] });
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  s.pay(order, { id: 'second', zatoshis: 1n });
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.get(order.id).state, 'done');
  const names = [await callName(order.id, 1), await callName(order.id, 2)];
  assert.deepEqual(s.calls.map((c) => c.idempotencyKey), [
    ...MODELS.map((_, i) => `${names[0]}:1${i ? `:${i}` : ''}`),
    `${names[1]}:1`,
  ]);
  assert.ok(!names.some((name) => name.includes(order.id)), 'Overpay must not learn the order id');
  assert.deepEqual(s.logs, ['Order run 1 failed: upstream_unavailable']);
});

test('visitors learn that the AI cannot be reached before they pay, and that it is back', async (t) => {
  const failure = Object.assign(new Error('x'), { code: 'upstream_unavailable' });
  const s = await start(t, { replies: MODELS.map(() => failure), retryMs: 300 });
  const aiDown = async () => (await s.request('GET', '/api/info')).body.aiDown;
  assert.equal(await aiDown(), null);
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  while (s.store.get(order.id).state !== 'delayed') await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(await aiDown(), true);
  await s.worker.idle();
  assert.equal(s.store.get(order.id).state, 'done');
  assert.equal(await aiDown(), false);
});

test('an order keeps when things happened to it, and in which block', async (t) => {
  const s = await start(t, { options: { block: () => 4_764_300 } });
  assert.equal((await s.request('GET', '/api/info')).body.block, 4_764_300);
  const order = await s.order();
  const ask = order.look;
  const first = await ask();
  assert.deepEqual([Object.keys(first.times), first.block], [['created'], null]);

  s.clock.ahead = 10_000;
  s.pay(order, { confirmations: 0 });
  await s.worker.poll();
  s.clock.ahead = 70_000;
  s.pay(order, { confirmations: 1, block: 4_764_268 });
  await s.worker.poll();
  await s.worker.idle();
  const { times, block, state } = await ask();
  assert.deepEqual([state, block], ['done', 4_764_268]);
  assert.ok(times.created < times.seen && times.seen < times.paid && times.paid <= times.answered);
  assert.ok(times.paid - times.seen >= 60_000);

  // A restarted server reads the same payment again and must not move the times.
  const again = s.boot();
  s.clock.ahead = 200_000;
  await again.worker.poll();
  assert.equal(again.store.get(order.id).seenAt, times.seen);
});

test('the info names the start of the server, and it stays the same', async (t) => {
  const before = Date.now();
  const s = await start(t);
  const ask = async () => Date.parse((await s.request('GET', '/api/info')).body.startedAt);
  const first = await ask();
  assert.ok(first >= before && first <= Date.now());
  assert.equal(await ask(), first);
});

test('a check finds an outage, and its end, without any order', async (t) => {
  const failure = Object.assign(new Error('x'), { code: 'upstream_unavailable' });
  const s = await start(t, { replies: [...MODELS.map(() => failure), 'ready'] });
  assert.equal((await s.request('GET', '/api/info')).body.aiDown, null, 'not known before the first check');
  await s.worker.checkAi();
  const { aiDown, aiProblem } = (await s.request('GET', '/api/info')).body;
  assert.deepEqual([aiDown, aiProblem], [true, 'upstream_unavailable']);
  await s.worker.checkAi();
  assert.equal((await s.request('GET', '/api/info')).body.aiDown, false);
  // As long an answer as a review needs: shorter ones got through in a real outage.
  assert.ok(s.calls.every((call) => call.maxTokens >= 6_000));
  assert.equal(new Set(s.calls.map((call) => call.idempotencyKey)).size, s.calls.length);
});

// A ledger like Overpay's: every new payment key costs money, a known one is free.
async function withLedger(t, answer) {
  const ledger = new Map();
  const s = await start(t, {
    complete: async (call) => {
      const { code, unfinished = false, text } = answer(call, ledger);
      const paid = () => ledger.set(call.idempotencyKey, 5);
      if (text !== undefined || unfinished) paid();
      if (text === undefined) throw Object.assign(new Error('x'), { code, unfinished });
      return { text, model: call.model, chargedCents: 5 };
    },
  });
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  return { ...s, ledger, order: s.store.get(order.id) };
}
const sum = (ledger) => [...ledger.values()].reduce((total, cents) => total + cents, 0);

test('a second model that has taken the call keeps it when the first one is back', async (t) => {
  let firstIsBack = false;
  const { order, ledger } = await withLedger(t, ({ model, idempotencyKey }, known) => {
    if (model === MODELS[0]) return firstIsBack ? { text: REVIEW } : { code: 'upstream_unavailable' };
    if (known.has(idempotencyKey)) return { text: REVIEW };
    firstIsBack = true;
    return { code: 'timeout', unfinished: true };
  });
  assert.deepEqual([order.state, ledger.size, order.spentCents], ['done', 1, 5]);
});

test('useless answers between refusals do not buy new ones for ever', async (t) => {
  const { order, ledger } = await withLedger(t, ({ idempotencyKey }) =>
    /^[^:]+:\d+:1$/.test(idempotencyKey) ? { text: 'not json' } : { code: 'rate_limited' });
  assert.deepEqual([order.state, ledger.size, order.spentCents], ['failed', 3, 15]);
});

test('what was paid before a call that never ended is not forgotten', async (t) => {
  const { order, ledger } = await withLedger(t, ({ idempotencyKey }) => {
    const [, run, attempt] = idempotencyKey.split(':');
    if (run !== '1') return { text: REVIEW };
    return attempt === '1' ? { text: 'not json' } : { code: 'timeout', unfinished: true };
  });
  assert.equal(order.state, 'done');
  // The call that never ended may have cost something too, but nobody told us how much.
  assert.equal(order.spentCents, sum(ledger) - 5);
});

test('a check of the AI does not overrule an order that ended after it began', async (t) => {
  for (const down of [true, false]) {
    let finish;
    const begun = new Promise((resolve) => (finish = resolve));
    const s = await start(t, {
      retryMs: 50,
      complete: async ({ idempotencyKey }) => {
        const isCheck = idempotencyKey.startsWith('check:');
        if (isCheck) await begun;
        if (isCheck === down) throw Object.assign(new Error('x'), { code: 'upstream_unavailable' });
        return { text: REVIEW, model: 'm', chargedCents: 1 };
      },
    });
    const check = s.worker.checkAi();
    const order = await s.order();
    s.pay(order);
    await s.worker.poll();
    while (!['done', 'delayed'].includes(s.store.get(order.id).state)) await new Promise((resolve) => setTimeout(resolve, 2));
    finish();
    await check;
    assert.equal(s.worker.aiDown, !down);
    s.store.remove(order.id);
    await s.worker.idle();
  }
});

test('a refusal that says nothing about the AI does not clear the warning', async (t) => {
  const s = await start(t, { complete: async () => {
    throw Object.assign(new Error('x'), { code: 'unauthorized' });
  } });
  await s.worker.checkAi();
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  assert.deepEqual([s.store.get(order.id).state, s.worker.aiDown], ['failed', true]);
});

test('a call that did not finish is asked for again and not bought again', async (t) => {
  const slow = (n) => Array.from({ length: n }, () => Object.assign(new Error('x'), { code: 'timeout', unfinished: true }));
  const s = await start(t, { replies: [...slow(5), REVIEW] });
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.get(order.id).state, 'done');
  assert.equal(new Set(s.calls.map((call) => call.idempotencyKey)).size, 1);

  // A call that never finishes is given up, and the number of new ones is limited.
  const stuck = await start(t, { replies: slow(500) });
  const lost = await stuck.order();
  stuck.pay(lost);
  await stuck.worker.poll();
  await stuck.worker.idle();
  assert.deepEqual([stuck.store.get(lost.id).state, stuck.store.get(lost.id).reason], ['failed', 'timeout']);
  assert.equal(new Set(stuck.calls.map((call) => call.idempotencyKey)).size, 10);
});

test('a long outage of the AI does not lose a paid order', async (t) => {
  const codes = ['upstream_unavailable', 'timeout', 'insufficient_credits', 'spend_limit_reached'];
  const outage = Array.from({ length: 20 }, (_, i) => Object.assign(new Error('x'), { code: codes[i % 4] }));
  const s = await start(t, { replies: [...outage, REVIEW] });
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.get(order.id).state, 'done');
  assert.equal(new Set(s.calls.map((call) => call.idempotencyKey)).size, 21);
});

test('answers we paid for and could not use are limited', async (t) => {
  const s = await start(t, { replies: Array(20).fill('not json') });
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  const { body } = await s.request('GET', `/api/orders/${order.id}`);
  // Three runs of two attempts each.
  assert.deepEqual([body.state, body.reason, s.calls.length], ['failed', 'bad_answer', 6]);
  assert.equal(s.store.get(order.id).spentCents, 18);
});

test('an unknown refusal is tried for hours, but not for ever', async (t) => {
  const s = await start(t, { replies: Array.from({ length: 50 }, () => Object.assign(new Error('x'), { code: 'content_policy' })) });
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  assert.deepEqual([s.store.get(order.id).state, s.store.get(order.id).reason, s.calls.length], ['failed', 'content_policy', 20]);
});

test('a service that answers with nothing is not asked for ever', async (t) => {
  for (const code of ['empty_answer', 'rejected', 'cancelled']) {
    const s = await start(t, { replies: Array.from({ length: 50 }, () => Object.assign(new Error('x'), { code })) });
    const order = await s.order();
    s.pay(order);
    await s.worker.poll();
    await s.worker.idle();
    assert.deepEqual([s.store.get(order.id).state, s.store.get(order.id).reason, s.calls.length], ['failed', code, 3]);
  }
});

test('a paid document that cannot be opened fails without calling the AI', async (t) => {
  const s = await start(t);
  const order = await s.order({ document: toBase64Url(new Uint8Array(64)) });
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(s.store.get(order.id).reason, 'unreadable');
  assert.equal(s.calls.length, 0);
});

test('after a crash the paid order is finished, not lost or paid twice', async (t) => {
  const s = await start(t);
  const order = await s.order();
  s.store.update(order.id, { state: 'paid' }); // The process died right here.
  s.pay(order);

  const restarted = s.boot();
  await restarted.worker.poll();
  await restarted.worker.idle();
  // Its document's memory key died with the process: the order waits for the page, it is not lost.
  assert.equal(restarted.store.get(order.id).state, 'delayed');
  assert.equal(s.calls.length, 0);
  restarted.store.save({ ...restarted.store.get(order.id), document: order.document });
  restarted.worker.rescan(order.id);
  await restarted.worker.poll();
  await restarted.worker.idle();
  assert.equal(restarted.store.get(order.id).state, 'done');
  assert.equal(s.calls[0].idempotencyKey, `${await callName(order.id, 1)}:1`);

  const again = s.boot();
  await again.worker.poll();
  await again.worker.idle();
  assert.equal(s.calls.length, 1);
  assert.equal(again.store.stats.completed, 1);
});

test('orders can be deleted at once and disappear after a day', async (t) => {
  const s = await start(t);
  const [first, second] = [await s.order(), await s.order()];
  const refused = [undefined, {}, { password: 'guess' }, { password: first.eraseHash }, { password: await deriveErasePassword(second.orderKey) }];
  for (const body of refused) {
    const { status } = await s.request('DELETE', `/api/orders/${first.id}`, body);
    assert.ok([400, 403].includes(status), JSON.stringify(body));
  }
  assert.ok(s.store.get(first.id), 'the id alone does not erase an order');
  assert.equal((await first.erase()).status, 200);
  assert.equal((await first.erase()).status, 404);
  assert.equal((await s.request('GET', `/api/orders/${first.id}`)).status, 404);
  s.store.removeExpired(Date.now() + KEEP_MS - 60_000);
  assert.ok(s.store.get(second.id));
  s.store.removeExpired(Date.now() + KEEP_MS + 60_000);
  assert.equal(s.disk(), '');
});

test('a paid order outlives an outage, and an answer is kept for a day after it is ready', async (t) => {
  const s = await start(t);
  const order = await s.order();
  const created = s.store.get(order.id).createdAt;
  s.store.update(order.id, { state: 'delayed' });
  s.store.removeExpired(created + KEEP_PAID_MS - 1);
  assert.ok(s.store.get(order.id));

  const answeredAt = created + 3 * KEEP_MS;
  s.store.update(order.id, { state: 'done', answeredAt });
  s.store.removeExpired(answeredAt + KEEP_MS - 1);
  assert.ok(s.store.get(order.id));
  s.store.removeExpired(answeredAt + KEEP_MS + 1);
  assert.equal(s.store.get(order.id), null);
});

test('the longest allowed contract is accepted in every alphabet, and is not kept in memory', async (t) => {
  const s = await start(t);
  const { maxDocumentChars } = (await s.request('GET', '/api/info')).body;
  const key = createOrderKey();
  const document = toBase64Url(await seal(key, 'document', '₸'.repeat(maxDocumentChars)));
  const id = await deriveOrderId(key);
  const eraseHash = await eraseHashOf(key);
  assert.equal((await s.request('POST', '/api/orders', { id, document, language: 'ru', eraseHash })).status, 201);
  assert.equal(s.store.get(id).document, undefined);
  assert.equal(s.store.document(id), document);
  assert.ok(!s.disk().includes(document), 'on disk only under the memory key of its order');
  // After a restart nobody can read the file, so it is gone, and the page sends the document again.
  const restarted = s.boot().store;
  assert.equal(restarted.document(id), null);
  assert.equal(restarted.hasDocument(id), false);
  assert.ok(!readdirSync(join(s.directory, 'orders')).some((name) => name.endsWith('.sealed')));
  restarted.save({ ...restarted.get(id), document });
  assert.equal(restarted.document(id), document);
});

test('old unpaid orders make room for new ones, orders with money never do', async (t) => {
  const s = await start(t);
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  const [money, old, fresh] = [await s.order(), await s.order(), await s.order()];
  s.store.update(money.id, { createdAt: now - 5 * hour, state: 'underpaid' });
  s.store.update(old.id, { createdAt: now - 2 * hour });
  assert.equal(s.store.makeRoom(4, now), true);
  assert.equal(s.store.size, 3);
  assert.equal(s.store.makeRoom(3, now), true);
  assert.deepEqual([money, old, fresh].map(({ id }) => Boolean(s.store.get(id))), [true, false, true]);
  assert.equal(s.store.makeRoom(2, now), false);
});

test('an order with money on its way is not removed after a day', async (t) => {
  const s = await start(t);
  for (const state of ['seen', 'underpaid']) {
    const order = await s.order();
    s.store.update(order.id, { state });
    s.store.removeExpired(Date.now() + 2 * KEEP_MS);
    assert.ok(s.store.get(order.id), state);
  }
});

test('an order can be paid in parts, also across a restart', async (t) => {
  const s = await start(t);
  const order = await s.order();
  const state = async () => (await s.request('GET', `/api/orders/${order.id}`)).body;
  s.pay(order, { id: 'first', zatoshis: 100_000n });
  await s.worker.poll();
  assert.deepEqual([(await state()).state, (await state()).receivedZatoshis], ['underpaid', '100000']);

  // The second part arrives after a restart; the wallet then reports both.
  const restarted = s.boot();
  s.pay(order, { id: 'first', zatoshis: 100_000n });
  await restarted.worker.poll();
  assert.equal(restarted.store.get(order.id).state, 'underpaid');
  // The tab sends the document again, its memory key did not survive the restart.
  restarted.store.save({ ...restarted.store.get(order.id), document: order.document });
  s.pay(order, { id: 'second', zatoshis: 60_000n });
  await restarted.worker.poll();
  await restarted.worker.idle();
  assert.equal(restarted.store.get(order.id).state, 'done');
  assert.equal(restarted.store.stats.earnedZatoshis, '160000', 'what arrived, not the price');
});

test('bad orders are refused', async (t) => {
  const s = await start(t);
  const status = async (fields) => (await s.order(fields)).created.status;
  assert.equal(await status({ id: '../../../etc/passwd' }), 422);
  assert.equal(await status({ document: '<script>' }), 422);
  assert.equal(await status({ document: 'A' }), 422, 'shorter than any envelope');
  assert.equal(await status({ document: 'A'.repeat(41) }), 422, 'not a length base64 can have');
  assert.equal(await status({ document: 'A'.repeat(MAX_SEALED_CHARS + 1) }), 422);
  assert.equal(await status({ language: 'constructor' }), 422);
  for (const eraseHash of [undefined, null, 5, 'short']) assert.equal(await status({ eraseHash }), 422);
  assert.equal((await s.request('POST', '/api/orders', 'not json')).status, 400);
  assert.equal((await s.request('POST', '/api/orders', 'null')).status, 422);
  // On its own connection: the server may reset it while the body is still being
  // sent, and on Linux that used to break the next fetch, which shared the socket pool.
  const huge = await new Promise((resolve) => {
    const sent = request(`${s.base}/api/orders`, { method: 'POST', agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    sent.on('error', () => resolve(413));
    sent.end('x'.repeat(500_000));
  });
  assert.equal(huge, 413);
  const order = await s.order();
  const { id, document, eraseHash } = order;
  assert.equal((await s.request('POST', '/api/orders', { id, document, language: 'ru', eraseHash })).status, 409);
});

test('all spellings of an IPv6 network are one visitor', () => {
  const same = ['2001:db8::1', '2001:db8::ffff:1', '2001:0db8:0:0:5::9', '2001:db8:0:0:1:2:3:4', '2001:DB8::'];
  for (const address of same) assert.equal(visitorName(address), '2001:db8:0:0', address);
  assert.equal(visitorName('2001:db8:0:1::1'), '2001:db8:0:1');
  assert.equal(visitorName('::1'), '0:0:0:0');
  assert.equal(visitorName('203.0.113.7'), '203.0.113.7');
  assert.equal(visitorName('::ffff:203.0.113.7'), '::ffff:203.0.113.7', 'an IPv4 address in disguise');
});

test('one visitor cannot flood the server with orders', async (t) => {
  const s = await start(t);
  const statuses = [];
  for (let i = 0; i < 62; i += 1) statuses.push((await s.order()).created.status);
  assert.deepEqual(statuses.slice(-3), [201, 429, 429]);
});

test('behind a proxy each visitor has an own limit, and a direct visitor cannot fake one', async (t) => {
  const send = async (s, address) => {
    const key = createOrderKey();
    const body = JSON.stringify({
      id: await deriveOrderId(key), language: 'ru', document: toBase64Url(await seal(key, 'document', DOCUMENT)), eraseHash: await eraseHashOf(key),
    });
    // Forged by the visitor, and never believed.
    const headers = { 'CF-Connecting-IP': address, 'X-Forwarded-For': `${Math.random()}` };
    return (await fetch(`${s.base}/api/orders`, { method: 'POST', body, headers })).status;
  };
  const hosted = await start(t, { options: { visitorHeader: 'cf-connecting-ip', temporary: true } });
  for (let i = 0; i < 60; i += 1) assert.equal(await send(hosted, '203.0.113.1'), 201);
  assert.equal(await send(hosted, '203.0.113.1'), 429);
  assert.equal(await send(hosted, '203.0.113.2'), 201);
  for (let i = 0; i < 60; i += 1) assert.equal(await send(hosted, `2001:db8:1:2::${i}`), 201);
  assert.equal(await send(hosted, '2001:db8:1:2:ffff::1'), 429, 'one IPv6 network is one visitor');
  assert.equal(await send(hosted, '2001:db8:1:3::1'), 201);
  const { temporary, visitorKnown } = (await hosted.request('GET', '/api/info')).body;
  assert.deepEqual([temporary, visitorKnown], [true, false], 'the host should name its visitors');

  const direct = await start(t);
  for (let i = 0; i < 60; i += 1) await send(direct, `203.0.113.${i}`);
  assert.equal(await send(direct, '203.0.113.99'), 429);
});

test('pages are served with a strict policy and nothing else is reachable', async (t) => {
  const s = await start(t);
  const page = await fetch(`${s.base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(page.headers.get('content-security-policy'), /font-src 'self';/, 'the typeface comes from here too');
  assert.equal(page.headers.get('set-cookie'), null);
  assert.equal((await fetch(`${s.base}/shared/envelope.js`)).status, 200);
  for (const path of ['/.env', '/shared/../server/app.js', '/shared/%2e%2e/server/app.js', '/nope']) {
    assert.equal((await fetch(s.base + path)).status, 404, path);
  }
});

test('the price follows the rate and is rounded up', () => {
  assert.equal(tengeToZatoshis(500, 319_649), 157_000n);
  assert.equal(tengeToZatoshis(500, 500), 100_000_000n);
});

test('an old rate is used for an hour at most', async () => {
  let time = 0;
  let online = true;
  const feed = new PriceFeed({
    tenge: 500,
    now: () => time,
    fetch: async () => {
      if (!online) throw new Error('offline');
      return new Response(JSON.stringify({ zcash: { kzt: 250_000, usd: 500 } }));
    },
  });
  assert.equal((await feed.quote()).zatoshis, 200_000n);
  online = false;
  time = 59 * 60_000;
  assert.equal((await feed.quote()).zatoshis, 200_000n);
  time = 61 * 60_000;
  await assert.rejects(feed.quote(), /offline/);
});

test('on testnet an order can be placed while no rate service answers', async (t) => {
  const clock = { now: 0 };
  let down = true;
  const feed = new PriceFeed({
    tenge: 500,
    estimate: TESTNET_ESTIMATE,
    now: () => clock.now,
    fetch: async () => (down ? new Response('', { status: 429 }) : Response.json({ zcash: { kzt: 250_000, usd: 500 } })),
  });
  const guess = await feed.quote();
  assert.deepEqual([guess.estimated, guess.zatoshis], [true, tengeToZatoshis(500, TESTNET_ESTIMATE.kzt)]);

  // A real rate replaces the estimate, and an old real rate is better than it.
  down = false;
  clock.now = 60_000;
  assert.deepEqual([(await feed.quote()).estimated, (await feed.quote()).tengePerZec], [false, 250_000]);
  down = true;
  clock.now = 3 * 60 * 60_000;
  const old = await feed.quote();
  assert.deepEqual([old.estimated, old.tengePerZec], [true, 250_000]);

  // The page then names no dollars.
  const s = await start(t, { price: feed });
  const { priceCents, stats } = (await s.request('GET', '/api/info')).body;
  assert.deepEqual([priceCents, stats.earnedCents], [null, null]);
  assert.equal((await s.order()).created.status, 201);
});

test('rate services that refuse are left alone for a while', async () => {
  const clock = { now: 0 };
  let asked = 0;
  const feed = new PriceFeed({
    tenge: 500,
    now: () => clock.now,
    fetch: async () => {
      asked += 1;
      throw new Error('offline');
    },
  });
  await assert.rejects(feed.quote(), /offline/);
  const once = asked;
  await assert.rejects(feed.quote(), /offline/);
  assert.equal(asked, once);
  clock.now = 31_000;
  await assert.rejects(feed.quote(), /offline/);
  assert.equal(asked, 2 * once);
});

test('simultaneous rate lookups share one upstream request', async () => {
  let requests = 0;
  const feed = new PriceFeed({
    tenge: 500,
    fetch: async () => {
      requests += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify({ zcash: { kzt: 250_000, usd: 500 } }));
    },
  });
  const quotes = await Promise.all([1, 2, 3, 4, 5].map(() => feed.quote()));
  assert.equal(requests, 1);
  for (const quote of quotes) assert.equal(quote.zatoshis, 200_000n);
});

test('the second rate service is asked when the first refuses or answers nonsense', async () => {
  const refusals = [
    () => new Response('{"status":{"error_code":429}}', { status: 429 }),
    () => new Response('{}'),
    () => new Response('{"zcash":{"kzt":0,"usd":0}}'),
    () => new Response('<html>'),
    () => Promise.reject(new Error('offline')),
  ];
  for (const refuse of refusals) {
    const asked = [];
    const feed = new PriceFeed({
      tenge: 500,
      fetch: async (url) => {
        asked.push(new URL(url).host);
        if (asked.length === 1) return refuse();
        const answers = {
          'api.kraken.com': { result: { XZECZUSD: { c: ['500.00000', '1'] } } },
          'open.er-api.com': { rates: { KZT: 500 } },
        };
        return new Response(JSON.stringify(answers[asked.at(-1)]));
      },
    });
    const { zatoshis, usdPerZec } = await feed.quote();
    assert.deepEqual([zatoshis, usdPerZec], [200_000n, 500]);
    assert.deepEqual(asked, ['api.coingecko.com', 'api.kraken.com', 'open.er-api.com']);
  }
});

test('a restart does not hide that the key of a demo order passed through the server', async (t) => {
  let progress = null;
  const demoPayer = { available: true, start: async () => { progress = 'sending'; }, progress: () => progress };
  const s = await start(t, { options: { demoPayer } });
  const demo = async (id) => (await s.request('GET', `/api/orders/${id}`)).body.demo;

  const paid = await s.order();
  await s.request('POST', '/api/demo-payment', { id: paid.id, memo: buildMemo(paid.orderKey) });
  assert.equal(await demo(paid.id), 'sending');
  progress = null; // What a restart leaves in memory.
  assert.equal(await demo(paid.id), null, 'no payment came yet, so none is claimed');
  s.pay(paid);
  await s.worker.poll();
  await s.worker.idle();
  assert.equal(await demo(paid.id), 'sent');

  const own = await s.order();
  assert.equal(await demo(own.id), null);
});

test('somebody who only saw the address of an order does not learn its transaction', async (t) => {
  const s = await start(t);
  const order = await s.order();
  s.pay(order);
  await s.worker.poll();
  await s.worker.idle();
  const path = `/api/orders/${order.id}`;
  const stranger = { Authorization: `Sybyr ${await deriveErasePassword(createOrderKey())}` };
  for (const headers of [undefined, stranger, { Authorization: 'Sybyr ' }, { Authorization: order.eraseHash }]) {
    const { status, body } = await s.request('GET', path, undefined, headers);
    assert.deepEqual([status, body.state], [200, 'done']);
    for (const hidden of ['txids', 'block', 'times']) assert.ok(!(hidden in body), hidden);
    assert.ok(!JSON.stringify(body).includes('"tx"'));
  }
  assert.deepEqual((await order.look()).txids, ['tx']);
});

test('one visitor cannot use up the demo payments of everybody', async (t) => {
  let started = 0;
  const demoPayer = { available: true, start: async () => { started += 1; }, progress: () => null };
  const s = await start(t, { options: { demoPayer, visitorHeader: 'x-visitor' } });
  const order = await s.order();
  const ask = async (headers) =>
    (await s.request('POST', '/api/demo-payment', { id: order.id, memo: buildMemo(order.orderKey) }, headers)).status;
  const statuses = [];
  for (let i = 0; i < 7; i += 1) statuses.push(await ask({ 'x-visitor': '203.0.113.7' }));
  assert.deepEqual(statuses, [202, 202, 202, 202, 202, 429, 429]);
  assert.equal(started, 5);
  assert.equal(await ask({ 'x-visitor': '203.0.113.8' }), 202, 'another visitor is not affected');
  // A host that stops naming its visitors must not lock all of them out together.
  for (let i = 0; i < 7; i += 1) assert.equal(await ask(), 202);
});

test('a refund does not name its transaction to a stranger either', async (t) => {
  const s = await start(t);
  const order = await s.order();
  const txid = 'f'.repeat(64);
  s.store.update(order.id, { state: 'refund', refund: { state: 'sent', zatoshis: '1', txid } });
  const { body } = await s.request('GET', `/api/orders/${order.id}`);
  assert.deepEqual([body.state, body.refund.state, body.refund.txid], ['refund', 'sent', null]);
  assert.ok(!JSON.stringify(body).includes(txid));
  assert.equal((await order.look()).refund.txid, txid);
  // The name of the scheme may be written in any case, the password may not.
  const password = await deriveErasePassword(order.orderKey);
  const ask = async (value) => (await s.request('GET', `/api/orders/${order.id}`, undefined, { Authorization: value })).body.refund.txid;
  assert.equal(await ask(`sybyr ${password}`), txid);
  assert.equal(await ask(`Sybyr ${password.toUpperCase()}`), null);
});

test('while the AI is away our own example gets its recorded review, and nobody else does', async (t) => {
  const failure = Object.assign(new Error('x'), { code: 'upstream_unavailable' });
  const saved = { ...JSON.parse(REVIEW), isContract: true, documentType: 'Аренда', model: 'm', costCents: 2.2 };
  let away = true;
  const s = await start(t, {
    retryMs: 300,
    recorded: createRecordedReviews([[DOCUMENT, saved]]),
    complete: async () => {
      if (away) throw failure;
      return { text: REVIEW, model: 'live', chargedCents: 3 };
    },
  });
  const read = async (order) => JSON.parse(await unseal(order.orderKey, 'answer', fromBase64Url((await order.look()).answer)));
  const settle = async (order, states) => {
    while (!states.includes(s.store.get(order.id).state)) await new Promise((resolve) => setTimeout(resolve, 5));
  };

  const example = await s.order();
  s.pay(example);
  await s.worker.poll();
  await settle(example, ['done', 'delayed']);
  assert.equal((await example.look()).state, 'done');
  const answer = await read(example);
  assert.deepEqual([answer.recorded, answer.model, answer.costCents, answer.findings.length], [RECORDED_ON, 'm', 0, 1]);
  const info = (await s.request('GET', '/api/info')).body;
  assert.equal(info.aiDown, true, 'a recorded answer must not look as if the AI were back');
  assert.equal(info.stats.completed, 0, 'it is not counted as a review the AI wrote');

  // One character more, and it is somebody's own contract.
  const orderKey = createOrderKey();
  const document = toBase64Url(await seal(orderKey, 'document', `${DOCUMENT}!`));
  const own = await s.order({ id: await deriveOrderId(orderKey), document, eraseHash: await eraseHashOf(orderKey) });
  s.pay({ orderKey, created: own.created });
  await s.worker.poll();
  const ownId = await deriveOrderId(orderKey);
  await settle({ id: ownId }, ['done', 'delayed']);
  assert.equal(s.store.get(ownId).state, 'delayed');

  // With the AI back, the example is reviewed for real.
  away = false;
  const later = await s.order();
  s.pay(later);
  await s.worker.poll();
  await settle(later, ['done', 'delayed']);
  const live = await read(later);
  assert.deepEqual([live.recorded, live.model], [undefined, 'live']);
  // And the customer who had to wait gets a live one too.
  await settle({ id: ownId }, ['done']);
  await s.worker.idle();
  assert.equal(s.store.stats.completed, 2);
});
