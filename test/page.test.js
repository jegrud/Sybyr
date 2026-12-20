// Tests the real browser script (public/app.js) with a small in-memory DOM,
// so regressions in order creation, recovery, cleanup and error handling are
// caught by `npm test` without a browser or extra dependencies.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register, registerHooks } from 'node:module';
import { test } from 'node:test';

import { TEXTS } from '../public/i18n.js';
import { buildMemo, createOrderKey, deriveOrderId, seal, toBase64Url } from '../src/shared/envelope.js';

// The server maps /shared/ and /vendor/ onto other folders (see folders.js).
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

const HTML = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const SAMPLE_RU = readFileSync(new URL('../samples/rental-ru.txt', import.meta.url), 'utf8');
const INFO = {
  network: 'test',
  temporary: true,
  simulated: false,
  demoPayment: true,
  refunds: true,
  tenge: 500,
  zatoshis: '160000',
  maxDocumentChars: 60_000,
  stats: { completed: 1, earnedCents: 108, spentCents: 2, onChain: 5 },
  funding: { enabled: false, simulated: true, creditCents: null, topUps: 0, toppedUpCents: 0 },
};

function createElement(tag) {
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
    async dispatch(event) {
      for (const handler of listeners.get(event) ?? []) await handler({ target: node });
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
}

let run = 0;

// Boots a fresh copy of public/app.js against the ids declared in index.html.
async function openPage(t, { fetch: handleFetch }) {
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
  const scheduled = new Set();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realFetch = globalThis.fetch;
  const savedGlobals = new Map();
  const setGlobal = (name, value) => {
    savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  };

  setGlobal('document', {
    documentElement: { lang: 'ru' },
    title: '',
    getElementById: (id) => {
      if (!elements.has(id)) throw new Error(`Missing #${id} in index.html`);
      return elements.get(id);
    },
    querySelectorAll: (selector) => {
      if (selector === '[data-i18n]') return byAttr.i18n;
      if (selector === '[data-i18n-label]') return byAttr.i18nLabel;
      if (selector === '[data-language]') return byAttr.language;
      return [];
    },
    createElement,
    createElementNS: (_, tag) => createElement(tag),
  });
  setGlobal('sessionStorage', {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  });
  setGlobal('navigator', { languages: ['ru'], clipboard: { writeText: async () => {} } });
  setGlobal('isSecureContext', true);
  setGlobal('addEventListener', () => {});
  setGlobal('getSelection', () => ({ rangeCount: 0, toString: () => '' }));
  setGlobal('print', () => {});
  let loading = 0;
  setGlobal('fetch', async (...request) => {
    loading += 1;
    try {
      return await handleFetch(...request);
    } finally {
      loading -= 1;
    }
  });

  const pendingTimers = [];
  let manualTimers = false;
  setGlobal('setTimeout', (fn, ms) => {
    if (manualTimers) {
      const entry = { fn, ms, cleared: false };
      pendingTimers.push(entry);
      return entry;
    }
    const id = realSetTimeout(() => {
      scheduled.delete(id);
      fn();
    }, ms);
    scheduled.add(id);
    return id;
  });
  setGlobal('clearTimeout', (id) => {
    if (id && typeof id === 'object' && 'cleared' in id) {
      id.cleared = true;
      return;
    }
    scheduled.delete(id);
    realClearTimeout(id);
  });

  const tick = () => new Promise((resolve) => realSetTimeout(resolve, 1));

  t.after(async () => {
    // The page may still be reading an answer. Without its document it would
    // fail after the test, which Node 22 counts against the whole file.
    for (let i = 0; i < 20 && loading > 0; i += 1) await tick();
    for (let i = 0; i < 3; i += 1) await tick();
    for (const id of scheduled) realClearTimeout(id);
    scheduled.clear();
    globalThis.fetch = realFetch;
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  const waitUntil = async (condition, label = 'condition') => {
    for (let i = 0; i < 200; i += 1) {
      if (condition()) return;
      await tick();
    }
    throw new Error(`Timed out waiting for ${label}`);
  };

  await import(`../public/app.js?case=${++run}`);
  await tick();

  return {
    $: (id) => elements.get(id),
    languageButton: (code) => byAttr.language.find((button) => button.dataset.language === code),
    storage,
    setManualTimers: (on) => (manualTimers = on),
    fireTimers: async () => {
      const due = pendingTimers.splice(0).filter((entry) => !entry.cleared);
      for (const entry of due) entry.fn();
      await tick();
    },
    waitUntil,
    tick,
  };
}

const json = (status, body) => new Response(JSON.stringify(body), { status });

test('initial /api/info failure recovers when reachable, and a later failure keeps loaded info', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  const txid = 'c'.repeat(64);
  let infoCalls = 0;
  let infoOk = false;
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') {
        infoCalls += 1;
        return infoOk ? json(200, INFO) : json(503, { error: 'unavailable' });
      }
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === `/api/orders/${id}`) return json(200, { state: 'done', answer, txids: [txid] });
      return json(404, { error: 'not_found' });
    },
  });

  await page.waitUntil(() => infoCalls === 1, 'initial /api/info');
  assert.equal(page.$('testnet').hidden, true);

  // Server wakes up: entering step 2 recovers /api/info.
  infoOk = true;
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.waitUntil(() => !page.$('testnet').hidden, 'recovered /api/info');
  assert.ok(page.$('to-payment').textContent.includes('500'));

  // A transient /api/info failure when a finished review refreshes stats must not wipe info or hide #proof.
  await page.$('back').click();
  infoOk = false;
  const callsBeforeDone = infoCalls;
  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => infoCalls > callsBeforeDone, 'post-done /api/info refresh');
  await page.tick();
  assert.equal(page.$('testnet').hidden, false, 'testnet banner must stay visible');
  assert.equal(page.$('proof').hidden, false, 'explorer link must stay visible');
});

