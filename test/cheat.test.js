// "Try to cheat us" must tell the truth in both directions: every attack fails on our
// real server, and a server that gives in is caught.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createApp } from '../src/server/app.js';
import { DemoPayer } from '../src/server/demo-payer.js';
import { OrderStore } from '../src/server/orders.js';
import { TEXTS } from '../public/i18n.js';
import { placeTrial, tryToCheat } from '../src/shared/cheat.js';

const CONTRACT = readFileSync(new URL('../samples/rental-en.txt', import.meta.url), 'utf8').trim();
const ATTACKS = [
  'keyInRequest', 'otherKey', 'forgedContract', 'memoOpensRecording', 'freeAnswer', 'whichPayment',
  'deleteByStranger', 'sameOrderTwice', 'payForMine', 'erased',
];

// A real HTTP server with real files. Only the wallet is missing.
async function serve(t) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-cheat-'));
  const store = new OrderStore(directory);
  const paid = [];
  let addresses = 0;
  const app = createApp({
    plainUploads: true,
    store,
    wallet: { newAddress: async () => `address-${(addresses += 1)}` },
    network: 'test',
    price: { quote: async () => ({ tenge: 500, zatoshis: 157_000n, usdPerZec: 686 }) },
    folders: {},
    demoPayer: new DemoPayer({ perDay: 10, pay: async (payment) => paid.push(payment), examples: [CONTRACT] }),
  });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    app.closeAllConnections();
    app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const request = async (method, path, { body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}/api${path}`, { method, body: body && JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { request, store, paid };
}

const attack = (request, fields) => tryToCheat({ request, contract: CONTRACT, language: 'en', demoPayment: true, ...fields });
const broken = (results) => results.filter(({ held }) => !held).map(({ id }) => id);

test('every attack fails on the real server, and nothing is left behind or paid', async (t) => {
  const { request, store, paid } = await serve(t);
  const seen = [];
  const results = await attack(request, { onResult: ({ id }) => seen.push(id) });
  assert.deepEqual(results.map(({ id }) => id), ATTACKS);
  assert.deepEqual(seen, ATTACKS, 'each result is shown as soon as it is known');
  assert.deepEqual(broken(results), []);
  assert.equal(store.size, 0);
  assert.equal(paid.length, 0);
  for (let i = 0; i < 8; i += 1) assert.deepEqual(broken(await attack(request)), [], `attack ${i + 2} of one visitor`);
});

test('a server that gives in is caught', async (t) => {
  const { request } = await serve(t);
  const dishonest = {
    // A server that offers no key for the road gets the inner layer only, and the memo opens a recording of it.
    memoOpensRecording: (method, path, reply) => (path === '/info' ? { ...reply, body: { ...reply.body, transitKey: undefined } } : reply),
    freeAnswer: (method, path, reply) => (method === 'GET' && reply.status === 200 ? { ...reply, body: { ...reply.body, answer: 'x' } } : reply),
    whichPayment: (method, path, reply) => (method === 'GET' && reply.status === 200 ? { ...reply, body: { ...reply.body, txids: ['t'] } } : reply),
    sameOrderTwice: (method, path, reply) => (reply.status === 409 ? { status: 201, body: {} } : reply),
    payForMine: (method, path, reply) => (path === '/demo-payment' ? { status: 202, body: { demo: 'sending' } } : reply),
    erased: (method, path, reply) => (reply.status === 404 ? { status: 200, body: { state: 'waiting' } } : reply),
  };
  for (const [id, change] of Object.entries(dishonest)) {
    const results = await attack(async (method, path, options) => change(method, path, await request(method, path, options)));
    assert.deepEqual(broken(results), [id]);
  }
  const careless = await attack(async (method, path, options) => {
    const reply = await request(method, path, options);
    return method === 'DELETE' && reply.status === 403 ? { status: 200, body: { state: 'deleted' } } : reply;
  });
  assert.deepEqual(broken(careless), ['deleteByStranger']);
});

test('the trial order is erased even when the connection breaks in the middle', async (t) => {
  const { request } = await serve(t);
  let id = null;
  await assert.rejects(attack(async (method, path, options) => {
    if (method === 'POST' && path === '/orders') {
      if (id) throw new Error('connection lost');
      id = options.body.id;
    }
    return request(method, path, options);
  }), /connection lost/);
  assert.equal((await request('GET', `/orders/${id}`)).status, 404);
});

test('a server that takes no orders is reported, not called safe', async () => {
  await assert.rejects(attack(async () => ({ status: 429, body: { error: 'too_many_orders' } })), { code: 'too_many_orders' });
});

test('every attack has a name in all three languages', () => {
  for (const language of ['ru', 'kk', 'en']) {
    const named = Object.keys(TEXTS[language]).filter((key) => key.startsWith('cheat_')).map((key) => key.slice(6));
    assert.deepEqual(named.sort(), [...ATTACKS].sort(), language);
  }
});

test('every verdict comes with the request and the answer, word for word', async (t) => {
  const { request } = await serve(t);
  const wire = [];
  const results = await attack(async (method, path, options) => {
    const reply = await request(method, path, options);
    wire.push({ method, path, status: reply.status, body: reply.body });
    return reply;
  });
  const proofOf = (id) => results.find((result) => result.id === id).proof;
  const text = (id) => proofOf(id).map((line) => line.text).join('\n');
  for (const { id, proof } of results) assert.ok(proof.length >= 2, `${id} shows what was done and what came back`);
  assert.match(text('deleteByStranger'), /^DELETE \/api\/orders\/[\w-]{22}\n\{"password":/);
  assert.match(text('deleteByStranger'), /HTTP 403\n\{"error":"wrong_password"\}/);
  assert.match(text('sameOrderTwice'), /HTTP 409\n\{"error":"replayed"\}/);
  assert.match(text('payForMine'), /"error":"not_the_example"/);
  assert.match(text('freeAnswer'), /"answer":null/);
  assert.match(text('erased'), /HTTP 200[\s\S]*HTTP 404/);
  for (const id of ['otherKey', 'forgedContract', 'memoOpensRecording']) {
    assert.match(text(id), /→ OperationError/, id);
    assert.match(proofOf(id).find((line) => line.kind === 'control').text, /rightKey\) → "/, 'the right key opens it, or the attack would prove nothing');
  }
  // What is shown is what the server said, not a text of ours.
  assert.ok(wire.some(({ method, status, body }) => method === 'DELETE' && status === 403 && text('deleteByStranger').includes(JSON.stringify(body))));
});

test('a trial order for the visitor can be deleted only with its own password', async (t) => {
  const { request, store } = await serve(t);
  const trial = await placeTrial({ request, contract: CONTRACT, language: 'en' });
  assert.equal(store.size, 1);
  for (const password of ['', '1234', 'password', trial.id, undefined]) {
    assert.equal((await request('DELETE', trial.path, { body: { password } })).status, 403, String(password));
  }
  assert.equal((await request('GET', trial.path)).body.answer, null);
  assert.equal((await request('DELETE', trial.path, { body: { password: trial.password } })).status, 200);
  assert.equal(store.size, 0);
});
