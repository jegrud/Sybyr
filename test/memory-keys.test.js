// The memo keeps the order key for ever, in the shop's wallet. These tests show what
// one memo is worth to a thief once a review is done, and that the keys which live
// only in memory never cost a customer their order or their money. See docs/memory-keys.md.

import assert from 'node:assert/strict';
import { createDecipheriv } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createApp, MAX_SEALED_CHARS } from '../src/server/app.js';
import { DemoPayer } from '../src/server/demo-payer.js';
import { DocumentVault, ROTATE_MS, TransitKeys } from '../src/server/memory-keys.js';
import { OrderStore } from '../src/server/orders.js';
import { PATIENCE_MS, Refunder } from '../src/server/refunds.js';
import { callName, Worker } from '../src/server/worker.js';
import { redact } from '../src/shared/redact.js';
import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  fromBase64Url,
  parseMemo,
  seal,
  toBase64Url,
  unseal,
} from '../src/shared/envelope.js';
import { createTransitPair, unwrapDocument, wrapDocument } from '../src/shared/transit.js';
// The addresses in these tests are invented, so only their form is looked at.
import { isShieldedAddress as looksShielded } from '../src/shared/zip321.js';

const DOCUMENT = 'Депозит 500 000 тенге не возвращается. Арендатор платит за всё.';
const EXAMPLE = readFileSync(new URL('../samples/rental-en.txt', import.meta.url), 'utf8');
const REVIEW = JSON.stringify({
  is_contract: true,
  document_type: 'Аренда',
  summary: 'Невыгодно.',
  findings: [{ severity: 'high', quote: 'не возвращается', problem: 'Потеря денег.', suggestion: 'Вернуть.' }],
  missing: [],
});
const PRICE = 157_000n;
const HOUR_MS = 60 * 60 * 1000;

