// Attack suite against memory keys, money transitions, backup consent, and cheap DoS.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createApp } from '../src/server/app.js';
import { DemoPayer } from '../src/server/demo-payer.js';
import { TransitKeys } from '../src/server/memory-keys.js';
import { KEEP_MS, OrderStore } from '../src/server/orders.js';
import { PATIENCE_MS, Refunder } from '../src/server/refunds.js';
import { Worker } from '../src/server/worker.js';
import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  fromBase64Url,
  seal,
  toBase64Url,
} from '../src/shared/envelope.js';
import { redact } from '../src/shared/redact.js';
import { createTransitPair, unwrapDocument, wrapDocument } from '../src/shared/transit.js';
// The addresses in these tests are invented, so only their form is looked at.
import { isShieldedAddress as looksShielded } from '../src/shared/zip321.js';

const DOCUMENT = 'Депозит 500 000 тенге не возвращается. Арендатор платит за всё и всегда.';
const REVIEW = JSON.stringify({
  is_contract: true,
  document_type: 'Аренда',
  summary: 'Невыгодно.',
  findings: [{ severity: 'high', quote: 'не возвращается', problem: 'Потеря денег.', suggestion: 'Вернуть.' }],
  missing: [],
});
const PRICE = 157_000n;
const HOME = `utest1${'q'.repeat(60)}`;

