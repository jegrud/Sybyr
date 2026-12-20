import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { register, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { TEXTS } from '../public/i18n.js';
import { MODELS } from '../src/server/analyze.js';
import { createApp } from '../src/server/app.js';
import { BackupAiClient, createBackupAi } from '../src/server/backup-ai.js';
import { OrderStore } from '../src/server/orders.js';
import { createRecordedReviews, RECORDED_ON } from '../src/server/recorded.js';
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
  unseal,
} from '../src/shared/envelope.js';
// The addresses in these tests are invented, so only their form is looked at.
import { isShieldedAddress as looksShielded } from '../src/shared/zip321.js';

function resolveBrowserImport(specifier, context, nextResolve) {
  if (context.parentURL?.includes('/public/')) {
    if (specifier.startsWith('./shared/')) {
      return nextResolve(new URL(`../src/shared/${specifier.slice('./shared/'.length)}`, context.parentURL).href, context);
    }
    if (specifier === './vendor/qrcode.mjs') {
      return nextResolve(new URL('../node_modules/qrcode-generator/dist/qrcode.mjs', context.parentURL).href, context);
    }
  }
  return nextResolve(specifier, context);
}

if (typeof registerHooks === 'function') {
  registerHooks({ resolve: resolveBrowserImport });
} else {
  const loader = `export async function resolve(s, c, n) {
    if (c.parentURL?.includes('/public/')) {
      if (s.startsWith('./shared/')) return n(new URL('../src/shared/' + s.slice(9), c.parentURL).href, c);
      if (s === './vendor/qrcode.mjs') return n(new URL('../node_modules/qrcode-generator/dist/qrcode.mjs', c.parentURL).href, c);
    }
    return n(s, c);
  }`;
  register(`data:text/javascript,${encodeURIComponent(loader)}`);
}

const SECRET_KEY = 'sk-backup-super-secret-99999';
const DOCUMENT = '2.2. Депозит 500 000 тенге не возвращается ни при каких обстоятельствах.';
const VALID_REVIEW = JSON.stringify({
  is_contract: true,
  document_type: 'Аренда квартиры',
  summary: 'Договор невыгоден арендатору.',
  findings: [
    {
      severity: 'high',
      quote: 'не возвращается ни при каких обстоятельствах',
      problem: 'Вы потеряете 500 000 тенге.',
      suggestion: 'Вернуть депозит при выезде.',
    },
  ],
  missing: ['Нет акта приёма-передачи.'],
});