// A real HTTP server on real files. A restart makes a new store, worker, app and
// road keys on the same folder: exactly what is left after the process dies.
async function start(t, { ticketSecret = 'a secret that outlives the disk', complete, demoPayer } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-keys-'));
  const clock = { now: Date.now() };
  const now = () => clock.now;
  const calls = [];
  const logs = [];
  const errors = [];
  let addresses = 0;
  const wallet = {
    payments: [],
    newAddress: async () => `utest1${'k'.repeat(60)}${(addresses += 1)}`,
    receivedSince: async () => ({ payments: wallet.payments, cursor: 'tip', caughtUp: true }),
  };
  const client = {
    complete: complete ?? (async (call) => {
      calls.push(call.idempotencyKey);
      return { text: REVIEW, model: 'm', chargedCents: 3 };
    }),
  };
  const apps = [];
  let running = null;
  const originalError = console.error;
  console.error = (line) => errors.push(String(line));

  async function boot(folder = directory) {
    if (running) {
      running.app.closeAllConnections();
      running.app.close();
    }
    const store = new OrderStore(folder);
    const worker = new Worker({ store, wallet, client, minConfirmations: 1, retryMs: 0, log: (line) => logs.push(line), now });
    const transit = new TransitKeys({ now });
    const refunder = new Refunder({ isAddress: looksShielded, store, network: 'test', perDay: 20, now, log: () => {}, pay: async () => 'refund-tx' });
    const app = createApp({
      plainUploads: true,
      store, wallet, network: 'test', folders: {}, ticketSecret, now, transit, refunder, demoPayer,
      onRestore: (id) => worker.rescan(id),
      price: { quote: async () => ({ tenge: 500, zatoshis: PRICE, usdPerZec: 686 }) },
    });
    await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
    apps.push(app);
    running = { store, worker, transit, app, refunder, base: `http://127.0.0.1:${app.address().port}/api` };
    return running;
  }
  await boot();
  const wiped = mkdtempSync(join(tmpdir(), 'sybyr-keys-wiped-'));
  t.after(() => {
    console.error = originalError;
    for (const app of apps) {
      app.closeAllConnections();
      app.close();
    }
    for (const folder of [directory, wiped]) rmSync(folder, { recursive: true, force: true });
  });

  const request = async (method, path, body, headers = {}) => {
    const response = await fetch(running.base + path, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const transitKey = async () => (await request('GET', '/info')).body.transitKey;

  // One customer's tab: it keeps the inner request, and wraps it anew for every send.
  async function customer(text = DOCUMENT) {
    const key = createOrderKey();
    const id = await deriveOrderId(key);
    const password = await deriveErasePassword(key);
    const sent = { id, document: toBase64Url(await seal(key, 'document', text)), language: 'ru', eraseHash: await fingerprint(password) };
    const wire = async (extra = {}, inner = sent) => {
      const { document, ...rest } = inner;
      return { ...rest, ...extra, wrapped: await wrapDocument({ orderId: id, transitKey: await transitKey(), document }) };
    };
    const me = {
      key, id, password, sent, wire, memo: buildMemo(key),
      recorded: null,
      created: null,
      async place() {
        me.recorded = await wire();
        const reply = await request('POST', '/orders', me.recorded);
        me.created = reply.body;
        return reply;
      },
      look: async () => (await request('GET', `/orders/${id}`, undefined, { Authorization: `Sybyr ${password}` })).body,
      resend: async (extra = { password }, inner = sent) => request('POST', `/orders/${id}/document`, await wire(extra, inner)),
      bringBack: async () => {
        const { address, zatoshis, createdAt, ticket } = me.created;
        return request('POST', '/orders', await wire({ restore: { address, zatoshis, createdAt, ticket } }));
      },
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
  const disk = (folder = directory) => Object.fromEntries(
    readdirSync(join(folder, 'orders')).map((name) => [name, readFileSync(join(folder, 'orders', name), 'utf8')]),
  );
  return {
    clock, calls, logs, errors, wallet, directory, wiped, boot, request, customer, settle, disk, transitKey,
    get running() { return running; },
  };
}

// Every way we can think of to open a sealed blob with the order key alone.
async function opensWithOrderKey(key, blob) {
  const attempts = [];
  attempts.push(unseal(key, 'document', blob).then(() => true, () => false));
  attempts.push((async () => {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
      decipher.setAuthTag(blob.subarray(blob.length - 16));
      decipher.update(blob.subarray(12, blob.length - 16));
      decipher.final();
      return true;
    } catch {
      return false;
    }
  })());
  return (await Promise.all(attempts)).some(Boolean);
}

// ---- 1. The ordinary path ----

test('a wrapped order goes from upload to answer, and the memo alone recovers the answer in another browser', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  const placed = await me.place();
  assert.equal(placed.status, 201);
  assert.equal(me.recorded.document, undefined, 'the inner document is not sent beside its outer layer');
  assert.equal((await me.look()).needsDocument, false);
  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');
  assert.equal(s.calls.length, 1);

  // Another browser: nothing but the memo from the wallet.
  const key = parseMemo(me.memo);
  const id = await deriveOrderId(key);
  const password = await deriveErasePassword(key);
  const seen = (await s.request('GET', `/orders/${id}`, undefined, { Authorization: `Sybyr ${password}` })).body;
  const review = JSON.parse(await unseal(key, 'answer', fromBase64Url(seen.answer)));
  assert.equal(review.findings[0].quote, 'не возвращается');
  assert.equal(seen.needsDocument, false, 'a finished order never asks for its document');
});

// ---- 2. What one memo is worth after the review ----

test('after the review, the memo, a copy of the disk from before it and the recorded upload do not open the contract', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  me.pay({ confirmations: 0 });
  await s.settle();
  // The thief copies the disk while the order waits for its payment, and recorded the upload.
  const copy = s.disk();
  const recorded = structuredClone(me.recorded);
  const sealedFile = copy[`${me.id}.sealed`];
  assert.ok(sealedFile, 'the document is on disk while it is needed');
  assert.ok(!sealedFile.includes(me.sent.document), 'but only under the memory key of its order');
  assert.ok(!JSON.stringify(copy).includes(me.sent.document));

  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');
  assert.equal(s.running.store.memoryKeys, 0, 'the memory key went with the document');
  assert.equal(s.running.store.document(me.id), null);
  assert.ok(!Object.keys(s.disk()).some((name) => name.endsWith('.sealed')));

  // Later the viewing key leaks: the thief has the order key from the memo.
  const key = parseMemo(me.memo);
  assert.equal(await opensWithOrderKey(key, fromBase64Url(recorded.wrapped.sealed)), false, 'the recorded upload');
  const onDisk = Buffer.from(sealedFile.slice('sybyr-disk-v1.'.length), 'base64url');
  assert.equal(await opensWithOrderKey(key, new Uint8Array(onDisk)), false, 'the copy of the disk');
  // Nor does the recording, played back to the server, give anything away.
  const replayed = await s.request('POST', '/orders', recorded);
  assert.deepEqual([replayed.status, replayed.body.error], [409, 'replayed']);
  // Once its customer erased it, the order does not come back from a recording either,
  // nor from the same upload wrapped anew by somebody who has the memo.
  assert.equal((await s.request('DELETE', `/orders/${me.id}`, { password: me.password })).status, 200);
  const again = await s.request('POST', '/orders', recorded);
  assert.deepEqual([again.status, again.body.error], [409, 'replayed']);
  const rewrapped = await s.request('POST', '/orders', await me.wire());
  assert.deepEqual([rewrapped.status, rewrapped.body.error], [409, 'order_deleted']);
  // And after the road key's two hours nothing opens it any more, not even on our server.
  s.clock.now += 2 * ROTATE_MS + 1;
  await s.transitKey();
  assert.equal(s.running.transit.size, 1, 'the old pair is gone from memory');
  const late = await s.request('POST', '/orders', recorded);
  assert.deepEqual([late.status, late.body.error], [409, 'transit_key_expired']);
});

test('a recording of the upload is worth nothing to a server whose road key is gone', async () => {
  const transit = new TransitKeys({ now: () => clock.now });
  const clock = { now: 0 };
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const document = toBase64Url(await seal(key, 'document', DOCUMENT));
  const wrapped = await wrapDocument({ orderId: id, transitKey: await transit.current(), document });
  assert.equal(await transit.open(id, wrapped), document);
  clock.now += 2 * ROTATE_MS;
  await assert.rejects(transit.open(id, wrapped), { code: 'transit_key_expired' });
});

// ---- 3. The server changes its key ----

test('the road key changes every hour, the old one is accepted one more hour, and then it is refused with a clear code', async (t) => {
  const s = await start(t);
  const first = await s.transitKey();
  assert.match(first.id, /^[A-Za-z0-9_-]{12}$/);
  assert.equal(fromBase64Url(first.publicKey).length, 65);
  assert.deepEqual(await s.transitKey(), first, 'the same key within the hour');

  const me = await s.customer();
  const early = await me.wire(); // Wrapped for the first key.
  s.clock.now += ROTATE_MS;
  const second = await s.transitKey();
  assert.notEqual(second.id, first.id);
  assert.equal((await s.request('POST', '/orders', early)).status, 201, 'an upload begun before the change goes through');

  const other = await s.customer();
  const stale = await other.wire();
  assert.equal(stale.wrapped.keyId, second.id);
  s.clock.now += 2 * ROTATE_MS;
  const refused = await s.request('POST', '/orders', stale);
  assert.deepEqual([refused.status, refused.body.error], [409, 'transit_key_expired']);
  // The page asks for the new key and sends again.
  assert.equal((await other.place()).status, 201);
});

test('two visitors at the moment of the change get one new key, and private halves cannot be exported', async () => {
  const clock = { now: 0 };
  const transit = new TransitKeys({ now: () => clock.now });
  const [a, b] = await Promise.all([transit.current(), transit.current()]);
  assert.deepEqual(a, b);
  assert.equal(transit.size, 1);
  const { privateKey } = await createTransitPair();
  assert.equal(privateKey.extractable, false);
  await assert.rejects(crypto.subtle.exportKey('pkcs8', privateKey));
});

// ---- 4. Restarts ----

const RESTARTS = [
  ['before the payment', async () => {}],
  ['after the payment, before the review began', async (s, me) => {
    me.pay();
  }],
];

for (const [when, before] of RESTARTS) {
  test(`a restart ${when}: the open tab sends the document again and the review is done once`, async (t) => {
    const s = await start(t);
    const me = await s.customer();
    await me.place();
    await before(s, me);
    await s.boot(); // The process died: memory keys and road keys are gone.
    assert.equal(s.running.store.hasDocument(me.id), false);
    assert.equal(s.running.store.document(me.id), null);
    const waiting = await me.look();
    assert.equal(waiting.needsDocument, true);
    assert.notEqual(waiting.state, 'failed');
    await s.settle();
    assert.notEqual((await me.look()).state, 'failed', 'never called unreadable');
    assert.equal(s.calls.length, 0);

    // The old road key is gone too: the tab wraps for the new one.
    const sent = await me.resend();
    assert.deepEqual([sent.status, sent.body.needsDocument], [200, false]);
    assert.equal((await me.look()).needsDocument, false);
    me.pay();
    await s.settle();
    assert.equal((await me.look()).state, 'done');
    assert.equal(s.calls.length, 1);
    assert.equal(s.running.store.memoryKeys, 0);
  });

  test(`a restart ${when} with the tab closed: the money can go back under the usual rules`, async (t) => {
    const s = await start(t);
    const me = await s.customer();
    await me.place();
    await before(s, me);
    await s.boot();
    me.pay();
    await s.settle();
    const delayed = await me.look();
    assert.equal(delayed.state, 'delayed', 'paid, waiting for a document nobody sends');
    assert.equal(delayed.needsDocument, true);
    assert.equal(delayed.refundableZatoshis, '0', 'not before the usual patience');
    s.clock.now += PATIENCE_MS;
    assert.ok(BigInt((await me.look()).refundableZatoshis) > 0n);
    const refund = await s.request('POST', `/orders/${me.id}/refund`, { password: me.password, address: `utest1${'q'.repeat(60)}` });
    assert.equal(refund.status, 202);
    assert.equal(s.calls.length, 0);
  });
}

test('a restart in the middle of the AI call: the tab sends the document, the same call is asked again and paid once', async (t) => {
  let hang = true;
  const keys = [];
  const s = await start(t, {
    complete: async ({ idempotencyKey }) => {
      keys.push(idempotencyKey);
      if (hang) return new Promise(() => {});
      return { text: REVIEW, model: 'm', chargedCents: 3 };
    },
  });
  const me = await s.customer();
  await me.place();
  me.pay();
  await s.running.worker.poll();
  while (keys.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
  hang = false;
  await s.boot();
  await s.settle();
  assert.equal((await me.look()).state, 'delayed');
  assert.equal(keys.length, 1);
  assert.equal((await me.resend()).status, 200);
  await s.settle();
  assert.equal((await me.look()).state, 'done');
  assert.deepEqual(keys, [`${await callName(me.id, 1)}:1`, `${await callName(me.id, 1)}:1`]);
});

test('a restart in the middle of the AI call with the tab closed leaves a refundable order', async (t) => {
  const s = await start(t, { complete: () => new Promise(() => {}) });
  const me = await s.customer();
  await me.place();
  me.pay();
  await s.running.worker.poll();
  await new Promise((resolve) => setTimeout(resolve, 20));
  await s.boot();
  await s.settle();
  s.clock.now += PATIENCE_MS;
  const order = await me.look();
  assert.deepEqual([order.state, order.needsDocument], ['delayed', true]);
  assert.ok(BigInt(order.refundableZatoshis) > 0n);
});

// ---- 5. A host that wipes its disk ----

test('after a wiped disk the tab brings the order back with its ticket, in the wrapped form', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  await s.boot(s.wiped); // Same ticket secret, an empty disk, new memory keys.
  assert.equal((await s.request('GET', `/orders/${me.id}`)).status, 404);

  // A ticket is for one document, also when it comes wrapped.
  const other = toBase64Url(await seal(me.key, 'document', 'Договор, за который никто не платил.'));
  const { address, zatoshis, createdAt, ticket } = me.created;
  const swapped = await s.request('POST', '/orders', await me.wire({ restore: { address, zatoshis, createdAt, ticket } }, { ...me.sent, document: other }));
  assert.deepEqual([swapped.status, swapped.body.error], [422, 'bad_ticket']);
  // The recording made before the wipe was wrapped for a key that died with the process.
  const old = await s.request('POST', '/orders', { ...me.recorded, restore: { address, zatoshis, createdAt, ticket } });
  assert.deepEqual([old.status, old.body.error], [409, 'transit_key_expired']);

  const back = await me.bringBack();
  assert.equal(back.status, 201);
  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');
});

test('after a restart the ticket also proves the document, where the password is not at hand', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  await s.boot();
  const { address, zatoshis, createdAt, ticket } = me.created;
  const wrongTicket = await me.resend({ restore: { ticket: toBase64Url(new Uint8Array(32)) } });
  assert.deepEqual([wrongTicket.status, wrongTicket.body.error], [403, 'wrong_password']);
  const sent = await me.resend({ restore: { address, zatoshis, createdAt, ticket } });
  assert.equal(sent.status, 200);
  assert.equal(s.running.store.hasDocument(me.id), true);
});

