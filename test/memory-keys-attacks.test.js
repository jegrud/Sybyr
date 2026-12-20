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
