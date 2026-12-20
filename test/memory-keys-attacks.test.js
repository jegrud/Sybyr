// An evil judge reads the memory keys again and tries to break them: replays, races,
// leaks into the log, and memory that grows with thousands of orders.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createApp } from '../src/server/app.js';
import { TransitKeys } from '../src/server/memory-keys.js';
import { KEEP_MS, OrderStore } from '../src/server/orders.js';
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
import { wrapDocument } from '../src/shared/transit.js';

const DOCUMENT = 'Штраф 1% в день за каждый день просрочки, без верхнего предела.';
const REVIEW = JSON.stringify({ is_contract: true, document_type: 'Займ', summary: 'Опасно.', findings: [], missing: [] });
const PRICE = 157_000n;

async function start(t, { visitorHeader = 'x-visitor' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-attacks-'));
  const clock = { now: Date.now() };
  const now = () => clock.now;
  const calls = [];
  const logs = [];
  const errors = [];
  let addresses = 0;
  const wallet = {
    payments: [],
    newAddress: async () => `utest1${'a'.repeat(60)}${(addresses += 1)}`,
    receivedSince: async () => ({ payments: wallet.payments, cursor: 'tip', caughtUp: true }),
  };
  let release = null;
  const client = {
    complete: async (call) => {
      calls.push(call.idempotencyKey);
      if (release) await release.promise;
      return { text: REVIEW, model: 'm', chargedCents: 3 };
    },
  };
  const store = new OrderStore(directory);
  const worker = new Worker({ store, wallet, client, minConfirmations: 1, retryMs: 0, log: (line) => logs.push(line), now });
  const transit = new TransitKeys({ now });
  const originalError = console.error;
  console.error = (line) => errors.push(String(line));
  const app = createApp({
    plainUploads: true,
    store, wallet, network: 'test', folders: {}, ticketSecret: 'secret', now, transit, visitorHeader,
    onRestore: (id) => worker.rescan(id),
    price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    console.error = originalError;
    app.closeAllConnections();
    app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}/api`;
  let visitors = 0;
  const request = async (method, path, body, headers = {}) => {
    const response = await fetch(base + path, {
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
    const sent = { id, document: toBase64Url(await seal(key, 'document', text)), language: 'ru', eraseHash: await fingerprint(password) };
    const wire = async (extra = {}) => {
      const { document, ...rest } = sent;
      return { ...rest, ...extra, wrapped: await wrapDocument({ orderId: id, transitKey: await transitKey(), document }) };
    };
    return {
      key, id, password, sent, wire, memo: buildMemo(key),
      look: async () => (await request('GET', `/orders/${id}`, undefined, { Authorization: `Sybyr ${password}` })).body,
    };
  }
  const pay = (address, memo) => {
    wallet.payments = [{ id: `tx:${address}`, txid: `tx-${address}`, address, zatoshis: PRICE, confirmations: 1, memo }];
  };
  const settle = async () => {
    await worker.poll();
    await worker.idle();
  };
  const hold = () => {
    let open;
    release = { promise: new Promise((resolve) => { open = resolve; }) };
    return () => {
      release = null;
      open();
    };
  };
  return { clock, calls, logs, errors, store, worker, transit, request, customer, pay, settle, hold, transitKey };
}

test('a recorded upload cannot be played back, not even after the server dropped the order on its own', async (t) => {
  const s = await start(t);
  const victim = await s.customer();
  const recorded = await victim.wire();
  assert.equal((await s.request('POST', '/orders', recorded)).status, 201);
  // The server drops the unpaid order itself (a full server makes room), not its customer.
  s.store.remove(victim.id);
  assert.equal(s.store.wasDeleted(victim.id), false);
  // Within the hour key's life the thief plays the recording back, to pay for it with the memo.
  const replayed = await s.request('POST', '/orders', recorded);
  assert.deepEqual([replayed.status, replayed.body.error], [409, 'replayed']);
  assert.equal(s.store.get(victim.id), null);
  // The customer's own page wraps anew for every send, so it is never taken for a replay.
  assert.equal((await s.request('POST', '/orders', await victim.wire())).status, 201);
});


test('two tabs sending the document at the same moment, and an erase racing a send, leave one consistent order', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  assert.equal((await s.request('POST', '/orders', await me.wire())).status, 201);
  // Pretend a restart took the memory key, without a new process: drop it from the store.
  const order = s.store.get(me.id);
  s.store.save({ ...order, document: null });
  assert.equal(s.store.hasDocument(me.id), false);
  const both = await Promise.all([
    s.request('POST', `/orders/${me.id}/document`, await me.wire({ password: me.password })),
    s.request('POST', `/orders/${me.id}/document`, await me.wire({ password: me.password })),
  ]);
  assert.deepEqual(both.map(({ status }) => status), [200, 200]);
  assert.equal(s.store.document(me.id), me.sent.document);
  assert.equal(s.store.memoryKeys, 1);
  s.pay(s.store.get(me.id).address, me.memo);
  await s.settle();
  assert.equal(s.store.get(me.id).state, 'done');
  assert.equal(s.calls.length, 1, 'one review for two sends');
  assert.equal(s.store.memoryKeys, 0);

  const other = await s.customer();
  assert.equal((await s.request('POST', '/orders', await other.wire())).status, 201);
  s.store.save({ ...s.store.get(other.id), document: null });
  const [sent, erased] = await Promise.all([
    s.request('POST', `/orders/${other.id}/document`, await other.wire({ password: other.password })),
    s.request('DELETE', `/orders/${other.id}`, { password: other.password }),
  ]);
  assert.equal(erased.status, 200);
  assert.ok([200, 404].includes(sent.status), String(sent.status));
  assert.equal(s.store.get(other.id), null);
  assert.equal(s.store.memoryKeys, 0, 'no key outlives an erased order');
  const again = await s.request('POST', `/orders/${other.id}/document`, await other.wire({ password: other.password }));
  assert.equal(again.status, 404);
});

test('an order erased while the AI is answering leaves no document, no key and no answer', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await s.request('POST', '/orders', await me.wire());
  const open = s.hold();
  s.pay(s.store.get(me.id).address, me.memo);
  await s.worker.poll();
  while (s.calls.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await s.request('DELETE', `/orders/${me.id}`, { password: me.password })).status, 200);
  assert.equal(s.store.memoryKeys, 0);
  open();
  await s.worker.idle();
  assert.equal(s.store.get(me.id), null);
  assert.equal(s.store.memoryKeys, 0);
});

test('a document sent again by somebody who recorded it is refused, and so is one for a new road key without the password', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await s.request('POST', '/orders', await me.wire());
  s.store.save({ ...s.store.get(me.id), document: null });
  const recorded = await me.wire({ password: me.password });
  assert.equal((await s.request('POST', `/orders/${me.id}/document`, recorded)).status, 200);
  // The order loses its document again (another restart) and the recording is played back.
  s.store.save({ ...s.store.get(me.id), document: null });
  const replayed = await s.request('POST', `/orders/${me.id}/document`, recorded);
  assert.deepEqual([replayed.status, replayed.body.error], [409, 'replayed']);
  // Somebody with the recorded document but not the password wraps it anew.
  const { password, ...withoutPassword } = await me.wire();
  assert.equal(password, undefined);
  const stranger = await s.request('POST', `/orders/${me.id}/document`, withoutPassword);
  assert.deepEqual([stranger.status, stranger.body.error], [403, 'wrong_password']);
});

test('nonsense in every field is refused with a code, nothing reaches the log, and no secret is ever logged', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  const good = await me.wire();
  assert.equal((await s.request('POST', '/orders', good)).status, 201);
  const values = [null, true, 0, -1, 1e309, '', 'x', 'A'.repeat(100), [], {}, [1, 2], { a: 1 }, '__proto__', 'constructor'];
  const bodies = [];
  for (const value of values) {
    bodies.push({ ...good, id: value }, { ...good, wrapped: value }, { ...good, language: value }, { ...good, eraseHash: value });
    for (const field of ['keyId', 'clientKey', 'sealed']) bodies.push({ ...good, wrapped: { ...good.wrapped, [field]: value } });
    bodies.push({ ...good, restore: value }, { ...good, password: value });
  }
  bodies.push('[]', '"x"', '1', 'null', '{"__proto__":{"admin":true}}');
  for (const body of bodies) {
    for (const path of ['/orders', `/orders/${me.id}/document`]) {
      const reply = await s.request('POST', path, body);
      assert.ok(reply.status >= 400 && reply.status < 500 || reply.status === 200, `${path} ${JSON.stringify(body).slice(0, 80)} -> ${reply.status}`);
      assert.equal(typeof reply.body.error === 'string' || reply.status === 200, true);
    }
  }
  assert.deepEqual(s.errors, [], 'nothing unexpected happened');
  s.pay(s.store.get(me.id).address, me.memo);
  await s.settle();
  const secrets = [me.sent.document, me.password, toBase64Url(me.key), good.wrapped.sealed, DOCUMENT.slice(0, 20)];
  for (const line of [...s.logs, ...s.errors]) for (const secret of secrets) assert.ok(!line.includes(secret), line);
});

test('thousands of orders leave no memory keys behind, and road keys stay bounded under a flood', async (t) => {
  const s = await start(t);
  const ids = [];
  for (let i = 0; i < 3_000; i += 1) {
    const id = `o${String(i).padStart(21, '0')}`;
    ids.push(id);
    s.store.save({ id, createdAt: s.clock.now, language: 'ru', document: 'A'.repeat(40), eraseHash: 'h'.repeat(43), address: `a${i}`, zatoshis: '1', state: i % 3 ? 'waiting' : 'failed' });
  }
  assert.equal(s.store.memoryKeys, 3_000);
  for (const id of ids.slice(0, 1_000)) s.store.remove(id);
  assert.equal(s.store.memoryKeys, 2_000);
  s.store.removeExpired(s.clock.now + 8 * KEEP_MS);
  assert.equal(s.store.size, 0);
  assert.equal(s.store.memoryKeys, 0, 'every key went with its order');

  const clock = { now: 0 };
  const transit = new TransitKeys({ now: () => clock.now, maxSeen: 50 });
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const document = toBase64Url(await seal(key, 'document', DOCUMENT));
  for (let i = 0; i < 400; i += 1) {
    const wrapped = await wrapDocument({ orderId: id, transitKey: await transit.current(), document });
    await transit.open(id, wrapped);
  }
  assert.ok(transit.size <= 3, `pairs: ${transit.size}`);
  assert.ok(transit.remembered <= 150, `remembered: ${transit.remembered}`);
});