// ---- 6. Forgeries ----

test('forged documents, foreign order ids, flipped bits, garbage keys and oversized documents are refused with a code', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  await s.boot();

  // Somebody else's document, sealed even with the right key, for this order.
  const own = { ...me.sent, document: toBase64Url(await seal(me.key, 'document', 'Другой договор.')) };
  const foreign = await me.resend({ password: me.password }, own);
  assert.deepEqual([foreign.status, foreign.body.error], [422, 'other_document']);
  const stranger = await me.resend({ password: toBase64Url(createOrderKey()).slice(0, 22) });
  assert.deepEqual([stranger.status, stranger.body.error], [403, 'wrong_password']);
  const nobody = await me.resend({});
  assert.deepEqual([nobody.status, nobody.body.error], [403, 'wrong_password']);

  // Wrapped for one order id, sent as another.
  const other = await s.customer();
  const borrowed = await me.wire();
  const asOther = await s.request('POST', '/orders', { ...borrowed, id: other.id, eraseHash: other.sent.eraseHash });
  assert.deepEqual([asOther.status, asOther.body.error], [422, 'bad_transit']);
  const resentAsOther = await s.request('POST', `/orders/${me.id}/document`, { ...(await other.wire()), id: me.id, password: me.password });
  assert.deepEqual([resentAsOther.status, resentAsOther.body.error], [422, 'bad_transit']);

  // One flipped bit anywhere in the outer layer.
  const fresh = await s.customer();
  const good = await fresh.wire();
  for (const position of [0, 13, -1]) {
    const bytes = fromBase64Url(good.wrapped.sealed);
    bytes[(position + bytes.length) % bytes.length] ^= 1;
    const flipped = await s.request('POST', '/orders', { ...good, wrapped: { ...good.wrapped, sealed: toBase64Url(bytes) } });
    assert.deepEqual([flipped.status, flipped.body.error], [422, 'bad_transit'], `bit at ${position}`);
  }

  // Garbage where the browser's key should be.
  const offCurve = new Uint8Array(65).fill(0xff);
  offCurve[0] = 4;
  const compressed = fromBase64Url(good.wrapped.clientKey);
  compressed[0] = 2;
  for (const clientKey of [toBase64Url(offCurve), toBase64Url(compressed), 'A'.repeat(87), '!'.repeat(87), toBase64Url(new Uint8Array(65))]) {
    const garbage = await s.request('POST', '/orders', { ...good, wrapped: { ...good.wrapped, clientKey } });
    assert.equal(garbage.status, 422, clientKey);
  }
  for (const wrapped of [null, [], 'x', 5, {}, { ...good.wrapped, keyId: '../../x' }, { ...good.wrapped, sealed: '<script>' }, { ...good.wrapped, clientKey: 5 }]) {
    const malformed = await s.request('POST', '/orders', { ...good, wrapped });
    assert.deepEqual([malformed.status, malformed.body.error], [422, 'bad_order'], JSON.stringify(wrapped));
  }
  const both = await s.request('POST', '/orders', { ...good, document: fresh.sent.document });
  assert.deepEqual([both.status, both.body.error], [422, 'bad_order']);

  // Too large: the outer layer itself, the document inside a valid outer layer, and the whole body.
  const big = { ...fresh.sent, document: toBase64Url(new Uint8Array(Math.ceil((MAX_SEALED_CHARS * 3) / 4) + 30)) };
  const inside = await fresh.wire({}, big);
  const bigInside = await s.request('POST', '/orders', inside);
  assert.deepEqual([bigInside.status, bigInside.body.error], [422, 'bad_order']);
  const tooLong = await s.request('POST', '/orders', { ...good, wrapped: { ...good.wrapped, sealed: 'A'.repeat(MAX_SEALED_CHARS + 2_000) } });
  assert.ok([413, 422].includes(tooLong.status), String(tooLong.status));
  const huge = await new Promise((resolve) => {
    const sent = httpRequest(`${s.running.base}/orders`, { method: 'POST', agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    sent.on('error', () => resolve(413));
    sent.end('x'.repeat(600_000));
  });
  assert.equal(huge, 413);

  // The server is still up, and the real customer is still served.
  assert.equal((await s.request('GET', '/info')).status, 200);
  assert.equal((await me.resend()).status, 200);
  assert.deepEqual(s.errors, [], 'no failure reached the log');
});

test('a document cannot be sent again for an order that is finished, or that still has it', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  const twice = await me.resend();
  assert.deepEqual([twice.status, twice.body.needsDocument], [200, false], 'nothing to do, nothing changed');
  me.pay();
  await s.settle();
  await s.boot();
  const late = await me.resend();
  assert.deepEqual([late.status, late.body.error], [409, 'not_needed']);
  assert.equal(s.running.store.hasDocument(me.id), false, 'a finished order never gets its document back');
  assert.equal((await s.request('POST', '/orders/AAAAAAAAAAAAAAAAAAAAAA/document', await me.wire({ password: me.password }))).status, 404);
});