test('clicking Back while the server is waking cancels the pending order instead of hijacking the page later', async (t) => {
  let orderAttempts = 0;
  let releaseOrder;
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        orderAttempts += 1;
        if (orderAttempts === 1) return new Response('<html>Waking up</html>', { status: 503 });
        return new Promise((resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          releaseOrder = () => resolve(json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' }));
        });
      }
      return json(404, { error: 'not_found' });
    },
  });

  page.setManualTimers(true);
  await page.$('use-example').click();
  await page.$('to-review').click();
  const placing = page.$('to-payment').click();
  await page.waitUntil(() => orderAttempts === 1 && !page.$('alert').hidden, 'waking alert');
  assert.equal(page.$('alert').textContent, TEXTS.ru.waking);

  // Switching language updates the visible waking alert without cancelling the order.
  await page.languageButton('en').click();
  assert.equal(page.$('alert').textContent, TEXTS.en.waking);

  // Fire retry timer -> second attempt hangs in-flight -> user clicks Back.
  await page.fireTimers();
  await page.waitUntil(() => orderAttempts === 2, 'second order attempt');
  await page.$('back').click();
  await placing;
  assert.equal(page.$('step-write').hidden, false);
  assert.equal(page.$('step-pay').hidden, true);
  assert.equal(page.$('to-payment').disabled, false);
  assert.equal(page.storage.size, 0, 'cancelled order must not be saved');

  // Even if the server later answers, the user stays on step 1.
  releaseOrder?.();
  await page.tick();
  assert.equal(page.$('step-write').hidden, false);
  assert.equal(page.$('step-pay').hidden, true);
});

test('editing redactions while waiting for the server to wake cancels the stale order attempt', async (t) => {
  let attempts = 0;
  let serverAwake = false;
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        attempts += 1;
        if (!serverAwake) return json(503, { error: 'unavailable' });
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/')) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
      return json(404, { error: 'not_found' });
    },
  });

  page.setManualTimers(true);
  await page.$('use-example').click();
  await page.$('to-review').click();
  const placing = page.$('to-payment').click();
  await page.waitUntil(() => attempts === 1, 'first order attempt');

  // Click a redaction bar to reveal a hidden name while waiting.
  const firstBar = page.$('preview').children.find((node) => node?.tagName === 'BUTTON');
  assert.ok(firstBar);
  await firstBar.click();
  await placing;
  assert.equal(page.$('to-payment').disabled, false);
  assert.equal(page.$('alert').hidden, true);

  serverAwake = true;
  await page.fireTimers();
  assert.equal(attempts, 1, 'aborted order must not retry with stale redactions');
  assert.equal(page.$('step-review').hidden, false);
  assert.equal(page.$('step-pay').hidden, true);
});

test('discarding a finished review clears the explorer proof link and any typed refund address', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  const txid = 'a'.repeat(64);
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) return json(200, { state: 'done', answer, txids: [txid] });
      return json(200, { state: 'deleted' });
    },
  });

  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'finished review');
  assert.equal(page.$('proof').hidden, false);
  assert.ok(page.$('proof').textContent.includes(txid.slice(0, 12)));

  page.$('refund-address').value = `utest1${'q'.repeat(60)}`;
  await page.$('new-order').click();
  await page.tick();
  assert.equal(page.$('proof').hidden, true, 'explorer link must be hidden after Delete');
  assert.equal(page.$('proof').textContent, '', 'previous txid must be cleared from DOM');
  assert.equal(page.$('refund-address').value, '', 'typed refund address must be cleared');
});