const chatReply = (content, model = 'backup-gpt-4o') =>
  new Response(JSON.stringify({ model, choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

const eraseHashOf = async (orderKey) => fingerprint(await deriveErasePassword(orderKey));

async function startServer(t, { complete, backup = null, recorded, retryMs = 5, refunder = null } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'sybyr-backup-'));
  let payments = [];
  let addresses = 0;
  let now = Date.parse('2026-12-20T12:00:00.000Z');
  const logs = [];
  const wallet = {
    newAddress: async () => `utest1addr${++addresses}${'q'.repeat(40)}`,
    receivedSince: async () => ({ payments, cursor: 'tip' }),
  };
  const store = new OrderStore(directory);
  const worker = new Worker({
    store,
    wallet,
    client: { complete },
    backup,
    minConfirmations: 1,
    retryMs,
    log: (line) => logs.push(String(line)),
    now: () => now,
    recorded,
  });
  const activeRefunder =
    refunder ??
    new Refunder({ isAddress: looksShielded,
      store,
      network: 'test',
      perDay: 10,
      now: () => now,
      pay: async () => 'refund-tx',
    });
  const app = createApp({
    plainUploads: true,
    store,
    wallet,
    network: 'test',
    refunder: activeRefunder,
    aiProblem: () => worker.aiProblem,
    aiCheckedAt: () => worker.aiCheckedAt,
    backupAi: () => (backup?.available ? backup.info : null),
    now: () => now,
    price: { quote: async () => ({ tenge: 500, zatoshis: 157_000n, tengePerZec: 319_649, usdPerZec: 686 }) },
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
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const placeAndPay = async (text = DOCUMENT, { permitted = true } = {}) => {
    const orderKey = createOrderKey();
    const id = await deriveOrderId(orderKey);
    const document = toBase64Url(await seal(orderKey, 'document', text));
    const eraseHash = await eraseHashOf(orderKey);
    const created = (await request('POST', '/api/orders', { id, document, language: 'ru', eraseHash, ...(permitted && { backup: true }) })).body;
    payments = [
      ...payments,
      {
        id: `tx-${payments.length + 1}:0`,
        txid: `tx-${payments.length + 1}`,
        address: created.address,
        zatoshis: BigInt(created.zatoshis),
        confirmations: 1,
        memo: buildMemo(orderKey),
      },
    ];
    await worker.poll();
    const look = async () => (await request('GET', `/api/orders/${id}`)).body;
    const readReview = async () => JSON.parse(await unseal(orderKey, 'answer', fromBase64Url((await look()).answer)));
    return { id, orderKey, created, look, readReview };
  };
  const settle = async (id, states) => {
    for (let i = 0; i < 400; i += 1) {
      if (states.includes(store.get(id)?.state)) return store.get(id);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`Order ${id} stayed in ${store.get(id)?.state}`);
  };
  return {
    store,
    worker,
    logs,
    request,
    placeAndPay,
    settle,
    refunder: activeRefunder,
    advance: (ms) => {
      now += ms;
    },
  };
}

test('backup AI is off by default without BACKUP_AI_KEY and rejects insecure or malformed settings', () => {
  assert.equal(createBackupAi({}), null);
  assert.equal(createBackupAi({ BACKUP_AI_URL: 'https://api.example.com/v1', BACKUP_AI_MODEL: 'm', BACKUP_AI_KEY: '   ' }), null);

  const base = { BACKUP_AI_KEY: SECRET_KEY, BACKUP_AI_MODEL: 'gpt-x', BACKUP_AI_NAME: 'Acme' };
  for (const url of ['http://api.example.com/v1', 'ftp://api.example.com/v1', 'not a url', 'https://user:pass@api.example.com/v1']) {
    assert.throws(() => createBackupAi({ ...base, BACKUP_AI_URL: url }), /https|credentials/);
  }
  assert.throws(() => createBackupAi({ BACKUP_AI_KEY: SECRET_KEY, BACKUP_AI_URL: 'https://api.example.com/v1' }), /BACKUP_AI_MODEL/);
  for (const perDay of ['0', '-5', '2.5', 'many']) {
    assert.throws(() => createBackupAi({ ...base, BACKUP_AI_URL: 'https://api.example.com/v1', BACKUP_AI_PER_DAY: perDay }), /BACKUP_AI_PER_DAY/);
  }

  // Normalizes both base URL and full chat/completions URL, and falls back to hostname when name is omitted.
  const endpoints = [];
  const fakeFetch = async (url) => {
    endpoints.push(url);
    return chatReply(VALID_REVIEW);
  };
  const fromBase = createBackupAi(
    { BACKUP_AI_KEY: SECRET_KEY, BACKUP_AI_URL: 'https://api.example.com/v1/', BACKUP_AI_MODEL: 'm1' },
    { fetch: fakeFetch },
  );
  const fromFull = createBackupAi(
    { BACKUP_AI_KEY: SECRET_KEY, BACKUP_AI_URL: 'https://api.example.com/v1/chat/completions', BACKUP_AI_MODEL: 'm2', BACKUP_AI_NAME: 'Acme AI' },
    { fetch: fakeFetch },
  );
  assert.deepEqual(fromBase.info, { name: 'api.example.com', model: 'm1' });
  assert.deepEqual(fromFull.info, { name: 'Acme AI', model: 'm2' });
  return Promise.all([
    fromBase.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    fromFull.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
  ]).then(() => {
    assert.deepEqual(endpoints, ['https://api.example.com/v1/chat/completions', 'https://api.example.com/v1/chat/completions']);
  });
});

test('backup AI activates only after every Overpay model refuses without charging, and Overpay always goes first', async (t) => {
  const overpayCalls = [];
  const backupCalls = [];
  let mode = 'overpay_second_ok';

  const backup = new BackupAiClient({
    url: 'https://api.backup.example/v1',
    key: SECRET_KEY,
    model: 'backup-model',
    name: 'Acme AI',
    fetch: async (_url, init) => {
      backupCalls.push(JSON.parse(init.body));
      return chatReply(VALID_REVIEW, 'backup-model');
    },
  });

  const s = await startServer(t, {
    backup,
    complete: async (call) => {
      overpayCalls.push(call.model);
      if (mode === 'overpay_second_ok') {
        if (call.model === MODELS[0]) throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
        return { text: VALID_REVIEW, model: call.model, chargedCents: 2.5 };
      }
      if (mode === 'all_refused') {
        throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
      }
      if (mode === 'unfinished') {
        throw Object.assign(new Error('slow'), { code: 'timeout', unfinished: true });
      }
      if (mode === 'paid_then_down') {
        if (overpayCalls.length === 1) return { text: 'not json', model: call.model, chargedCents: 2 };
        throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
      }
      throw Object.assign(new Error('no credits'), { code: 'insufficient_credits' });
    },
  });

  // 1. Overpay model 1 answers -> backup is NEVER called.
  const first = await s.placeAndPay();
  await s.worker.idle();
  const firstReview = await first.readReview();
  assert.equal(firstReview.provider, 'Overpay');
  assert.equal(firstReview.costCents, 2.5);
  assert.equal(backupCalls.length, 0);
  assert.equal(s.store.stats.completed, 1);

  // 2. Overpay call is unfinished -> waits for Overpay, backup is NOT called.
  mode = 'unfinished';
  const waiting = await s.placeAndPay();
  await s.settle(waiting.id, ['delayed']);
  assert.equal(backupCalls.length, 0);
  s.store.remove(waiting.id);

  // 3. First attempt already cost money (bad_answer), second refuses -> backup is NOT called.
  overpayCalls.length = 0;
  mode = 'paid_then_down';
  const paidThenDown = await s.placeAndPay();
  await s.settle(paidThenDown.id, ['delayed']);
  assert.equal(backupCalls.length, 0);
  s.store.remove(paidThenDown.id);

  // 4. Every Overpay model refuses cleanly at 0 cost -> backup answers honestly, not counted in Overpay totals.
  overpayCalls.length = 0;
  mode = 'all_refused';
  const viaBackup = await s.placeAndPay();
  await s.worker.idle();
  assert.deepEqual(overpayCalls, MODELS, 'all Overpay models were tried first');
  assert.equal(backupCalls.length, 1);
  const review = await viaBackup.readReview();
  assert.equal(review.provider, 'Acme AI');
  assert.equal(review.model, 'backup-model');
  assert.equal(review.costCents, null);
  assert.equal(review.findings.length, 1);
  assert.equal(s.store.stats.completed, 1, 'backup reviews are not counted as bought from Overpay');
  assert.equal((await s.request('GET', '/api/info')).body.aiDown, true, 'Overpay is still reported down');
});

test('daily limit caps backup calls and reopens after 24 hours', async () => {
  let now = Date.parse('2026-12-20T12:00:00.000Z');
  let fetched = 0;
  const client = new BackupAiClient({
    url: 'https://api.backup.example/v1',
    key: SECRET_KEY,
    model: 'backup-m',
    name: 'Acme AI',
    perDay: 2,
    now: () => now,
    fetch: async () => {
      fetched += 1;
      return chatReply(VALID_REVIEW);
    },
  });

  assert.equal(client.available, true);
  await client.complete({ messages: [{ role: 'user', content: '1' }], maxTokens: 50 });
  await client.complete({ messages: [{ role: 'user', content: '2' }], maxTokens: 50 });
  assert.equal(client.available, false);
  await assert.rejects(
    client.complete({ messages: [{ role: 'user', content: '3' }], maxTokens: 50 }),
    { code: 'backup_limit_reached' },
  );
  assert.equal(fetched, 2, 'refused before calling fetch');

  now += 24 * 60 * 60 * 1000 + 1;
  assert.equal(client.available, true);
  await client.complete({ messages: [{ role: 'user', content: '4' }], maxTokens: 50 });
  assert.equal(fetched, 3);
});

test('backup answers pass quote checks, and timeouts, garbage, 401, 429, 5xx leave the order waiting and refundable', async (t) => {
  // 1. Invented quote is dropped while a real quote stays.
  const mixed = JSON.stringify({
    is_contract: true,
    document_type: 'Аренда',
    summary: 'Есть риск.',
    findings: [
      {
        severity: 'high',
        quote: 'этой фразы нет в договоре вообще',
        problem: 'Выдумка.',
        suggestion: 'Удалить.',
      },
      {
        severity: 'medium',
        quote: 'Депозит 500 000 тенге не возвращается',
        problem: 'Потеря депозита.',
        suggestion: 'Вернуть.',
      },
    ],
    missing: [],
  });

  const responses = [
    () => chatReply(mixed, 'backup-m'),
    () => Promise.reject(Object.assign(new Error(`timeout with ${SECRET_KEY}`), { name: 'TimeoutError' })),
    () => new Response('<<<not json>>>', { status: 200 }),
    () => new Response(JSON.stringify({ error: `bad key ${SECRET_KEY}` }), { status: 401 }),
    () => new Response(JSON.stringify({ error: 'slow down' }), { status: 429 }),
    () => new Response('bad gateway', { status: 502 }),
    // All quotes invented -> bad_answer.
    () =>
      chatReply(
        JSON.stringify({
          is_contract: true,
          document_type: 'Аренда',
          summary: 'Ок.',
          findings: [{ severity: 'high', quote: 'выдуманная цитата для проверки', problem: 'x', suggestion: 'y' }],
          missing: [],
        }),
      ),
  ];

  const backup = new BackupAiClient({
    url: 'https://api.backup.example/v1',
    key: SECRET_KEY,
    model: 'backup-m',
    name: 'Acme AI',
    fetch: async () => (responses.shift() ?? (() => new Response('down', { status: 503 })))(),
  });
  let overpayDown = true;
  const s = await startServer(t, {
    backup,
    retryMs: 250,
    complete: async () => {
      if (overpayDown) throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
      return { text: VALID_REVIEW, model: 'overpay-sonnet', chargedCents: 2 };
    },
  });

  const filtered = await s.placeAndPay();
  await s.worker.idle();
  const rev = await filtered.readReview();
  assert.equal(rev.findings.length, 1);
  assert.equal(rev.droppedFindings, 1);
  assert.equal(rev.provider, 'Acme AI');

  // Every failure mode (timeout, garbage JSON, 401, 429, 502, invented-only quotes) keeps server up,
  // order delayed (refundable after PATIENCE_MS), and Overpay still marked down.
  for (let i = 0; i < 6; i += 1) {
    const order = await s.placeAndPay(`${DOCUMENT}\n#${i}`);
    const state = await s.settle(order.id, ['delayed']);
    assert.equal(state.state, 'delayed');
    assert.equal(s.worker.aiDown, true, 'Overpay stays down after backup failure');
    s.advance(PATIENCE_MS + 1);
    assert.ok(s.refunder.quote(s.store.get(order.id)) > 0n, 'customer can refund a delayed order');
    s.store.remove(order.id);
  }

  // Secret key must never appear anywhere in logs.
  assert.equal(s.logs.join('\n').includes(SECRET_KEY), false);

  // When Overpay comes back, a waiting order finishes via Overpay.
  const recovering = await s.placeAndPay(`${DOCUMENT}\n#recover`);
  await s.settle(recovering.id, ['delayed']);
  overpayDown = false;
  await s.settle(recovering.id, ['done']);
  await s.worker.idle();
  const recoveredReview = await recovering.readReview();
  assert.equal(recoveredReview.provider, 'Overpay');
  assert.equal(recoveredReview.model, 'overpay-sonnet');
});

test('example contract follows exact order: Overpay -> backup -> recorded December 19 review', async (t) => {
  const saved = { ...JSON.parse(VALID_REVIEW), isContract: true, documentType: 'Аренда', model: 'recorded-m', costCents: 2.2 };
  let backupDown = false;
  const backup = new BackupAiClient({
    url: 'https://api.backup.example/v1',
    key: SECRET_KEY,
    model: 'backup-m',
    name: 'Acme AI',
    fetch: async () => {
      if (backupDown) return new Response('down', { status: 503 });
      return chatReply(VALID_REVIEW, 'backup-m');
    },
  });
  const s = await startServer(t, {
    backup,
    recorded: createRecordedReviews([[DOCUMENT, saved]]),
    complete: async () => {
      throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
    },
  });

  // Overpay down, backup up -> example uses live backup (NOT December 19 recorded review).
  const first = await s.placeAndPay(DOCUMENT);
  await s.worker.idle();
  const fromBackup = await first.readReview();
  assert.equal(fromBackup.provider, 'Acme AI');
  assert.equal(fromBackup.recorded, undefined);
  assert.equal(fromBackup.costCents, null);

  // Overpay down AND backup down -> example falls back to recorded December 19 review.
  backupDown = true;
  const second = await s.placeAndPay(DOCUMENT);
  await s.worker.idle();
  const fromRecorded = await second.readReview();
  assert.equal(fromRecorded.recorded, RECORDED_ON);
  assert.equal(fromRecorded.model, 'recorded-m');
});

test('key never leaks in errors, logs, or /api/info, and /api/info exposes aiCheckedAt and backupAi', async (t) => {
  const backup = new BackupAiClient({
    url: 'https://api.backup.example/v1',
    key: SECRET_KEY,
    model: 'backup-m',
    name: 'Acme AI',
    perDay: 1,
    fetch: async () => new Response(`unauthorized: ${SECRET_KEY}`, { status: 401 }),
  });

  // Direct client error and serialization must never expose the key.
  assert.equal(JSON.stringify(backup).includes(SECRET_KEY), false);
  assert.equal(JSON.stringify(backup.info).includes(SECRET_KEY), false);
  await assert.rejects(
    () => backup.complete({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    (err) => {
      assert.equal(err.code, 'backup_auth_failed');
      assert.equal(String(err.message).includes(SECRET_KEY), false);
      assert.equal(String(err.stack).includes(SECRET_KEY), false);
      assert.equal(JSON.stringify(err).includes(SECRET_KEY), false);
      return true;
    },
  );

  // Now test fresh backup client wired into /api/info.
  const freshBackup = new BackupAiClient({
    url: 'https://api.backup.example/v1',
    key: SECRET_KEY,
    model: 'backup-m',
    name: 'Acme AI',
    fetch: async () => new Response(`err ${SECRET_KEY}`, { status: 500 }),
  });
  const s = await startServer(t, {
    backup: freshBackup,
    complete: async () => {
      throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
    },
  });

  const before = (await s.request('GET', '/api/info')).body;
  assert.equal(before.aiCheckedAt, null);
  assert.deepEqual(before.backupAi, { name: 'Acme AI', model: 'backup-m' });
  assert.equal(JSON.stringify(before).includes(SECRET_KEY), false);
  assert.equal(JSON.stringify(before).includes('api.backup.example'), false);

  await s.worker.checkAi();
  const after = (await s.request('GET', '/api/info')).body;
  assert.equal(after.aiDown, true);
  assert.equal(after.aiCheckedAt, '2026-12-20T12:00:00.000Z');
  assert.equal(JSON.stringify(after).includes(SECRET_KEY), false);

  // Without backup configured, /api/info returns backupAi: null.
  const plain = await startServer(t, {
    complete: async () => ({ text: VALID_REVIEW, model: 'm', chargedCents: 2 }),
  });
  assert.equal((await plain.request('GET', '/api/info')).body.backupAi, null);
});

test('page shows honest backup notices before payment, on review, in receipt, and across RU/KK/EN', async (t) => {
  const HTML = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const createElement = (tag) => {
    const listeners = new Map();
    const attributes = new Map();
    const classes = new Set();
    const children = [];
    const node = {
      tagName: tag.toUpperCase(),
      id: '',
      type: '',
      value: '',
      placeholder: '',
      title: '',
      href: '',
      hidden: false,
      disabled: false,
      open: false,
      checked: false,
      files: [],
      dataset: {},
      children,
      classList: {
        toggle: (name, force) => {
          if (force === undefined ? !classes.has(name) : force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      get className() {
        return [...classes].join(' ');
      },
      set className(value) {
        classes.clear();
        for (const name of String(value).split(/\s+/).filter(Boolean)) classes.add(name);
      },
      get textContent() {
        return children.map((child) => (typeof child === 'string' ? child : child.textContent)).join('');
      },
      set textContent(value) {
        children.length = 0;
        if (value !== '' && value !== null && value !== undefined) children.push(String(value));
      },
      append(...items) {
        for (const item of items) children.push(item);
      },
      replaceChildren(...items) {
        children.length = 0;
        node.append(...items);
      },
      setAttribute(name, value) {
        attributes.set(name, String(value));
      },
      getAttribute(name) {
        return attributes.get(name) ?? null;
      },
      removeAttribute(name) {
        attributes.delete(name);
      },
      addEventListener(event, handler) {
        const list = listeners.get(event) ?? [];
        list.push(handler);
        listeners.set(event, list);
      },
      async dispatch(event, payload = {}) {
        for (const handler of listeners.get(event) ?? []) await handler({ target: node, preventDefault() {}, ...payload });
      },
      click() {
        return node.dispatch('click');
      },
      querySelector(selector) {
        if (selector === 'h2') return children.find((child) => child?.tagName === 'H2') ?? createElement('h2');
        return null;
      },
      focus() {},
      scrollIntoView() {},
      contains() {
        return false;
      },
    };
    return node;
  };

  const elements = new Map();
  const byAttr = { i18n: [], i18nLabel: [], language: [] };
  for (const [, tag, raw] of HTML.matchAll(/<([a-z0-9]+)\b([^>]*)>/gi)) {
    const attr = (name) => new RegExp(`${name}="([^"]*)"`).exec(raw)?.[1] ?? null;
    const id = attr('id');
    const i18n = attr('data-i18n');
    const i18nLabel = attr('data-i18n-label');
    const lang = attr('data-language');
    if (!id && !i18n && !i18nLabel && !lang) continue;
    const node = createElement(tag);
    if (id) {
      node.id = id;
      elements.set(id, node);
    }
    if (/\bhidden\b/.test(raw)) node.hidden = true;
    if (i18n) {
      node.dataset.i18n = i18n;
      byAttr.i18n.push(node);
    }
    if (i18nLabel) {
      node.dataset.i18nLabel = i18nLabel;
      byAttr.i18nLabel.push(node);
    }
    if (lang) {
      node.dataset.language = lang;
      byAttr.language.push(node);
    }
  }

  const storage = new Map();
  const downloads = [];
  const savedGlobals = new Map();
  const scheduled = new Set();
  const setGlobal = (name, value) => {
    savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };
  const NATIVE_SET_TIMEOUT = globalThis.setTimeout;
  const NATIVE_CLEAR_TIMEOUT = globalThis.clearTimeout;
  const NATIVE_URL = globalThis.URL;
  let loading = 0;

  const orderKey = createOrderKey();
  const orderId = await deriveOrderId(orderKey);
  const backupReview = {
    isContract: true,
    documentType: 'Аренда квартиры',
    summary: 'Есть опасные пункты.',
    findings: [],
    missing: [],
    model: 'gpt-backup-4',
    provider: 'Acme AI',
    costCents: null,
  };
  const sealedAnswer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify(backupReview)));
  let orderState = 'waiting';

  const infoPayload = {
    network: 'test',
    temporary: true,
    simulated: false,
    demoPayment: false,
    refunds: true,
    aiDown: true,
    aiProblem: 'upstream_unavailable',
    aiCheckedAt: '2026-12-20T12:00:00.000Z',
    backupAi: { name: 'Acme AI', model: 'gpt-backup-4' },
    tenge: 500,
    zatoshis: '160000',
    priceCents: 108,
    maxDocumentChars: 60_000,
    stats: { completed: 0, earnedCents: 0, spentCents: 0, onChain: 3 },
    funding: { enabled: false, simulated: true, creditCents: 1000, topUps: 0, toppedUpCents: 0 },
  };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  setGlobal('document', {
    documentElement: { lang: 'ru' },
    title: '',
    getElementById: (id) => elements.get(id),
    querySelectorAll: (sel) =>
      sel === '[data-i18n]' ? byAttr.i18n : sel === '[data-i18n-label]' ? byAttr.i18nLabel : sel === '[data-language]' ? byAttr.language : [],
    createElement: (tag) => {
      const node = createElement(tag);
      if (tag === 'a') {
        node.click = () => downloads.push({ href: node.href, download: node.download });
      }
      return node;
    },
    createElementNS: (_, tag) => createElement(tag),
  });
  setGlobal('sessionStorage', {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  });
  setGlobal('navigator', { languages: ['ru'], clipboard: { writeText: async () => {} } });
  setGlobal('location', { search: '', hash: '', pathname: '/', href: 'https://sybyr.onrender.com/' });
  setGlobal('isSecureContext', true);
  setGlobal('addEventListener', () => {});
  setGlobal('setInterval', () => 0);
  setGlobal('getSelection', () => ({ rangeCount: 0, toString: () => '' }));
  setGlobal('print', () => {});
  setGlobal('matchMedia', () => ({ matches: true }));
  const { subtle, ...cryptoRest } = {
    subtle: crypto.subtle,
    getRandomValues: crypto.getRandomValues.bind(crypto),
    randomUUID: crypto.randomUUID.bind(crypto),
  };
  setGlobal('crypto', {
    ...cryptoRest,
    subtle: new Proxy(subtle, {
      get: (target, name) => async (...values) => {
        loading += 1;
        try {
          return await target[name](...values);
        } finally {
          loading -= 1;
        }
      },
    }),
  });
  const blobs = new Map();
  let blobId = 0;
  class FakeURL extends NATIVE_URL {
    static createObjectURL(blob) {
      const url = `blob:test/${++blobId}`;
      blobs.set(url, blob);
      return url;
    }
    static revokeObjectURL() {}
  }
  setGlobal('URL', FakeURL);
  setGlobal('setTimeout', (fn, ms) => {
    const id = NATIVE_SET_TIMEOUT(() => {
      scheduled.delete(id);
      fn();
    }, Math.min(ms, 20));
    scheduled.add(id);
    return id;
  });
  setGlobal('clearTimeout', (id) => {
    scheduled.delete(id);
    NATIVE_CLEAR_TIMEOUT(id);
  });
  setGlobal('fetch', async (url) => {
    loading += 1;
    try {
      if (url === '/api/info') return json(200, infoPayload);
      if (url === `/api/orders/${orderId}`) {
        return json(200, {
          state: orderState,
          answer: orderState === 'done' ? sealedAnswer : null,
          zatoshis: '160000',
          receivedZatoshis: orderState === 'done' ? '160000' : '0',
          txids: orderState === 'done' ? ['a'.repeat(64)] : [],
          block: orderState === 'done' ? 4765777 : null,
          times: { created: 1000, paid: 2000, answered: 3000 },
        });
      }
      return json(404, { error: 'not_found' });
    } finally {
      loading -= 1;
    }
  });

  t.after(async () => {
    for (const id of scheduled) NATIVE_CLEAR_TIMEOUT(id);
    scheduled.clear();
    for (let i = 0, quiet = 0; i < 100 && quiet < 5; i += 1) {
      quiet = loading > 0 ? 0 : quiet + 1;
      await new Promise((r) => NATIVE_SET_TIMEOUT(r, 2));
    }
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  await import('../public/app.js?case=backup-ai-ui');
  const wait = async (cond, label) => {
    for (let i = 0; i < 200; i += 1) {
      if (cond()) return;
      await new Promise((r) => NATIVE_SET_TIMEOUT(r, 10));
    }
    throw new Error(`Timed out waiting for ${label}`);
  };

  // Step 1: outage banner is replaced by honest backup notice, and "Who sees what" names Acme AI.
  await wait(() => !elements.get('ai-down').hidden, 'backup banner on step 1');
  assert.ok(elements.get('ai-down-text').textContent.includes('Acme AI'));
  assert.ok(elements.get('ai-down-text').textContent.includes('gpt-backup-4'));
  assert.equal(elements.get('ai-down-example').hidden, true);
  assert.equal(elements.get('see-example').hidden, false);
  assert.ok(elements.get('sees-model-text').textContent.includes('Acme AI'));

  // Open the order by memo while waiting for payment (Step 3) -> still warns about Acme AI BEFORE paying!
  elements.get('recover-memo').value = buildMemo(orderKey);
  await elements.get('recover-open').click();
  await wait(() => !elements.get('step-pay').hidden, 'step 3 waiting');
  assert.equal(elements.get('ai-down').hidden, false, 'backup provider disclosed on payment step before paying');
  assert.ok(elements.get('ai-down-text').textContent.includes('Acme AI'));

  // Order finishes via backup AI -> honest note on review & receipt, Overpay cost hidden.
  orderState = 'done';
  await wait(() => !elements.get('step-result').hidden, 'step 4 backup review');
  assert.equal(elements.get('ai-down').hidden, true);
  assert.equal(elements.get('backup-provider-note').hidden, false);
  assert.ok(elements.get('backup-provider-note').textContent.includes('gpt-backup-4'));
  assert.ok(elements.get('backup-provider-note').textContent.includes('Acme AI'));
  assert.equal(elements.get('cost').hidden, true, 'Overpay cost is never shown for backup review');
  const checks = elements.get('receipt-checks').children;
  assert.equal(checks.length, 4);
  assert.ok(checks[3].textContent.includes('Acme AI'));
  assert.ok(checks[3].textContent.includes(TEXTS.ru.trustBackupAi));
  assert.ok(elements.get('receipt-limit-ai').textContent.includes('Acme AI'));

  // Export receipt JSON and verify provider + null Overpay cost.
  await elements.get('save-receipt-json').click();
  assert.equal(downloads.length, 1);
  const receiptJson = JSON.parse(await blobs.get(downloads[0].href).text());
  assert.equal(receiptJson.ai.provider, 'Acme AI');
  assert.equal(receiptJson.ai.model, 'gpt-backup-4');
  assert.equal(receiptJson.ai.costCents, null);
  assert.ok(receiptJson.ai.note.includes('Acme AI'));
  assert.ok(receiptJson.limits.some((line) => line.includes('Acme AI')));

  // Switch to Kazakh and English and verify translations update cleanly.
  for (const [lang, expectedBadge] of [
    ['kk', TEXTS.kk.trustBackupAi],
    ['en', TEXTS.en.trustBackupAi],
  ]) {
    await byAttr.language.find((b) => b.dataset.language === lang).click();
    assert.ok(elements.get('backup-provider-note').textContent.includes('Acme AI'));
    assert.ok(elements.get('backup-provider-note').textContent.includes('gpt-backup-4'));
    assert.ok(elements.get('receipt-checks').children[3].textContent.includes(expectedBadge));
    assert.ok(elements.get('sees-model-text').textContent.includes('Acme AI'));
  }
});

test('without permission a contract never reaches the backup AI, and our own example needs none', async (t) => {
  const asked = [];
  const backup = new BackupAiClient({
    url: 'https://backup.example.com/v1',
    key: 'sk-backup',
    model: 'backup-m',
    name: 'Acme AI',
    fetch: async (url, options) => {
      assert.equal(options.redirect, 'error', 'the key must not follow a redirect');
      asked.push(JSON.parse(options.body).messages[1].content);
      return chatReply(VALID_REVIEW);
    },
  });
  const down = async () => {
    throw Object.assign(new Error('down'), { code: 'upstream_unavailable' });
  };
  const saved = { ...JSON.parse(VALID_REVIEW), isContract: true, documentType: 'Аренда', model: 'recorded-m', costCents: 2.2 };
  const server = await startServer(t, { complete: down, backup, recorded: createRecordedReviews([[DOCUMENT, saved]]) });

  const mine = `${DOCUMENT} И ещё один пункт, которого нет в примере.`;
  const refused = await server.placeAndPay(mine, { permitted: false });
  await server.settle(refused.id, ['delayed']);
  await new Promise((resolve) => setTimeout(resolve, 60)); // Several more tries.
  assert.equal(asked.length, 0, 'nothing was sent without permission');
  assert.equal(server.store.get(refused.id).state, 'delayed', 'the order waits and can be refunded');

  const allowed = await server.placeAndPay(mine, { permitted: true });
  await server.settle(allowed.id, ['done']);
  assert.equal(asked.length, 1);

  const example = await server.placeAndPay(DOCUMENT, { permitted: false });
  await server.settle(example.id, ['done']);
  assert.equal((await example.readReview()).provider, 'Acme AI');
  // The waiting order would go on trying after the folder of this test is gone.
  server.store.remove(refused.id, { byCustomer: true });
  await new Promise((resolve) => setTimeout(resolve, 60));
});

test('only a plain true in the order counts as permission', async (t) => {
  const server = await startServer(t, { complete: async () => assert.fail('not paid yet') });
  for (const backup of ['true', 1, {}, null, undefined, false]) {
    const orderKey = createOrderKey();
    const id = await deriveOrderId(orderKey);
    const document = toBase64Url(await seal(orderKey, 'document', DOCUMENT));
    const placed = await server.request('POST', '/api/orders', { id, document, language: 'ru', eraseHash: await eraseHashOf(orderKey), backup });
    assert.equal(placed.status, 201);
    assert.equal(server.store.get(id).backup, undefined, String(backup));
  }
});

test('a few visitors with very long contracts cannot use up the tokens', async () => {
  let now = 0;
  let calls = 0;
  const backup = new BackupAiClient({
    url: 'https://backup.example.com/v1',
    key: 'sk-backup',
    model: 'backup-m',
    now: () => now,
    fetch: async () => {
      calls += 1;
      return chatReply(VALID_REVIEW);
    },
  });
  const ask = () => backup.complete({ messages: [{ role: 'user', content: 'д'.repeat(60_000) }], maxTokens: 10 });
  while (backup.available) await ask();
  assert.equal(calls, 14, 'far fewer than the 100 short ones');
  await assert.rejects(ask(), { code: 'backup_limit_reached' });
  now += 24 * 60 * 60_000;
  assert.equal(backup.available, true, 'open again the next day');
});