// ---- 7. Older pages ----

test('the old form with the document beside nothing still works, also for sending it again', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  const placed = await s.request('POST', '/orders', me.sent);
  assert.equal(placed.status, 201);
  me.created = placed.body;
  await s.boot();
  const again = await s.request('POST', `/orders/${me.id}/document`, { ...me.sent, password: me.password });
  assert.equal(again.status, 200);
  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');
});

test('a document stored by the version before the memory keys gets its layer at start and keeps working', async (t) => {
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  // What the old version left: the inner document as it is, and no fingerprint in the record.
  const folder = join(s.directory, 'orders');
  const record = JSON.parse(readFileSync(join(folder, `${me.id}.json`), 'utf8'));
  delete record.documentHash;
  writeFileSync(join(folder, `${me.id}.json`), JSON.stringify(record));
  writeFileSync(join(folder, `${me.id}.sealed`), me.sent.document);
  await s.boot();
  assert.equal(s.running.store.document(me.id), me.sent.document);
  assert.ok(DocumentVault.isSealed(readFileSync(join(folder, `${me.id}.sealed`), 'utf8')));
  assert.ok(JSON.parse(readFileSync(join(folder, `${me.id}.json`), 'utf8')).documentHash);
  me.pay();
  await s.settle();
  assert.equal((await me.look()).state, 'done');
});