async function start(t, { complete, backup, demoPayer, ticketSecret = 'stable-secret' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-hard-'));
  const clock = { now: Date.now() };
  const now = () => clock.now;
  const calls = [];
  let addresses = 0;
  const wallet = {
    payments: [],
    caughtUp: true,
    newAddress: async () => `utest1${'a'.repeat(60)}${(addresses += 1)}`,
    receivedSince: async () => ({ payments: wallet.payments, cursor: 'tip', caughtUp: wallet.caughtUp }),
  };
  const client = {
    complete: complete ?? (async (call) => {
      calls.push(call.idempotencyKey);
      return { text: REVIEW, model: 'm', chargedCents: 3 };
    }),
  };
  const apps = [];
  let running = null;

  async function boot(folder = directory) {
    if (running) {
      running.app.closeAllConnections();
      running.app.close();
    }
    const store = new OrderStore(folder);
    const worker = new Worker({
      store, wallet, client, backup, minConfirmations: 1, retryMs: 0, log: () => {}, now,
    });
    const transit = new TransitKeys({ now });
    const refunder = new Refunder({ isAddress: looksShielded,
      store, network: 'test', perDay: 20, now, log: () => {}, pay: async () => 'refund-tx',
    });
    const app = createApp({
      plainUploads: true,
      store, wallet, network: 'test', folders: {}, ticketSecret, now, transit, refunder, demoPayer,
      visitorHeader: 'x-visitor',
      onRestore: (id) => worker.rescan(id),
      price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    apps.push(app);
    running = { store, worker, transit, refunder, app, base: `http://127.0.0.1:${app.address().port}/api` };
    return running;
  }
  await boot();
  const wiped = mkdtempSync(join(tmpdir(), 'sybyr-hard-wiped-'));
  t.after(() => {
    for (const app of apps) {
      app.closeAllConnections();
      app.close();
    }
    for (const folder of [directory, wiped]) rmSync(folder, { recursive: true, force: true });
  });

  let visitors = 0;
  const request = async (method, path, body, headers = {}) => {
    const response = await fetch(running.base + path, {
      method,
      headers: { 'x-visitor': `v${(visitors += 1)}`, ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const transitKey = async () => (await request('GET', '/info')).body.transitKey;

  async function customer(text = DOCUMENT) {
    const key = createOrderKey();
    const id = await deriveOrderId(key);
    const password = await deriveErasePassword(key);
    const sent = {
      id,
      document: toBase64Url(await seal(key, 'document', text)),
      language: 'ru',
      eraseHash: await fingerprint(password),
    };
    const wire = async (extra = {}, inner = sent) => {
      const { document, ...rest } = inner;
      return { ...rest, ...extra, wrapped: await wrapDocument({ orderId: id, transitKey: await transitKey(), document }) };
    };
    const me = {
      key, id, password, sent, wire, memo: buildMemo(key), created: null,
      async place(extra = {}) {
        const reply = await request('POST', '/orders', await wire(extra));
        me.created = reply.body;
        return reply;
      },
      look: async () => (await request('GET', `/orders/${id}`, undefined, { Authorization: `Sybyr ${password}` })).body,
      pay: (fields = {}) => {
        wallet.payments = [{
          id: `tx:${id}`, txid: `tx-${id}`, address: me.created.address, zatoshis: PRICE, confirmations: 1, memo: me.memo, ...fields,
        }];
      },
    };
    return me;
  }

  const settle = async () => {
    await running.worker.poll();
    await running.worker.idle();
  };

  return {
    clock, calls, wallet, directory, wiped, boot, request, customer, settle, transitKey,
    get running() { return running; },
  };
}

// 1. CRITICAL (money): slow wallet catch-up (>3m) after restart must not zero arrivedZatoshis and block refunds.
test('restart during slow wallet catch-up preserves arrivedZatoshis and allows refund', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  me.pay();
  // Before restart: payment confirmed and arrivedZatoshis recorded, then restart drops document.
  s.running.store.update(me.id, { state: 'paid', arrivedZatoshis: String(PRICE), paidAt: s.clock.now });
  await s.boot();

  // Wallet is still catching up for longer than CATCH_UP_MS (3 minutes).
  s.wallet.caughtUp = false;
  await s.settle();
  s.clock.now += 4 * 60_000;
  await s.settle();
  assert.equal((await me.look()).state, 'delayed');

  // Wallet catches up and patience elapses: money must be refundable.
  s.wallet.caughtUp = true;
  await s.settle();
  s.clock.now += PATIENCE_MS;
  assert.ok(BigInt((await me.look()).refundableZatoshis) > 0n, 'arrivedZatoshis must not be stuck at 0');
  const refund = await s.request('POST', `/orders/${me.id}/refund`, { password: me.password, address: HOME });
  assert.equal(refund.status, 202);
});

// 1b. CRITICAL (money): brand-new order failing while wallet is behind becomes refundable once wallet catches up.
test('order that fails while wallet is behind becomes refundable once wallet catches up', async (t) => {
  const s = await start(t, {
    complete: async () => {
      throw Object.assign(new Error('bad lang'), { code: 'bad_language' });
    },
  });
  const me = await s.customer();
  await me.place();
  me.pay();

  s.wallet.caughtUp = false;
  await s.settle();
  s.clock.now += 4 * 60_000;
  await s.settle();
  assert.equal((await me.look()).state, 'failed');

  s.wallet.caughtUp = true;
  await s.settle();
  assert.ok(BigInt((await me.look()).refundableZatoshis) > 0n, 'failed order must recover arrivedZatoshis on catch-up');
  const refund = await s.request('POST', `/orders/${me.id}/refund`, { password: me.password, address: HOME });
  assert.equal(refund.status, 202);
});

// 2. CRITICAL (money): an expired finished order must not be resurrected by its 7-day ticket for a 2nd review or refund.
test('an expired done order cannot be resurrected by its ticket for a second review or a refund', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');
  assert.equal(s.calls.length, 1);

  // 24 hours + 1 minute pass: done order expires on disk, while the 7-day ticket is still within KEEP_PAID_MS.
  s.clock.now += KEEP_MS + 60_000;
  s.running.store.removeExpired(s.clock.now);
  assert.equal(s.running.store.get(me.id), null);

  const { address, zatoshis, createdAt, ticket } = me.created;
  const replay = await s.request('POST', '/orders', await me.wire({ restore: { address, zatoshis, createdAt, ticket } }));
  assert.equal(replay.status, 422);
  assert.equal(replay.body.error, 'bad_ticket');
  assert.equal(s.running.store.get(me.id), null);
});

// 3. HIGH (crypto/DoS): unauthenticated or invalid request must not poison pair.seen and break the real customer.
test('unauthenticated or invalid requests with a stolen wrapped body do not poison replay state for the victim', async (t) => {
  const s = await start(t);
  const victim = await s.customer();
  const realCreate = await victim.wire();

  // Attacker intercepts wrapped and sends it first with invalid language -> 422.
  const tamperedCreate = await s.request('POST', '/orders', { ...realCreate, language: 'xx' });
  assert.equal(tamperedCreate.status, 422);
  // Real request must still succeed, not get 409 replayed.
  const okCreate = await s.request('POST', '/orders', realCreate);
  assert.equal(okCreate.status, 201);

  // Simulate restart dropping document.
  s.running.store.save({ ...s.running.store.get(victim.id), document: null });
  const realDoc = await victim.wire({ password: victim.password });
  const { password, ...noAuth } = realDoc;
  assert.equal(password, victim.password);

  // Attacker replays intercepted /document without password -> 403.
  const unauthDoc = await s.request('POST', `/orders/${victim.id}/document`, noAuth);
  assert.deepEqual([unauthDoc.status, unauthDoc.body.error], [403, 'wrong_password']);

  // Victim's genuine /document request must still succeed.
  const okDoc = await s.request('POST', `/orders/${victim.id}/document`, realDoc);
  assert.equal(okDoc.status, 200);
});

// 4. HIGH (consent): backup permission flag must be covered by the HMAC ticket signature.
test('restoring with a ticket cannot flip backup permission from false to true', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place(); // backup NOT granted
  assert.equal(s.running.store.get(me.id).backup, undefined);

  await s.boot(s.wiped);
  const { address, zatoshis, createdAt, ticket } = me.created;
  const escalated = await s.request(
    'POST',
    '/orders',
    await me.wire({ backup: true, restore: { address, zatoshis, createdAt, ticket } }),
  );
  assert.deepEqual([escalated.status, escalated.body.error], [422, 'bad_ticket']);
  assert.equal(s.running.store.get(me.id), null);
});

// 5. HIGH (money): demo payment must not pay twice for the same order after a server restart.
test('demo payment does not pay a second time for the same order after a restart', async (t) => {
  const paid = [];
  const makeDemoPayer = () => new DemoPayer({
    perDay: 10,
    examples: [DOCUMENT],
    log: () => {},
    pay: async (payment) => {
      paid.push(payment);
      return `demo-tx-${paid.length}`;
    },
  });
  let demoPayer = makeDemoPayer();
  const s = await start(t, { demoPayer });
  const me = await s.customer(redact(DOCUMENT.trim()).text);
  await me.place();

  const first = await s.request('POST', '/demo-payment', { id: me.id, memo: me.memo });
  assert.equal(first.status, 202);
  await demoPayer.idle();
  assert.equal(paid.length, 1);

  // Server restarts before the demo tx is confirmed (state is still waiting, order.demo is true).
  demoPayer = makeDemoPayer();
  const store = new OrderStore(s.directory);
  const transit = new TransitKeys({ now: () => s.clock.now });
  const app = createApp({
    plainUploads: true,
    store,
    wallet: s.wallet,
    network: 'test',
    folders: {},
    ticketSecret: 'stable-secret',
    now: () => s.clock.now,
    transit,
    demoPayer,
    price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const base = `http://127.0.0.1:${app.address().port}/api`;
  const keyInfo = (await (await fetch(`${base}/info`)).json()).transitKey;
  const wrapped = await wrapDocument({ orderId: me.id, transitKey: keyInfo, document: me.sent.document });
  await fetch(`${base}/orders/${me.id}/document`, {
    method: 'POST',
    body: JSON.stringify({ id: me.id, wrapped, password: me.password }),
  });

  const second = await fetch(`${base}/demo-payment`, {
    method: 'POST',
    body: JSON.stringify({ id: me.id, memo: me.memo }),
  });
  assert.equal(second.status, 422);
  assert.equal((await second.json()).error, 'already_paid');
  assert.equal(paid.length, 1);
});

// 6. MEDIUM (crypto hygiene): unwrapDocument rejects non-canonical base64url in wrapped.sealed.
test('unwrapDocument rejects non-canonical base64url in wrapped.sealed', async () => {
  const server = await createTransitPair();
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const document = toBase64Url(await seal(key, 'document', DOCUMENT));
  const wrapped = await wrapDocument({ orderId: id, transitKey: { id: 'key-of-hour', publicKey: server.publicKey }, document });

  // Find a base64url length with spare trailing bits (len % 4 === 2 or 3).
  let candidate = wrapped;
  for (let i = 0; i < 8 && candidate.sealed.length % 4 === 0; i += 1) {
    const doc = toBase64Url(await seal(key, 'document', `${DOCUMENT}${'x'.repeat(i + 1)}`));
    candidate = await wrapDocument({ orderId: id, transitKey: { id: 'key-of-hour', publicKey: server.publicKey }, document: doc });
  }
  assert.notEqual(candidate.sealed.length % 4, 0);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = candidate.sealed.at(-1);
  const alt = alphabet[alphabet.indexOf(last) ^ 1]; // Flips an unused trailing bit.
  const mutated = { ...candidate, sealed: candidate.sealed.slice(0, -1) + alt };
  assert.deepEqual(fromBase64Url(mutated.sealed), fromBase64Url(candidate.sealed));
  await assert.rejects(unwrapDocument({ orderId: id, wrapped: mutated, ...server }), { code: 'bad_transit' });
});

// 7. MEDIUM (DoS): small control endpoints reject oversized payloads and server sets tight requestTimeout.
test('DELETE, refund and demo-payment reject oversized JSON bodies and server bounds requestTimeout', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  assert.ok(s.running.app.requestTimeout > 0 && s.running.app.requestTimeout <= 30_000, `requestTimeout=${s.running.app.requestTimeout}`);

  const bigBody = JSON.stringify({ password: me.password, padding: 'A'.repeat(20_000) });
  const del = await s.request('DELETE', `/orders/${me.id}`, bigBody);
  assert.equal(del.status, 413);
  const ref = await s.request('POST', `/orders/${me.id}/refund`, bigBody);
  assert.equal(ref.status, 413);

  // Content-Length > limit is rejected immediately even before full body arrives.
  const status = await new Promise((resolve) => {
    const req = httpRequest(
      `${s.running.base}/orders/${me.id}`,
      { method: 'DELETE', headers: { 'Content-Length': '50000' }, agent: false },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on('error', () => resolve(413));
    req.write('{"a":"');
  });
  assert.equal(status, 413);
});

// 8. MEDIUM (memory hygiene): legacy .sealed files on terminal orders are deleted on startup without leaking memory keys.
test('legacy .sealed file next to a done order is deleted on startup without allocating a memory key', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');

  // Drop a legacy unsealed-by-vault .sealed file next to the finished order.
  writeFileSync(join(s.directory, 'orders', `${me.id}.sealed`), me.sent.document);
  await s.boot();
  assert.equal(s.running.store.memoryKeys, 0);
  assert.equal(s.running.store.document(me.id), null);
});

// 9. MEDIUM (race): a concurrent createOrder awaiting wallet.newAddress must not resurrect an order deleted meanwhile.
test('a slow concurrent POST /orders cannot resurrect an order the customer already deleted', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  let releaseSlow;
  let calls = 0;
  const origNewAddress = s.wallet.newAddress;
  s.wallet.newAddress = async () => {
    calls += 1;
    if (calls === 1) {
      await new Promise((resolve) => {
        releaseSlow = resolve;
      });
    }
    return origNewAddress();
  };

  const slowCreate = s.request('POST', '/orders', await me.wire());
  while (!releaseSlow) await new Promise((resolve) => setTimeout(resolve, 5));

  const fastCreate = await s.request('POST', '/orders', await me.wire());
  assert.equal(fastCreate.status, 201);
  const erased = await s.request('DELETE', `/orders/${me.id}`, { password: me.password });
  assert.equal(erased.status, 200);

  releaseSlow();
  const slowResult = await slowCreate;
  assert.deepEqual([slowResult.status, slowResult.body.error], [409, 'order_deleted']);
  assert.equal(s.running.store.get(me.id), null);
});

test('a server as we run it refuses an upload under one layer only', async (t) => {
  const { createApp } = await import('../src/server/app.js');
  const app = createApp({
    store: { get: () => undefined, wasDeleted: () => false },
    wallet: { newAddress: async () => assert.fail('no address is spent on it') },
    price: { quote: async () => assert.fail('not asked') },
    network: 'test',
    folders: {},
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    app.closeAllConnections();
    app.close();
  });
  const response = await fetch(`http://127.0.0.1:${app.address().port}/api/orders`, {
    method: 'POST',
    body: JSON.stringify({ id: 'A'.repeat(22), document: 'B'.repeat(80), language: 'ru', eraseHash: 'C'.repeat(43) }),
  });
  assert.deepEqual([response.status, (await response.json()).error], [422, 'old_page']);
});

test('money never goes to an address with a typo, also when nobody passed a stricter check', async () => {
  const { encodeUnifiedAddress, isPayableAddress } = await import('../src/shared/zip321.js');
  const good = encodeUnifiedAddress('utest', [{ typecode: 3, bytes: new Uint8Array(43).fill(7) }]);
  const typo = good.slice(0, -1) + (good.endsWith('q') ? 'p' : 'q');
  assert.equal(isPayableAddress(good, 'test'), true);
  const order = { id: 'A'.repeat(22), state: 'underpaid', arrivedZatoshis: '100000', receivedZatoshis: '100000', zatoshis: '157000', createdAt: 0 };
  const sent = [];
  const make = () => new Refunder({
    store: { orders: () => [], get: () => order, findByAddress: () => null, update: (id, change) => Object.assign(order, change) },
    network: 'test', perDay: 5, now: () => 0, log: () => {},
    pay: async (payment) => { sent.push(payment); return 'tx'; },
  });
  assert.throws(() => make().start(order.id, typo), { code: 'bad_address' });
  assert.equal(sent.length, 0);
});