test('Use the example refuses an error page instead of pasting HTML into the contract box', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response('<html>503 Service Unavailable</html>', { status: 503 });
      return json(404, { error: 'not_found' });
    },
  });

  page.$('source').value = 'Мой договор';
  await page.$('use-example').click();
  await page.waitUntil(() => !page.$('alert').hidden, 'server error alert');
  assert.equal(page.$('source').value, 'Мой договор');
  assert.equal(page.$('alert').textContent, TEXTS.ru.errorServer);
});

test('opening a finished review by memo goes straight to the result without flashing the payment step', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  let releaseOrder;
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) {
        return new Promise((resolve) => {
          releaseOrder = () => resolve(json(200, { state: 'done', answer, txids: ['b'.repeat(64)] }));
        });
      }
      return json(404, { error: 'not_found' });
    },
  });

  page.$('recover-memo').value = buildMemo(key);
  const opening = page.$('recover-open').click();
  await page.waitUntil(() => typeof releaseOrder === 'function', 'GET /api/orders/:id');
  assert.equal(page.$('step-pay').hidden, true, 'must not flash "Pay from a Zcash wallet" while loading');
  assert.equal(page.$('recover-open').disabled, true);
  releaseOrder();
  await opening;
  assert.equal(page.$('step-result').hidden, false);
  assert.equal(page.$('step-pay').hidden, true);
  assert.equal(page.$('recovered-note').hidden, false);
  assert.equal(page.$('recover-open').disabled, false);
});

test('if /api/info failed until the order wakes the server, demo payment still appears', async (t) => {
  let awake = false;
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return awake ? json(200, INFO) : json(503, { error: 'unavailable' });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        awake = true;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/')) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
      return json(404, { error: 'not_found' });
    },
  });

  await page.$('use-example').click();
  await page.$('to-review').click();
  // Still asleep while opening step 2.
  assert.equal(page.$('testnet').hidden, true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('demo').hidden, 'demo payment button after waking');
  assert.equal(page.$('testnet').hidden, false);
  await page.$('cancel').click();
});

test('a slow /api/info refresh after a finished review keeps edits made to the letter', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = {
    isContract: true,
    documentType: 'Аренда',
    summary: 'Невыгодно.',
    findings: [{ severity: 'high', quote: 'Депозит не возвращается', problem: 'Риск.', suggestion: 'Вернуть.' }],
    missing: [],
    costCents: 2,
    model: 'm',
  };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  let infoCalls = 0;
  let releaseSecondInfo;
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') {
        infoCalls += 1;
        if (infoCalls === 1) return json(200, INFO);
        return new Promise((resolve) => {
          releaseSecondInfo = () => resolve(json(200, { ...INFO, tenge: 600 }));
        });
      }
      if (url === `/api/orders/${id}`) return json(200, { state: 'done', answer, txids: ['d'.repeat(64)] });
      return json(404, { error: 'not_found' });
    },
  });

  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => typeof releaseSecondInfo === 'function', 'post-done /api/info');

  const letterBox = page.$('letter').children.find((node) => node?.tagName === 'TEXTAREA');
  assert.ok(letterBox);
  letterBox.value = 'Мой отредактированный текст письма';

  releaseSecondInfo();
  await page.waitUntil(() => page.$('cost').textContent.includes('600'), 'updated cost line');
  const afterBox = page.$('letter').children.find((node) => node?.tagName === 'TEXTAREA');
  assert.equal(afterBox.value, 'Мой отредактированный текст письма', 'edits in the letter must survive /api/info');
});

test('opening a binary or oversized text file shows an error instead of pasting garbage', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });

  page.$('source').value = 'Исходный текст';
  page.$('file').files = [new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x00])], 'old.doc')];
  await page.$('file').dispatch('change');
  await page.waitUntil(() => !page.$('alert').hidden, 'binary file alert');
  assert.equal(page.$('source').value, 'Исходный текст');
  assert.equal(page.$('alert').textContent, TEXTS.ru.errorFile);
  assert.equal(page.$('open-file').disabled, false);

  const huge = { name: 'huge.txt', size: 3_000_000, text: async () => 'x' };
  page.$('file').files = [huge];
  await page.$('file').dispatch('change');
  await page.tick();
  assert.equal(page.$('source').value, 'Исходный текст');
  assert.equal(page.$('alert').textContent, TEXTS.ru.errorFile);
});

test('opening a missing order by memo shows its real status on the payment step', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) return json(404, { error: 'not_found' });
      return json(404, { error: 'not_found' });
    },
  });

  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step with lost status');
  assert.equal(page.$('status').textContent, TEXTS.ru.state_lost);
});