// ---- 8. Our example and its demo payment ----

test('the demo payment of our example works on a wrapped order, and asks for the document after a restart', async (t) => {
  const paid = [];
  const demoPayer = new DemoPayer({ perDay: 10, examples: [EXAMPLE], log: () => {}, pay: async (payment) => paid.push(payment) });
  const s = await start(t, { demoPayer });
  const me = await s.customer(redact(EXAMPLE.trim()).text);
  await me.place();
  const started = await s.request('POST', '/demo-payment', { id: me.id, memo: me.memo });
  assert.equal(started.status, 202);
  await demoPayer.idle();
  assert.equal(paid.length, 1);

  const later = await s.customer(redact(EXAMPLE.trim()).text);
  await later.place();
  await s.boot();
  const refused = await s.request('POST', '/demo-payment', { id: later.id, memo: later.memo });
  assert.deepEqual([refused.status, refused.body.error], [409, 'needs_document']);
});

// ---- The layer on its own ----

test('the outer layer opens only for its order id and the server key it was made for', async () => {
  const server = await createTransitPair();
  const stranger = await createTransitPair();
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const document = toBase64Url(await seal(key, 'document', DOCUMENT));
  const wrapped = await wrapDocument({ orderId: id, transitKey: { id: 'key-of-hour', publicKey: server.publicKey }, document });
  assert.equal(await unwrapDocument({ orderId: id, wrapped, ...server }), document);
  await assert.rejects(unwrapDocument({ orderId: 'B'.repeat(22), wrapped, ...server }), { code: 'bad_transit' });
  await assert.rejects(unwrapDocument({ orderId: id, wrapped: { ...wrapped, keyId: 'other-key-1' }, ...server }), { code: 'bad_transit' });
  await assert.rejects(unwrapDocument({ orderId: id, wrapped, ...stranger }), { code: 'bad_transit' });
  const again = await wrapDocument({ orderId: id, transitKey: { id: 'key-of-hour', publicKey: server.publicKey }, document });
  assert.notEqual(again.clientKey, wrapped.clientKey, 'a new one-time key for every send');
  assert.notEqual(again.sealed, wrapped.sealed);
});

// ---- Failed and refunded orders ----

test('a failed order loses its document and memory key at once, and its money still goes back', async (t) => {
  const s = await start(t, { complete: async () => { throw Object.assign(new Error('no'), { code: 'bad_language' }); } });
  const me = await s.customer();
  await me.place();
  me.pay();
  await s.settle();
  const failed = await me.look();
  assert.equal(failed.state, 'failed');
  assert.equal(failed.needsDocument, false);
  assert.equal(s.running.store.memoryKeys, 0);
  assert.equal(s.running.store.document(me.id), null);
  assert.ok(!Object.keys(s.disk()).some((name) => name.endsWith('.sealed')));
  assert.ok(BigInt(failed.refundableZatoshis) > 0n);
  const refund = await s.request('POST', `/orders/${me.id}/refund`, { password: me.password, address: `utest1${'q'.repeat(60)}` });
  assert.equal(refund.status, 202);
  assert.equal((await me.look()).state, 'refund');
});

test('a refund keeps the document only while the money is on its way, and erases it once it is decided', async (t) => {
  const outcome = 'sent';
  const s = await start(t);
  const me = await s.customer();
  await me.place();
  me.pay({ zatoshis: PRICE - 1_000n }); // Underpaid: refundable at once.
  await s.settle();
  assert.equal((await me.look()).state, 'underpaid');
  assert.equal(s.running.store.memoryKeys, 1);
  const refund = await s.request('POST', `/orders/${me.id}/refund`, { password: me.password, address: `utest1${'q'.repeat(60)}` });
  assert.equal(refund.status, 202);
  await s.running.refunder.idle();
  assert.equal((await me.look()).refund.status, outcome);
  assert.equal(s.running.store.memoryKeys, 0, 'gone once the money went back');
  assert.equal(s.running.store.document(me.id), null);
  assert.ok(!Object.keys(s.disk()).some((name) => name.endsWith('.sealed')));
  const late = await me.resend();
  assert.deepEqual([late.status, late.body.error], [409, 'not_needed'], 'a refunded order takes no document back');
});
