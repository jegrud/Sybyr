// Tests the real browser script (public/app.js) with a small in-memory DOM,
// so regressions in order creation, recovery, cleanup and error handling are
// caught by `npm test` without a browser or extra dependencies.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { register, registerHooks } from 'node:module';
import { test } from 'node:test';

import { TEXTS } from '../public/i18n.js';
import { buildMemo, createOrderKey, deriveErasePassword, deriveOrderId, fingerprint, fromBase64Url, seal, toBase64Url } from '../src/shared/envelope.js';
import { redact } from '../src/shared/redact.js';
import { decodeShareFragment, encodeShareFragment } from '../src/shared/share.js';
import { createTransitPair } from '../src/shared/transit.js';
import { buildPaymentUri, encodeUnifiedAddress } from '../src/shared/zip321.js';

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
const ROAD = await createTransitPair();
const INFO = {
  transitKey: { id: 'road-key-1', publicKey: ROAD.publicKey },
  network: 'test',
  temporary: true,
  simulated: false,
  demoPayment: true,
  refunds: true,
  tenge: 500,
  zatoshis: '160000',
  priceCents: 108,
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
    ...(tag === 'textarea' || tag === 'input'
      ? {
          select() {
            node.selected = true;
          },
        }
      : {}),
    scrollIntoView() {},
    contains() {
      return false;
    },
  };
  return node;
}

let run = 0;
const NATIVE_SET_TIMEOUT = globalThis.setTimeout;
const NATIVE_CLEAR_TIMEOUT = globalThis.clearTimeout;
const NATIVE_FETCH = globalThis.fetch;

// Boots a fresh copy of public/app.js against the ids declared in index.html.
async function openPage(t, { fetch: handleFetch, initialStorage = null, blockStorage = false, clipboardWrite = null, search = '', hash = '', isSecureContext = true }) {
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

  const storage = initialStorage ?? new Map();
  const selectedNodes = [];
  const scheduled = new Set();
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
    createRange: () => ({
      selectNodeContents: (node) => selectedNodes.push(node),
    }),
  });
  const denyStorage = () => {
    const error = new Error('Storage disabled');
    error.name = 'SecurityError';
    throw error;
  };
  setGlobal('sessionStorage', blockStorage
    ? { getItem: denyStorage, setItem: denyStorage, removeItem: denyStorage }
    : {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, String(value)),
        removeItem: (key) => storage.delete(key),
      });
  const copied = [];
  setGlobal('navigator', {
    languages: ['ru'],
    clipboard: {
      writeText: async (text) => {
        if (clipboardWrite) return clipboardWrite(text);
        copied.push(text);
      },
    },
  });
  setGlobal('location', { search, hash, pathname: '/', href: `https://sybyr.onrender.com/${search}${hash}` });
  setGlobal('isSecureContext', isSecureContext);
  const listeners = new Map();
  setGlobal('addEventListener', (event, handler) => listeners.set(event, handler));
  const intervals = [];
  setGlobal('setInterval', (fn) => intervals.push(fn));
  setGlobal('getSelection', () => ({ rangeCount: 0, toString: () => '', removeAllRanges() {}, addRange() {} }));
  setGlobal('print', () => {});
  // Requests and encryption the page has begun and not finished.
  let loading = 0;
  const { subtle, ...others } = {
    subtle: crypto.subtle,
    getRandomValues: crypto.getRandomValues.bind(crypto),
    randomUUID: crypto.randomUUID.bind(crypto),
  };
  setGlobal('crypto', {
    ...others,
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
    const id = NATIVE_SET_TIMEOUT(() => {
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
    NATIVE_CLEAR_TIMEOUT(id);
  });

  const tick = () => new Promise((resolve) => NATIVE_SET_TIMEOUT(resolve, 1));

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    // The page may still be reading an answer. Without its document it would
    // fail after the test, which Node 22 counts against the whole file.
    for (let i = 0, quiet = 0; i < 100 && quiet < 5; i += 1) {
      quiet = loading > 0 ? 0 : quiet + 1;
      await tick();
    }
    for (const id of scheduled) NATIVE_CLEAR_TIMEOUT(id);
    scheduled.clear();
    globalThis.fetch = NATIVE_FETCH;
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  };
  t.after(close);

  const waitUntil = async (condition, label = 'condition') => {
    // By time and not by ticks, which last 1 ms on Linux and 15 on Windows. The
    // page asks the server every 2 seconds. Tests may turn back Date.now().
    for (const end = performance.now() + 6_000; performance.now() < end; ) {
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
    everyInterval: () => intervals.forEach((fn) => fn()),
    emit: (event) => listeners.get(event)?.({ preventDefault() {} }),
    copied,
    selectedNodes,
    setManualTimers: (on) => (manualTimers = on),
    fireTimers: async () => {
      const due = pendingTimers.splice(0).filter((entry) => !entry.cleared);
      for (const entry of due) entry.fn();
      await tick();
    },
    // Keeps firing: a slow machine may set its next timer only after the first try.
    fireUntil: (condition, label) =>
      waitUntil(() => {
        if (condition()) return true;
        for (const entry of pendingTimers.splice(0)) if (!entry.cleared) entry.fn();
        return false;
      }, label),
    waitUntil,
    tick,
    close,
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
  await page.fireUntil(() => orderAttempts === 2, 'second order attempt');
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
  let looks = 0; // The server wakes up while the page keeps asking for its key.
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return (looks += 1) > 2 ? json(200, INFO) : json(503, { error: 'unavailable' });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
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

test('live redaction preview counts personal data locally without showing values, and updates on language or drop', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      return json(404, { error: 'not_found' });
    },
  });

  assert.equal(page.$('live-redact').hidden, true);
  await page.$('use-example').click();
  await page.waitUntil(() => !page.$('live-redact').hidden, 'live redaction strip');
  assert.equal(page.$('live-redact').dataset.tone, 'good');
  assert.ok(page.$('live-redact').textContent.includes('ИИН'));
  assert.ok(!page.$('live-redact').textContent.includes('850412300123'), 'raw personal data must never appear');

  // Language switch translates both the summary and the category labels.
  await page.languageButton('en').click();
  assert.ok(page.$('live-redact').textContent.includes('ID NUMBER'));
  await page.languageButton('kk').click();
  assert.ok(page.$('live-redact').textContent.includes('ЖСН'));

  // Drag-and-drop reads a dropped text file and clears the drag highlight.
  await page.$('source').dispatch('dragover');
  assert.equal(page.$('source').classList.contains('dragging'), true);
  const plainContract = new File(['Настоящий договор заключён на двенадцать месяцев с оплатой первого числа каждого месяца. '.repeat(2)], 'plain.txt');
  await page.$('source').dispatch('drop', { dataTransfer: { files: [plainContract] } });
  await page.waitUntil(() => page.$('live-redact').dataset.tone === 'neutral', 'neutral live redact after plain drop');
  assert.equal(page.$('source').classList.contains('dragging'), false);
  assert.equal(page.$('live-redact').textContent, TEXTS.kk.liveRedactNone);

  // Oversized text warns without crashing.
  page.$('source').value = 'а'.repeat(60_001);
  page.setManualTimers(true);
  await page.$('source').dispatch('input');
  await page.fireTimers();
  assert.equal(page.$('live-redact').dataset.tone, 'warn');
});

test('stepper, comparison, live economics, 3-part ciphertext check, receipt and report copy work end to end', async (t) => {
  const review = {
    isContract: true,
    documentType: 'Договор аренды',
    summary: 'Высокий риск.',
    findings: [{ severity: 'high', quote: 'Залог не возвращается', problem: 'Потеря залога.', suggestion: 'Вернуть залог.' }],
    missing: ['Акт приёма-передачи'],
    costCents: 2,
    model: 'claude',
  };
  let orderKey = null;
  let orderId = null;
  let paid = false;
  const txid = 'f'.repeat(64);
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, review);
      if (url === '/api/orders') {
        const body = JSON.parse(options.body);
        orderId = body.id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url === `/api/orders/${orderId}`) {
        if (!paid) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
        const answer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify(review)));
        return json(200, { state: 'done', answer, txids: [txid] });
      }
      return json(200, { state: 'deleted' });
    },
  });

  await page.waitUntil(() => !page.$('economics').hidden, 'economics panel');
  assert.equal(page.$('econ-price').textContent, '500 ₸');
  assert.ok(page.$('econ-price-sub').textContent.includes('$1.08'));
  assert.equal(page.$('econ-cost').textContent, '$0.02');
  assert.ok(page.$('econ-margin').textContent.includes('$1.06'));
  assert.equal(page.$('econ-chain').textContent, '5');
  assert.equal(page.$('econ-funding-note').textContent, TEXTS.ru.econFundingOff);
  assert.equal(page.$('step-pill-write').dataset.state, 'active');
  assert.equal(page.$('compare').hidden, false);

  // Saved unpaid example hides the payment receipt.
  await page.$('see-example').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'saved example');
  assert.equal(page.$('receipt').hidden, true, 'pre-saved example must not show a payment receipt');
  await page.$('new-order').click();

  // Real order flow: step 1 -> step 2 -> step 3.
  await page.$('use-example').click();
  await page.$('to-review').click();
  assert.equal(page.$('step-pill-write').dataset.state, 'done');
  assert.equal(page.$('step-pill-review').dataset.state, 'active');
  assert.equal(page.$('compare').hidden, true);

  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');
  assert.equal(page.$('step-pill-pay').dataset.state, 'active');

  // Run the interactive ciphertext & 1-byte tamper check in #evidence.
  const checkButton = page.$('evidence').children.find((node) => node?.tagName === 'BUTTON');
  const checkResult = page.$('evidence').children.find((node) => node?.tagName === 'UL');
  assert.ok(checkButton && checkResult);
  await checkButton.click();
  await page.waitUntil(() => !checkResult.hidden, 'ciphertext verification results');
  assert.equal(checkResult.children.length, 4);
  assert.equal(checkResult.children[3].textContent, TEXTS.ru.sentMemoAlone);
  assert.equal(checkResult.children[0].textContent, TEXTS.ru.sentWrongKey);
  assert.equal(checkResult.children[1].textContent, TEXTS.ru.sentTampered);
  assert.equal(checkResult.children[1].dataset.tone, 'good');

  // Complete the order and verify the privacy & economics receipt and report copy.
  const saved = JSON.parse(page.storage.get('sybyr-order'));
  orderKey = Uint8Array.from(atob(saved.key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  paid = true;
  await page.fireUntil(() => !page.$('step-result').hidden, 'completed review');
  assert.equal(page.$('step-pill-result').dataset.state, 'active');
  assert.equal(page.$('receipt').hidden, false);
  assert.equal(page.$('receipt-checks').children.length, 3);
  assert.ok(page.$('cost').textContent.includes('54×'), 'should display real price/AI-cost ratio');
  assert.ok(page.$('proof').textContent.includes(txid.slice(0, 12)));

  await page.$('copy-report').click();
  assert.equal(page.copied.length, 1);
  assert.ok(page.copied[0].includes('Договор аренды'));
  assert.ok(page.copied[0].includes('Залог не возвращается'));
  assert.ok(page.copied[0].includes('Акт приёма-передачи'));
  assert.equal(page.$('copy-report').textContent, TEXTS.ru.copied);

  await page.$('new-order').click();
  assert.equal(page.$('receipt').hidden, true);
  assert.equal(page.$('live-redact').hidden, true);
});

test('economics panel renders active auto-refill states and report download creates a UTF-8 file', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = { isContract: true, documentType: 'NDA', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  const activeInfo = {
    ...INFO,
    network: 'main',
    temporary: false,
    stats: { completed: 0, earnedCents: 0, spentCents: 0, onChain: 12 },
    funding: { enabled: true, simulated: false, creditCents: 1250, topUps: 2, toppedUpCents: 400 },
  };
  let savedBlob = null;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = (blob) => {
    savedBlob = blob;
    return 'blob:report';
  };
  URL.revokeObjectURL = () => {};
  t.after(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, activeInfo);
      if (url === `/api/orders/${id}`) return json(200, { state: 'done', answer, txids: ['e'.repeat(64)] });
      return json(404, { error: 'not_found' });
    },
  });

  await page.waitUntil(() => !page.$('economics').hidden, 'active economics panel');
  assert.equal(page.$('econ-chain').textContent, '12');
  assert.equal(page.$('econ-chain-sub').textContent, TEXTS.ru.econChainMain);
  assert.equal(page.$('econ-cost').textContent, '$0.02–$0.03');
  assert.equal(page.$('econ-cost-sub').textContent, TEXTS.ru.econCostSampleSub);
  assert.ok(page.$('econ-margin').textContent.includes('$1.05'));
  assert.ok(page.$('econ-funding-note').textContent.includes('$12.50'));
  assert.ok(page.$('econ-funding-note').textContent.includes('$4.00'));

  // Memo-recovered review shows the recovered privacy and key lines and saves a BOM-prefixed .txt file.
  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'recovered review');
  assert.equal(page.$('receipt').hidden, false);
  assert.ok(page.$('receipt-checks').children[0].textContent.includes(TEXTS.ru.receiptRecovered));
  assert.equal(page.$('receipt-checks').children[0].dataset.source, 'browser');
  assert.ok(page.$('receipt-checks').children[1].textContent.includes(TEXTS.ru.receiptKeyRecovered));
  assert.equal(page.$('receipt-checks').children[1].dataset.source, 'zcash');
  assert.equal(page.$('receipt-checks').children[2].dataset.source, 'server');
  assert.equal(page.$('proof').hidden, true, 'testnet explorer link stays hidden on mainnet');

  await page.$('save-report').click();
  assert.ok(savedBlob instanceof Blob);
  const content = await savedBlob.text();
  assert.ok(content.includes('NDA'));
  assert.ok(content.includes(TEXTS.ru.noFindings));
});

test('demo-paid order remembers across reload that the key passed through our server', async (t) => {
  const review = { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  let orderId = null;
  let orderKey = null;
  let done = false;
  const sharedStorage = new Map();
  const handleFetch = async (url, options = {}) => {
    if (url === '/api/info') return json(200, INFO);
    if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
    if (url === '/api/orders') {
      orderId = JSON.parse(options.body).id;
      return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
    }
    if (url === '/api/demo-payment') return json(202, { demo: 'sending' });
    if (url === `/api/orders/${orderId}`) {
      if (!done) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', demo: 'sending' });
      const answer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify(review)));
      // After a server sleep, demo is no longer reported by the server.
      return json(200, { state: 'done', answer, txids: ['a'.repeat(64)], demo: null });
    }
    return json(404, { error: 'not_found' });
  };

  const first = await openPage(t, { fetch: handleFetch, initialStorage: sharedStorage });
  first.setManualTimers(true);
  await first.$('use-example').click();
  await first.$('to-review').click();
  await first.$('to-payment').click();
  await first.waitUntil(() => !first.$('demo').hidden, 'demo payment button');
  await first.$('demo-pay').click();

  const saved = JSON.parse(sharedStorage.get('sybyr-order'));
  assert.equal(saved.demoPaid, true, 'demoPaid must be saved in sessionStorage');
  orderKey = Uint8Array.from(atob(saved.key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

  // Simulate full browser tab reload (fresh module instance, same sessionStorage, server forgot demo flag).
  await first.close();
  done = true;
  const reloaded = await openPage(t, { fetch: handleFetch, initialStorage: sharedStorage });
  await reloaded.waitUntil(() => !reloaded.$('step-result').hidden, 'reloaded finished review');
  assert.ok(reloaded.$('receipt-checks').children[1].textContent.includes(TEXTS.ru.receiptKeyDemo));
  assert.equal(reloaded.$('receipt-checks').children[1].dataset.source, 'warn');
  assert.ok(reloaded.$('receipt-checks').children[1].textContent.includes(TEXTS.ru.trustDemoServer));
  await reloaded.languageButton('en').click();
  assert.ok(reloaded.$('receipt-checks').children[1].textContent.includes(TEXTS.en.receiptKeyDemo));
  assert.ok(reloaded.$('receipt-checks').children[1].textContent.includes(TEXTS.en.trustDemoServer));
});

test('clipboard permission errors fall back cleanly instead of failing silently', async (t) => {
  const review = {
    isContract: true,
    documentType: 'Аренда',
    summary: 'Риск.',
    findings: [{ severity: 'high', quote: 'Залог не возвращается', problem: 'Риск.', suggestion: 'Вернуть.' }],
    missing: [],
    costCents: 2,
    model: 'm',
  };
  let orderId = null;
  let orderKey = null;
  let paid = false;
  const denied = () => Promise.reject(Object.assign(new Error('Denied'), { name: 'NotAllowedError' }));
  const page = await openPage(t, {
    clipboardWrite: denied,
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        orderId = JSON.parse(options.body).id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url === `/api/orders/${orderId}`) {
        if (!paid) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
        const answer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify(review)));
        return json(200, { state: 'done', answer, txids: [] });
      }
      return json(200, { state: 'deleted' });
    },
  });

  page.setManualTimers(true);
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');

  // 1) Payment copyField selects the code element and explains manual Ctrl+C.
  const firstDd = page.$('fields').children.find((node) => node?.tagName === 'DD');
  const fieldCopyButton = firstDd.children.find((node) => node?.tagName === 'BUTTON');
  await fieldCopyButton.click();
  assert.equal(fieldCopyButton.textContent, TEXTS.ru.copyManual);
  assert.equal(page.selectedNodes.length, 1);

  // Move to Step 4 to test #copy-report and letter copy.
  const saved = JSON.parse(page.storage.get('sybyr-order'));
  orderKey = Uint8Array.from(atob(saved.key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
  paid = true;
  await page.fireUntil(() => !page.$('step-result').hidden, 'result step');

  // 2) Full report copy shows a clear alert pointing to Save .txt.
  await page.$('copy-report').click();
  assert.equal(page.$('alert').hidden, false);
  assert.equal(page.$('alert').textContent, TEXTS.ru.copyFailed);

  // 3) Letter copy selects the textarea and explains manual Ctrl+C.
  const letterActions = page.$('letter').children.find((node) => node?.className === 'actions');
  const letterCopyButton = letterActions.children[0];
  const letterBox = page.$('letter').children.find((node) => node?.tagName === 'TEXTAREA');
  await letterCopyButton.click();
  assert.equal(letterCopyButton.textContent, TEXTS.ru.copyManual);
  assert.equal(letterBox.selected, true);
});

test('static HTML includes a Russian and English fallback that hides once app.js runs', async (t) => {
  const match = /<section id="no-script"([^>]*)>([\s\S]*?)<\/section>/.exec(HTML);
  assert.ok(match, '#no-script fallback section must exist in index.html');
  assert.ok(!/\bhidden\b/.test(match[1]), '#no-script must be visible when app.js fails to load');
  assert.ok(match[2].includes('lang="kk"') && match[2].includes('lang="ru"') && match[2].includes('lang="en"'));

  const page = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  assert.equal(page.$('no-script').hidden, true, 'app.js must hide #no-script after booting');
});

test('payment journey reflects real order states and economics ratio uses net remainder', async (t) => {
  let orderId = null;
  let serverState = { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' };
  const sampleInfo = { ...INFO, stats: { completed: 0, earnedCents: 0, spentCents: 0, onChain: 9 } };
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, sampleInfo);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        orderId = JSON.parse(options.body).id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url === '/api/demo-payment') return json(202, { demo: 'sending' });
      if (url === `/api/orders/${orderId}`) return json(200, serverState);
      return json(200, { state: 'deleted' });
    },
  });

  await page.waitUntil(() => !page.$('economics').hidden, 'economics panel');
  // 108 - 3.31 = 104.69 cents left; floor(104.69 / 3.31) = 31 (not 32 from gross price).
  assert.ok(page.$('econ-margin-sub').textContent.includes('31+'));

  page.setManualTimers(true);
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');

  assert.equal(page.$('journey-1').dataset.state, 'done');
  assert.equal(page.$('journey-1-note').textContent, TEXTS.ru.journey1Locked);
  assert.equal(page.$('journey-2').dataset.state, 'active');
  assert.equal(page.$('journey-3').dataset.state, 'todo');
  assert.equal(page.$('journey-4').dataset.state, 'todo');

  await page.$('demo-pay').click();
  assert.equal(page.$('journey-1-note').textContent, TEXTS.ru.journey1Demo);
  assert.equal(page.$('journey-2-note').textContent, TEXTS.ru.journey2Sending);

  serverState = { state: 'seen', zatoshis: '160000', receivedZatoshis: '160000' };
  await page.fireTimers();
  await page.waitUntil(() => page.$('journey-2').dataset.state === 'done', 'the payment is seen');
  assert.equal(page.$('journey-3').dataset.state, 'active');
  assert.equal(page.$('journey-3-note').textContent, TEXTS.ru.journey3Active);

  serverState = { state: 'paid', zatoshis: '160000', receivedZatoshis: '160000' };
  await page.fireTimers();
  await page.waitUntil(() => page.$('journey-3').dataset.state === 'done', 'the payment is confirmed');
  assert.equal(page.$('journey-4').dataset.state, 'active');
  assert.equal(page.$('journey-4-note').textContent, TEXTS.ru.journey4Active);

  serverState = { state: 'delayed', zatoshis: '160000', receivedZatoshis: '160000' };
  await page.fireTimers();
  await page.waitUntil(() => page.$('journey-4-note').textContent === TEXTS.ru.journey4Delayed, 'the delayed state');

  serverState = { state: 'underpaid', zatoshis: '160000', receivedZatoshis: '50000' };
  await page.fireTimers();
  await page.waitUntil(() => page.$('journey-2').dataset.state === 'problem', 'the underpaid state');
  assert.equal(page.$('journey-2-note').textContent, TEXTS.ru.journey2Problem);
  assert.equal(page.$('journey-3').dataset.state, 'todo');
});

test('recovery inspects bearer keys and ZIP-321 links offline, and opens the review directly', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const memo = buildMemo(key);
  const uri = buildPaymentUri({ address: `utest1${'q'.repeat(100)}`, zatoshis: 160_000n, memo, network: 'test' });
  const review = { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  let orderCalls = 0;

  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) {
        orderCalls += 1;
        return json(200, { state: 'done', answer, txids: ['a'.repeat(64)] });
      }
      return json(404, { error: 'not_found' });
    },
  });

  // Pasting a full ZIP-321 link with a real ZIP-316 address shows offline HKDF derivation and pool info.
  const validUa = encodeUnifiedAddress('utest', [{ typecode: 0x03, bytes: new Uint8Array(43).fill(0x42) }]);
  const validUri = buildPaymentUri({ address: validUa, zatoshis: 160_000n, memo, network: 'test' });
  page.$('recover-memo').value = validUri;
  await page.$('recover-memo').dispatch('input');
  await page.waitUntil(() => !page.$('recover-preview').hidden, 'offline key preview');
  assert.equal(orderCalls, 0, 'offline inspection must not contact the server');
  assert.equal(page.$('recover-preview').dataset.tone, 'good');
  assert.ok(page.$('recover-preview').textContent.includes(id));
  assert.ok(page.$('recover-preview').textContent.includes('0.0016 TAZ'));
  assert.ok(page.$('recover-preview').textContent.includes('ZIP-316 · Orchard · testnet'));

  // A 1-character typo in the link address is flagged in the preview while still deriving the key.
  page.$('recover-memo').value = uri;
  await page.$('recover-memo').dispatch('input');
  await page.waitUntil(() => page.$('recover-preview').textContent.includes(TEXTS.ru.keyInspectAddressBad), 'bad checksum warning');
  assert.equal(orderCalls, 0);

  // Clicking Open review extracts the key from the ZIP-321 link and opens the finished review.
  await page.$('recover-open').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'opened review from ZIP-321 URI');
  assert.equal(orderCalls, 1);
  assert.equal(page.$('recover-preview').hidden, true);
});

test('refund form rejects transparent and wrong-network addresses in the browser before calling the server', async (t) => {
  let orderId = null;
  let refundRequests = 0;
  let lastRefundAddress = null;
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        orderId = JSON.parse(options.body).id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url === `/api/orders/${orderId}`) {
        return json(200, {
          state: 'underpaid',
          zatoshis: '160000',
          receivedZatoshis: '100000',
          refundableZatoshis: '90000',
        });
      }
      if (url === `/api/orders/${orderId}/refund`) {
        refundRequests += 1;
        lastRefundAddress = JSON.parse(options.body).address;
        return json(202, {
          state: 'refund',
          zatoshis: '160000',
          receivedZatoshis: '100000',
          refundableZatoshis: '0',
          refund: { status: 'sending', zatoshis: '90000' },
        });
      }
      return json(404, { error: 'not_found' });
    },
  });

  page.setManualTimers(true);
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('refund').hidden, 'refund section');

  // 1) Transparent address: blocked locally, never sent over the wire.
  page.$('refund-address').value = 'tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU';
  await page.$('refund-address').dispatch('input');
  assert.equal(page.$('refund-hint').dataset.tone, 'problem');
  assert.ok(page.$('refund-hint').textContent.includes('прозрачный'));
  await page.$('refund-send').click();
  assert.equal(refundRequests, 0, 'transparent address must never be posted to the server');

  // 2) Mainnet ZIP-316 Unified Address on testnet: blocked locally, never sent.
  const mainUa = encodeUnifiedAddress('u', [{ typecode: 0x03, bytes: new Uint8Array(43).fill(0x11) }]);
  page.$('refund-address').value = mainUa;
  await page.$('refund-address').dispatch('input');
  assert.equal(page.$('refund-hint').dataset.tone, 'problem');
  assert.ok(page.$('refund-hint').textContent.includes('другой сети'));
  await page.$('refund-send').click();
  assert.equal(refundRequests, 0, 'wrong-network address must never be posted to the server');

  // 3) 1-character typo in a valid testnet UA: caught locally by Bech32m checksum, never sent.
  const validTestUa = encodeUnifiedAddress('utest', [
    { typecode: 0x02, bytes: new Uint8Array(43).fill(0x22) },
    { typecode: 0x03, bytes: new Uint8Array(43).fill(0x33) },
  ]);
  const typoUa = `${validTestUa.slice(0, 15)}${validTestUa[15] === 'q' ? 'p' : 'q'}${validTestUa.slice(16)}`;
  page.$('refund-address').value = typoUa;
  await page.$('refund-address').dispatch('input');
  assert.equal(page.$('refund-hint').dataset.tone, 'problem');
  assert.equal(page.$('refund-hint').textContent, TEXTS.ru.refundBadChecksum);
  await page.$('refund-send').click();
  assert.equal(refundRequests, 0, 'typo address must never be posted to the server');

  // 4) Sapling-only UA: verified with clear Sapling note across languages.
  const saplingOnlyUa = encodeUnifiedAddress('utest', [{ typecode: 0x02, bytes: new Uint8Array(43).fill(0x44) }]);
  page.$('refund-address').value = saplingOnlyUa;
  await page.$('refund-address').dispatch('input');
  assert.equal(page.$('refund-hint').dataset.tone, 'good');
  assert.ok(page.$('refund-hint').textContent.includes('Sapling'));

  // 5) Valid testnet Unified Address (even pasted in ALL CAPS): verified with pools and sent lowercased.
  page.$('refund-address').value = validTestUa.toUpperCase();
  await page.$('refund-address').dispatch('input');
  assert.equal(page.$('refund-hint').dataset.tone, 'good');
  assert.ok(page.$('refund-hint').textContent.includes('Orchard + Sapling'));
  await page.$('refund-send').click();
  assert.equal(refundRequests, 1);
  assert.equal(lastRefundAddress, validTestUa, 'uppercase Bech32m address must be lowercased before sending');
});

test('an AI that cannot be reached is named before the payment, and the example is offered meanwhile', async (t) => {
  let aiDown = false;
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, { ...INFO, aiDown });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      return json(200, { state: 'delayed', zatoshis: '160000', receivedZatoshis: '160000' });
    },
  });
  await page.$('use-example').click();
  assert.equal(page.$('ai-down').hidden, true);

  // It went down after the page was opened.
  aiDown = true;
  await page.$('to-review').click();
  await page.waitUntil(() => !page.$('ai-down').hidden, 'the notice before the payment');
  // Above the text: the buttons stick to the bottom and would cover it.
  assert.ok(HTML.indexOf('id="ai-down"') < HTML.indexOf('id="preview"'));

  await page.$('to-payment').click();
  await page.waitUntil(() => page.$('status').textContent === TEXTS.ru.state_delayed, 'the delayed state');
  assert.equal(page.$('meanwhile').hidden, false);
  assert.equal(page.$('meanwhile-link').href, '?example=ru');
});

test('a link to the example shows a finished review in its language and sends nothing', async (t) => {
  const asked = [];
  const page = await openPage(t, {
    search: '?example=en',
    fetch: async (url) => {
      asked.push(url);
      if (url === '/api/info') return json(200, INFO);
      return new Response(readFileSync(new URL(`..${url}`, import.meta.url)), { status: 200 });
    },
  });
  await page.waitUntil(() => !page.$('step-result').hidden, 'the finished review');
  assert.equal(page.$('example-note').hidden, false);
  assert.equal(page.$('example-note').textContent, TEXTS.en.exampleNote);
  // Above the review, so nobody takes it for one made just now.
  assert.ok(HTML.indexOf('id="example-note"') < HTML.indexOf('id="report"'));
  assert.ok(asked.every((url) => url === '/api/info' || url.startsWith('/samples/')));
});

test('step 2 hide-word input and reset button manage custom redactions cleanly', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      return json(404, { error: 'not_found' });
    },
  });

  await page.$('use-example').click();
  await page.$('to-review').click();
  assert.equal(page.$('reset-redaction').hidden, true);
  const initialCount = page.$('hidden-count').textContent;

  // Missing term shows a clear alert and keeps the input for editing.
  page.$('hide-word').value = 'НесуществующееСлово';
  await page.$('hide-word-add').click();
  assert.equal(page.$('alert').textContent, TEXTS.ru.wordNotFound);
  assert.equal(page.$('hide-word').value, 'НесуществующееСлово');

  // Real word from the contract hides everywhere and exposes Reset edits.
  page.$('hide-word').value = 'Алматы';
  await page.$('hide-word').dispatch('keydown', { key: 'Enter' });
  assert.equal(page.$('alert').hidden, true);
  assert.equal(page.$('hide-word').value, '');
  assert.equal(page.$('reset-redaction').hidden, false);
  assert.notEqual(page.$('hidden-count').textContent, initialCount);

  // Reset restores automatic redactions and hides the reset button again.
  await page.$('reset-redaction').click();
  assert.equal(page.$('hidden-count').textContent, initialCount);
  assert.equal(page.$('reset-redaction').hidden, true);
});

test('step 4 filters multi-severity findings interactively and preserves filter on language switch', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = {
    isContract: true,
    documentType: 'Аренда',
    summary: 'Есть риски.',
    findings: [
      { severity: 'high', quote: 'Залог не возвращается', problem: 'Риск 1.', suggestion: 'Исправить 1.' },
      { severity: 'medium', quote: 'Уведомление за 5 дней', problem: 'Риск 2.', suggestion: 'Исправить 2.' },
      { severity: 'low', quote: 'Оплата в понедельник', problem: 'Риск 3.', suggestion: 'Исправить 3.' },
    ],
    missing: [],
    costCents: 2,
    model: 'm',
  };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) return json(200, { state: 'done', answer, txids: [] });
      return json(404, { error: 'not_found' });
    },
  });

  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'multi-severity review');
  assert.equal(page.$('to-letter').hidden, false);

  const getFindings = () => page.$('report').children.find((node) => node?.tagName === 'OL').children;
  const getFilterButtons = () =>
    page.$('report').children.find((node) => node?.tagName === 'UL').children.map((li) => li.children[0]);

  assert.equal(getFindings().length, 3);
  assert.equal(getFilterButtons().length, 4, 'All + high + medium + low');

  // Filter to medium only.
  await getFilterButtons()[2].click();
  assert.equal(getFindings().length, 1);
  assert.equal(getFindings()[0].dataset.level, 'medium');

  // Switching language keeps the active severity filter intact.
  await page.languageButton('en').click();
  assert.equal(getFindings().length, 1);
  assert.equal(getFindings()[0].dataset.level, 'medium');

  // Paper has no buttons: a print shows every finding again.
  page.emit('beforeprint');
  assert.equal(getFindings().length, 3);
  await getFilterButtons()[2].click();
  assert.equal(getFindings().length, 1);

  // Clicking the active filter chip again resets to all findings.
  await getFilterButtons()[2].click();
  assert.equal(getFindings().length, 3);
});

test('cancelling an order while demo-pay or refund is in flight does not crash', async (t) => {
  let orderId = null;
  let releaseDemo;
  let releaseRefund;
  let orderState = { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' };
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        orderId = JSON.parse(options.body).id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url === '/api/demo-payment') return new Promise((resolve) => (releaseDemo = () => resolve(json(202, { demo: 'sending' }))));
      if (url === `/api/orders/${orderId}/refund`) {
        return new Promise((resolve) => (releaseRefund = () => resolve(json(202, { ...orderState, state: 'refund', refund: { status: 'sending', zatoshis: '90000' } }))));
      }
      if (url === `/api/orders/${orderId}` && options.method === 'DELETE') return json(200, { state: 'deleted' });
      if (url === `/api/orders/${orderId}`) return json(200, orderState);
      return json(404, { error: 'not_found' });
    },
  });

  page.setManualTimers(true);
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('demo').hidden, 'demo button');

  const demoClick = page.$('demo-pay').click();
  await page.waitUntil(() => typeof releaseDemo === 'function', 'demo-payment in flight');
  await page.$('cancel').click();
  releaseDemo();
  await demoClick;
  assert.equal(page.$('step-write').hidden, false, 'user must stay on step 1 after cancel');
  assert.equal(page.$('step-pay').hidden, true);

  // Repeat for refund in flight.
  orderState = { state: 'underpaid', zatoshis: '160000', receivedZatoshis: '100000', refundableZatoshis: '90000' };
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('refund').hidden, 'refund form');
  page.$('refund-address').value = encodeUnifiedAddress('utest', [{ typecode: 0x03, bytes: new Uint8Array(43).fill(0x55) }]);
  const refundClick = page.$('refund-send').click();
  await page.waitUntil(() => typeof releaseRefund === 'function', 'refund in flight');
  await page.$('cancel').click();
  releaseRefund();
  await refundClick;
  assert.equal(page.$('step-write').hidden, false);
  assert.equal(page.$('step-pay').hidden, true);
});

test('slow example fetch never overwrites typed contract or hijacks step 2, and locks one language', async (t) => {
  let releaseUseExample;
  let releaseSeeExample;
  const askedReviews = [];
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') {
        if (!releaseUseExample) {
          return new Promise((resolve) => (releaseUseExample = () => resolve(new Response(SAMPLE_RU, { status: 200 }))));
        }
        return new Response(SAMPLE_RU, { status: 200 });
      }
      if (url.startsWith('/samples/review-')) {
        askedReviews.push(url);
        return new Promise((resolve) =>
          (releaseSeeExample = () =>
            resolve(json(200, { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' }))),
        );
      }
      return json(404, { error: 'not_found' });
    },
  });

  // 1) Slow Use-the-example must not overwrite text typed by the user while waiting.
  const useClick = page.$('use-example').click();
  await page.waitUntil(() => typeof releaseUseExample === 'function', 'use-example in flight');
  const ownText = 'Мой собственный договор аренды квартиры в городе Алматы на двенадцать месяцев без залога и штрафов.';
  page.$('source').value = ownText;
  await page.$('source').dispatch('input');
  releaseUseExample();
  await useClick;
  assert.equal(page.$('source').value, ownText, 'late sample must not overwrite user text');

  // 2) Slow See-finished-review must not hijack step 2 if user moved on.
  const seeClick = page.$('see-example').click();
  await page.waitUntil(() => typeof releaseSeeExample === 'function', 'see-example in flight');
  await page.languageButton('kk').click();
  await page.$('to-review').click();
  releaseSeeExample();
  await seeClick;
  assert.equal(askedReviews[0], '/samples/review-ru.json', 'source and review must lock to same language');
  assert.equal(page.$('step-review').hidden, false, 'late example must not hijack step 2');
  assert.equal(page.$('step-result').hidden, true);
});

test('reloading a completed order opens step 4 directly without flashing step 3, and corrupt sessionStorage recovers', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const review = { isContract: true, documentType: 'Аренда', summary: 'Ок.', findings: [], missing: [], costCents: 2, model: 'm' };
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  let releasePoll;

  // 1) Corrupt sessionStorage must not brick page boot.
  const brokenStorage = new Map([['sybyr-order', '{corrupt json']]);
  const clean = await openPage(t, {
    initialStorage: brokenStorage,
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  assert.equal(clean.$('step-write').hidden, false);
  assert.equal(brokenStorage.has('sybyr-order'), false, 'corrupt storage must be cleared');
  await clean.close();

  // 2) Reloading a done order must stay off step 3 until the server answers, then open step 4.
  const doneStorage = new Map([
    ['sybyr-order', JSON.stringify({ id, key: toBase64Url(key), entries: [], address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test', done: true })],
  ]);
  const reloaded = await openPage(t, {
    initialStorage: doneStorage,
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) return new Promise((resolve) => (releasePoll = () => resolve(json(200, { state: 'done', answer, txids: [] }))));
      return json(404, { error: 'not_found' });
    },
  });
  await reloaded.waitUntil(() => typeof releasePoll === 'function', 'done reload poll');
  assert.equal(reloaded.$('step-pay').hidden, true, 'must not flash payment QR when reloading a finished review');
  releasePoll();
  await reloaded.waitUntil(() => !reloaded.$('step-result').hidden, 'step 4 opened');
});

test('step 1 runs the offline quick check immediately, translates reasons, and step 2 shows a short summary', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, { ...INFO, aiDown: true });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      return json(404, { error: 'not_found' });
    },
  });

  // Step 1: pasting or inserting the example immediately triggers the free quick check.
  await page.$('use-example').click();
  await page.waitUntil(() => !page.$('quick-check').hidden, 'step 1 quick-check box');
  assert.equal(page.$('step-write').hidden, false, 'quick check appears already on step 1');
  assert.equal(page.$('quick-check').open, false, 'stays collapsed so step 1 stays compact');
  assert.equal(page.$('quick-check').dataset.highlight, 'true');
  assert.ok(page.$('quick-summary').textContent.includes('7'));
  assert.equal(page.$('quick-list').children.length, 7);

  // Language switch re-translates both summary and per-finding reasons.
  await page.languageButton('en').click();
  assert.ok(page.$('quick-summary').textContent.includes('Quick check without AI'));
  await page.languageButton('kk').click();
  assert.ok(page.$('quick-summary').textContent.includes('ЖИ-сыз жылдам тексеру'));

  // Step 2: shows only a short summary note instead of repeating the whole quick-check box.
  await page.languageButton('ru').click();
  await page.$('to-review').click();
  assert.equal(page.$('step-review').hidden, false);
  assert.equal(page.$('review-quick-note').hidden, false);
  assert.ok(page.$('review-quick-note').textContent.includes('7'));

  // Header tagline does not duplicate the whisper kicker.
  assert.ok(!TEXTS.ru.tagline.includes('шёпот'));
  assert.ok(!TEXTS.en.tagline.toLowerCase().includes('whisper'));
  assert.equal(page.$('facts').hidden, false);
});

test('leaving step 1 while the example is still loading does not lock its buttons', async (t) => {
  const waiting = [];
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      return new Promise((resolve) => waiting.push(() => resolve(new Response(SAMPLE_RU, { status: 200 }))));
    },
  });
  page.$('source').value = 'Аренда квартиры. '.repeat(10);
  const loading = page.$('use-example').click();
  const reading = page.$('see-example').click();
  await page.$('to-review').click();
  await page.$('back').click();
  for (const go of waiting) go();
  await Promise.all([loading, reading]);
  assert.match(page.$('source').value, /^Аренда/, 'a late answer must not replace the text');
  assert.equal(page.$('step-write').hidden, false);
  for (const id of ['use-example', 'see-example', 'open-file', 'hero-example']) assert.equal(page.$(id).disabled, false, id);
});

test('first-screen four-views panel computes real redact() and AES-GCM seal() locally with zero network calls', async (t) => {
  const requests = [];
  const page = await openPage(t, {
    fetch: async (url) => {
      requests.push(url);
      if (url === '/api/info') return json(200, INFO);
      return json(404, { error: 'not_found' });
    },
  });

  await page.waitUntil(() => !page.$('view-live-tag').hidden, 'live AES-GCM tag computed');
  const firstTag = page.$('view-live-tag').textContent;
  assert.match(firstTag, /^AES-GCM: [A-Za-z0-9_-]{12}…$/);
  assert.equal(page.$('view-stage').dataset.view, 'you');
  assert.equal(page.$('view-tab-you').getAttribute('aria-selected'), 'true');
  assert.equal(page.$('route-you').dataset.active, 'true');
  assert.ok(page.$('view-body').textContent.includes('Сериков Алмас Болатұлы'));

  // Switch to Server view: real base64url ciphertext + 16-block seal + 0 bytes of key.
  await page.$('view-tab-server').click();
  assert.equal(page.$('view-stage').dataset.view, 'server');
  assert.equal(page.$('view-tab-server').getAttribute('aria-selected'), 'true');
  assert.equal(page.$('view-tab-you').getAttribute('aria-selected'), 'false');
  assert.equal(page.$('route-server').dataset.active, 'true');
  assert.equal(page.$('view-cipher-meta').hidden, false);
  assert.equal(page.$('view-seal-grid').children.length, 16);
  const cipher1 = page.$('view-body').textContent;
  assert.match(cipher1, /^[A-Za-z0-9_-]+…$/);
  assert.ok(!cipher1.includes('Сериков'), 'ciphertext must not leak personal names');
  assert.ok(!cipher1.includes('Депозит'), 'ciphertext must not leak contract terms');

  // Mutating 1 letter immediately scrambles AES-256-GCM ciphertext locally.
  await page.$('view-mutate').click();
  await page.waitUntil(() => page.$('view-body').textContent !== cipher1, 'ciphertext changed after 1-letter edit');
  assert.notEqual(page.$('view-live-tag').textContent, firstTag);

  // Keyboard navigation moves from Server -> Zcash chain -> AI redacted view.
  await page.$('view-tab-server').dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(page.$('view-stage').dataset.view, 'chain');
  assert.equal(page.$('route-chain').dataset.active, 'true');
  assert.ok(page.$('view-body').textContent.includes('Ironwood (shielded)'));
  assert.ok(page.$('view-body').textContent.includes('████████'));

  await page.$('view-tab-chain').dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(page.$('view-stage').dataset.view, 'ai');
  assert.equal(page.$('route-ai').dataset.active, 'true');
  assert.ok(!page.$('view-body').textContent.includes('Сериков'), 'AI view must redact personal names');
  // Real bars, not the bare placeholders of the text that is sent.
  const bars = page.$('view-body').children.filter((node) => node?.className?.includes('bar-demo'));
  assert.deepEqual(bars.map((node) => node.textContent), ['ИМЯ', 'ИИН', 'ТЕЛЕФОН']);
  assert.ok(!page.$('view-body').textContent.includes('[ИМЯ_1]'));
  assert.ok(page.$('view-body').textContent.includes('Депозит'));

  // Language switch translates labels while preserving the visitor's custom edit.
  const customValue = page.$('view-input').value;
  await page.languageButton('en').click();
  await page.waitUntil(() => page.$('view-stage-title').textContent.includes('AI after payment'), 'English stage title');
  assert.equal(page.$('view-input').value, customValue, 'custom text must not be wiped on language switch');

  // Everything happened locally: only the boot /api/info request ever left the browser.
  assert.deepEqual(requests, ['/api/info']);
});

test('first-screen four-views translates default excerpt across RU/KK/EN when untouched', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  await page.waitUntil(() => !page.$('view-live-tag').hidden, 'initial seal');
  assert.ok(page.$('view-input').value.includes('Арендатор'));

  await page.languageButton('kk').click();
  await page.waitUntil(() => page.$('view-input').value.includes('Жалға алушы'), 'Kazakh default excerpt');

  await page.languageButton('en').click();
  await page.waitUntil(() => page.$('view-input').value.includes('Tenant Almas Serikov'), 'English default excerpt');
});

test('header chain tip shows live Zcash block height and stays hidden when block is null', async (t) => {
  let block = null;
  const page = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, { ...INFO, block }) : json(404, { error: 'not_found' })),
  });
  await page.waitUntil(() => !page.$('economics').hidden, 'info loaded');
  assert.equal(page.$('chain-tip').hidden, true, 'must hide tip pill when block is null');

  block = 4_764_268;
  const live = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, { ...INFO, block }) : json(404, { error: 'not_found' })),
  });
  await live.waitUntil(() => !live.$('chain-tip').hidden, 'chain tip shown');
  assert.equal(live.$('chain-tip-text').textContent, 'Zcash testnet · блок 4\u00a0764\u00a0268');

  await live.languageButton('en').click();
  assert.equal(live.$('chain-tip-text').textContent, 'Zcash testnet · block 4\u00a0764\u00a0268');
  await live.languageButton('kk').click();
  assert.equal(live.$('chain-tip-text').textContent, 'Zcash testnet · блок 4\u00a0764\u00a0268');
});

test('order journal grows live on step 3 with real times, block and explorer link, then carries over to step 4', async (t) => {
  const t1 = new Date(2026, 11, 20, 14, 2, 7).getTime();
  const t2 = new Date(2026, 11, 20, 14, 2, 31).getTime();
  const t3 = new Date(2026, 11, 20, 14, 3, 20).getTime();
  const t4 = new Date(2026, 11, 20, 14, 3, 38).getTime();
  const txid = 'f'.repeat(64);

  let orderKey = null;
  let stage = 'waiting';
  const page = await openPage(t, {
    fetch: async (url, options) => {
      if (url === '/api/info') return json(200, { ...INFO, block: 4_764_268 });
      if (url === '/api/orders' && options?.method === 'POST') {
        return json(201, { address: `utest1${'q'.repeat(70)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/')) {
        if (stage === 'waiting') {
          return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', txids: [], block: null, times: { created: t1 } });
        }
        if (stage === 'seen') {
          return json(200, { state: 'seen', zatoshis: '160000', receivedZatoshis: '160000', txids: [], block: null, times: { created: t1, seen: t2 } });
        }
        if (stage === 'paid') {
          return json(200, {
            state: 'paid',
            zatoshis: '160000',
            receivedZatoshis: '160000',
            txids: [txid],
            block: 4_764_268,
            times: { created: t1, seen: t2, paid: t3 },
          });
        }
        const sealedAnswer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify({
          isContract: true,
          documentType: 'Аренда',
          summary: 'Есть риски.',
          findings: [],
          missing: [],
          costCents: 3,
          model: 'test-model',
        })));
        return json(200, {
          state: 'done',
          answer: sealedAnswer,
          zatoshis: '160000',
          receivedZatoshis: '160000',
          txids: [txid],
          block: 4_764_268,
          times: { created: t1, seen: t2, paid: t3, answered: t4 },
        });
      }
      return json(404, { error: 'not_found' });
    },
  });

  page.setManualTimers(true);
  page.$('source').value = SAMPLE_RU;
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(
    () => !page.$('step-pay').hidden && page.$('pay-journal-list').textContent.includes('14:02:07'),
    'initial journal entry from server',
  );

  const savedOrder = JSON.parse(page.storage.get('sybyr-order'));
  orderKey = Uint8Array.from(Buffer.from(savedOrder.key.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));

  assert.equal(page.$('pay-journal').hidden, false);
  assert.ok(page.$('pay-journal-list').textContent.includes('14:02:07'));
  assert.ok(!page.$('pay-journal-list').textContent.includes('14:02:31'), 'must not invent future events');

  stage = 'seen';
  await page.fireUntil(() => page.$('pay-journal-list').children.length === 2, 'seen journal entry');
  assert.ok(page.$('pay-journal-list').textContent.includes('14:02:31'));

  stage = 'paid';
  await page.fireUntil(() => page.$('pay-journal-list').children.length === 3, 'paid journal entry with block');
  const paidRow = page.$('pay-journal-list').children[2].textContent;
  assert.ok(paidRow.includes('14:03:20'));
  assert.ok(paidRow.includes('4\u00a0764\u00a0268'));
  assert.ok(paidRow.includes(txid.slice(0, 12)));

  stage = 'done';
  await page.fireUntil(() => !page.$('step-result').hidden, 'finished review');
  assert.equal(page.$('result-journal').hidden, false);
  assert.equal(page.$('result-journal-list').children.length, 4);
  const fullText = page.$('result-journal-list').textContent;
  assert.ok(fullText.includes('14:02:07'));
  assert.ok(fullText.includes('14:02:31'));
  assert.ok(fullText.includes('14:03:20'));
  assert.ok(fullText.includes('4\u00a0764\u00a0268'));
  assert.ok(fullText.includes('14:03:38'));

  // Language switch re-translates the finished journal cleanly.
  await page.languageButton('en').click();
  assert.ok(page.$('result-journal-list').textContent.includes('Block 4\u00a0764\u00a0268'));
  assert.ok(page.$('result-journal-list').textContent.includes('AI replied, contract erased from server'));

  // Starting a new order clears both journals.
  await page.$('new-order').click();
  assert.equal(page.$('pay-journal').hidden, true);
  assert.equal(page.$('result-journal').hidden, true);
  assert.equal(page.$('result-journal-list').children.length, 0);
});

test('saved example review never shows a fabricated event journal', async (t) => {
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  const page = await openPage(t, {
    search: '?example=ru',
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, sampleReview);
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('step-result').hidden, 'example opened');
  assert.equal(page.$('receipt').hidden, true);
  assert.equal(page.$('result-journal').hidden, true);
});

test('the block in the header keeps up with the chain while the page is looked at', async (t) => {
  let block = 4_764_268;
  let asked = 0;
  const page = await openPage(t, {
    fetch: async () => {
      asked += 1;
      return json(200, { ...INFO, block });
    },
  });
  const shown = () => page.$('chain-tip-text').textContent.replace(/\s/g, '');
  await page.waitUntil(() => shown().includes('4764268'), 'the first block');
  block += 1;
  page.everyInterval();
  await page.waitUntil(() => shown().includes('4764269'), 'the next block');

  const before = asked;
  document.hidden = true;
  page.everyInterval();
  await page.tick();
  assert.equal(asked, before, 'a hidden tab asks nothing');
});

test('blocked sessionStorage never crashes the page and warns honestly on step 3', async (t) => {
  let state = 'waiting';
  const page = await openPage(t, {
    blockStorage: true,
    fetch: async (url, options) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/api/orders' && options?.method === 'POST') {
        return json(201, { address: `utest1${'q'.repeat(70)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/') && options?.method === 'DELETE') return json(200, { state: 'deleted' });
      if (url.startsWith('/api/orders/')) {
        return json(200, { state, zatoshis: '160000', receivedZatoshis: state === 'waiting' ? '0' : '160000', txids: [] });
      }
      return json(404, { error: 'not_found' });
    },
  });

  // Page booted cleanly even though sessionStorage.getItem threw SecurityError.
  assert.equal(page.$('step-write').hidden, false);
  page.setManualTimers(true);
  page.$('source').value = SAMPLE_RU;
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'step 3 opened with blocked storage');

  assert.equal(page.$('storage-warning').hidden, false, 'must warn user not to close or refresh the tab');
  assert.ok(page.$('storage-warning').textContent.includes('не закрывайте'));
  assert.ok(page.$('journey-current').textContent.includes(TEXTS.ru.journey2Title));
  assert.equal(page.$('journey-current').dataset.state, 'active');

  // Active stage caption updates as payment progresses and translates across languages.
  state = 'seen';
  await page.fireUntil(() => page.$('journey-current').textContent.includes(TEXTS.ru.journey3Title), 'seen active caption');
  state = 'underpaid';
  await page.fireUntil(() => page.$('journey-current').dataset.state === 'problem', 'problem caption');
  await page.languageButton('en').click();
  assert.ok(page.$('storage-warning').textContent.includes('do not close or refresh'));

  // Cancel works cleanly even when sessionStorage.removeItem throws SecurityError.
  await page.$('cancel').click();
  assert.equal(page.$('step-write').hidden, false);
  assert.equal(page.$('storage-warning').hidden, true);
});

test('share panel creates a zero-server #share link with redacted names by default and opens it cleanly', async (t) => {
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  // The AI may mention a hidden person by the placeholder it was given.
  sampleReview.summary = `[ИМЯ_1] рискует депозитом. ${sampleReview.summary}`;
  const person = redact(SAMPLE_RU.trim()).entries.find(({ token }) => token === '[ИМЯ_1]').value;
  const page = await openPage(t, {
    search: '?example=ru',
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, sampleReview);
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('step-result').hidden, 'example opened');
  assert.equal(page.$('to-share').hidden, false);

  await page.$('to-share').click();
  assert.equal(page.$('share').hidden, false);

  const findById = (root, id) => {
    if (!root || typeof root !== 'object') return null;
    if (root.id === id) return root;
    for (const child of root.children ?? []) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  };

  await page.waitUntil(() => Boolean(findById(page.$('share'), 'share-url')?.value), 'share url encoded');
  const urlNode = findById(page.$('share'), 'share-url');
  const lengthNode = findById(page.$('share'), 'share-length');
  const namesToggle = findById(page.$('share'), 'share-include-names');
  assert.equal(namesToggle.checked, false, 'personal names must be hidden by default');
  // What counts is inside the link.
  const inside = async () => JSON.stringify(await decodeShareFragment(urlNode.value.slice(urlNode.value.indexOf('#'))));
  assert.ok(page.$('report').textContent.includes(person), 'the owner sees the name');
  assert.ok(!(await inside()).includes(person), 'the link does not');
  const closed = urlNode.value;
  const copyBtn = findById(page.$('share'), 'share-copy');
  namesToggle.checked = true;
  await namesToggle.dispatch('change');
  await page.waitUntil(() => Boolean(urlNode.value) && urlNode.value !== closed, 'a link with names');
  assert.ok((await inside()).includes(person), 'only after the owner opened it');
  // Unchecking names immediately clears the link and disables copy before async re-encoding finishes.
  namesToggle.checked = false;
  namesToggle.dispatch('change');
  assert.equal(urlNode.value, '', 'stale link with real names must clear immediately on uncheck');
  assert.equal(copyBtn.disabled, true, 'copy button must disable while re-encoding');
  await page.waitUntil(() => urlNode.value === closed, 'the first link again');
  assert.equal(copyBtn.disabled, false);
  assert.equal(lengthNode.dataset.tone, 'good');
  const fullShareUrl = urlNode.value;
  assert.ok(fullShareUrl.includes('#share=z.'));
  assert.ok(fullShareUrl.length <= 4_096);
  await page.close();

  // Open the shared link in a fresh browser tab that already has its own saved order.
  const ownStorage = new Map([['sybyr-order', JSON.stringify({ id: 'own-order', key: 'own-key' })]]);
  const requests = [];
  const recipient = await openPage(t, {
    hash: fullShareUrl.slice(fullShareUrl.indexOf('#')),
    initialStorage: ownStorage,
    fetch: async (url) => {
      requests.push(url);
      if (url === '/api/info') return json(200, INFO);
      return json(404, { error: 'not_found' });
    },
  });
  await recipient.waitUntil(() => !recipient.$('step-result').hidden, 'shared review opened');
  assert.equal(recipient.$('shared-note').hidden, false, 'must warn that shared link is an unverified copy');
  assert.equal(recipient.$('receipt').hidden, true);
  assert.equal(recipient.$('backup').hidden, true);
  assert.equal(recipient.$('recovered-note').hidden, true);
  assert.equal(recipient.$('example-note').hidden, true);
  assert.ok(recipient.$('report').textContent.includes(sampleReview.documentType));
  assert.deepEqual(requests, ['/api/info'], 'shared fragment must never be sent to the server');

  // Discarding a shared copy must NOT erase the visitor's own saved order in sessionStorage.
  await recipient.$('new-order').click();
  assert.equal(recipient.$('step-write').hidden, false);
  assert.equal(ownStorage.has('sybyr-order'), true, 'opening or closing a shared link must preserve own order');
  await recipient.close();

  // Corrupted shared link fails cleanly with an alert.
  const broken = await openPage(t, {
    hash: '#share=z.corrupt_payload',
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  await broken.waitUntil(() => !broken.$('alert').hidden, 'invalid share alert');
  assert.equal(broken.$('step-write').hidden, false);
});

test('four-views handles double-clicks, language switch mid-seal, 200 KB paste cap, and raw HTML safely', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  await page.waitUntil(() => !page.$('view-live-tag').hidden, 'initial four-views seal');

  // Double-clicking a tab stays consistent and does not corrupt state.
  await page.$('view-tab-server').click();
  await page.$('view-tab-server').click();
  assert.equal(page.$('view-stage').dataset.view, 'server');
  const firstCipher = page.$('view-body').textContent;
  assert.ok(firstCipher.length > 40);

  // Switching language mid-recompute updates labels at once and settles on the final language.
  const langEn = page.languageButton('en').click();
  const langKk = page.languageButton('kk').click();
  await Promise.all([langEn, langKk]);
  await page.waitUntil(() => page.$('view-stage-title').textContent === TEXTS.kk.viewTitleServer, 'kk title');
  await page.waitUntil(() => !page.$('view-live-tag').hidden && page.$('view-body').textContent.length > 40, 'kk cipher');
  assert.equal(page.$('view-input').value, TEXTS.kk.viewDefaultText);

  // Pasting 200 KB into #view-input is capped to MAX_VIEW_CHARS (360) instead of freezing the page.
  page.$('view-input').value = `Айгуль ИИН 900101300123 ${'А'.repeat(200_000)}`;
  await page.$('view-input').dispatch('input');
  assert.equal(page.$('view-input').value.length, 360);
  await page.waitUntil(() => !page.$('view-live-tag').hidden, 'capped text sealed');
  const customCipher = page.$('view-live-tag').textContent;

  // Switching language with custom text keeps the same ciphertext instead of re-sealing needlessly.
  await page.languageButton('en').click();
  assert.equal(page.$('view-stage-title').textContent, TEXTS.en.viewTitleServer);
  assert.equal(page.$('view-live-tag').textContent, customCipher);

  // Raw HTML pasted into #view-input stays plain text across every view (no script/img nodes).
  const payload = '<img src=x onerror=alert(1)><script>alert(1)</script> ИИН 900101300123';
  page.$('view-input').value = payload;
  await page.$('view-input').dispatch('input');
  await page.waitUntil(() => !page.$('view-live-tag').hidden, 'html payload sealed');
  const collectTags = (node) => [
    ...(node.tagName ? [node.tagName.toLowerCase()] : []),
    ...(node.children ?? []).flatMap((child) => (typeof child === 'string' ? [] : collectTags(child))),
  ];
  for (const view of ['you', 'ai', 'server', 'chain']) {
    await page.$(`view-tab-${view}`).click();
    const tags = collectTags(page.$('view-body'));
    assert.equal(tags.includes('script'), false, `${view} must never create <script>`);
    assert.equal(tags.includes('img'), false, `${view} must never create <img>`);
  }
  await page.$('view-tab-you').click();
  assert.ok(page.$('view-body').textContent.includes('<script>alert(1)</script>'));
});

test('page survives backwards clock, missing times, chain reorgs, and legacy/corrupt sessionStorage orders', async (t) => {
  const { createOrderKey, deriveOrderId, seal, toBase64Url } = await import('../src/shared/envelope.js');
  const realKey = createOrderKey();
  const realId = await deriveOrderId(realKey);
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  const sealedAnswer = toBase64Url(await seal(realKey, 'answer', JSON.stringify(sampleReview)));

  // 1. Legacy v0.1 sessionStorage order (no entries, no sent, no sealedAt, no times, no block, no demoPaid).
  let currentBlock = 4_764_300;
  let orderResp = { state: 'seen', zatoshis: '160000', receivedZatoshis: '160000', txids: [] }; // Notice: NO times!
  const legacyStorage = new Map([
    [
      'sybyr-order',
      JSON.stringify({
        id: realId,
        key: toBase64Url(realKey),
        address: `utest1${'q'.repeat(70)}`,
        zatoshis: '160000',
        network: 'test',
      }),
    ],
  ]);

  const savedDateNow = Date.now;
  let fakeNow = savedDateNow();
  Date.now = () => fakeNow;
  t.after(() => {
    Date.now = savedDateNow;
  });

  const page = await openPage(t, {
    initialStorage: legacyStorage,
    fetch: async (url) => {
      if (url === '/api/info') return json(200, { ...INFO, block: currentBlock });
      if (url === `/api/orders/${realId}`) return json(200, orderResp);
      return json(404, { error: 'not_found' });
    },
  });

  // Boots cleanly onto step 3 without crashing despite missing legacy fields and missing times.
  await page.waitUntil(() => !page.$('step-pay').hidden, 'legacy order opened step 3');
  await page.waitUntil(() => page.$('chain-tip-text').textContent.includes('4\u00a0764\u00a0300'), 'initial tip');
  assert.equal(page.$('evidence').hidden, true, 'evidence hides cleanly when legacy order lacks sent');
  assert.equal(page.$('pay-journal').hidden, true, 'journal hides cleanly when order has neither times nor sealedAt');

  // Chain reorg: block drops from 4 764 300 to 4 764 298 — header and journal reflect lower height cleanly.
  currentBlock = 4_764_298;
  page.everyInterval();
  await page.waitUntil(() => page.$('chain-tip-text').textContent.includes('4\u00a0764\u00a0298'), 'reorged tip');

  // Clock turned backwards by 1 hour + skewed server times + out-of-range 1e20 timestamp never crash or show NaN.
  fakeNow -= 3_600_000;
  orderResp = {
    state: 'paid',
    zatoshis: '160000',
    receivedZatoshis: '160000',
    block: 4_764_298,
    txids: ['b'.repeat(64)],
    times: { created: 1_766_200_900_000, seen: 1_766_200_300_000, paid: 1_766_200_100_000, answered: 1e20 },
  };
  await page.waitUntil(() => !page.$('pay-journal').hidden && page.$('pay-journal-list').children.length === 3, 'skewed journal');
  assert.equal(page.$('pay-journal-list').textContent.includes('NaN'), false, 'never renders NaN clock');
  assert.ok(page.$('pay-journal-list').textContent.includes('4\u00a0764\u00a0298'));

  // Order finishes -> step 4 opens cleanly even without entries in legacy sessionStorage.
  orderResp = {
    state: 'done',
    answer: sealedAnswer,
    block: 4_764_298,
    txids: ['b'.repeat(64)],
    times: null,
  };
  await page.waitUntil(() => !page.$('step-result').hidden, 'legacy order reached step 4');
  assert.equal(page.$('receipt').hidden, false);
  assert.equal(page.$('result-journal').hidden, true);

  // 2. Corrupt sessionStorage with broken zatoshis recovers paid order by id+key without crashing BigInt().
  const brokenPaymentStorage = new Map([
    [
      'sybyr-order',
      JSON.stringify({
        id: realId,
        key: toBase64Url(realKey),
        address: `utest1${'q'.repeat(70)}`,
        zatoshis: 'NOT_A_NUMBER',
        network: 'test',
        entries: 'not-an-array',
      }),
    ],
  ]);
  const recovered = await openPage(t, {
    initialStorage: brokenPaymentStorage,
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${realId}`) return json(200, { state: 'done', answer: sealedAnswer, txids: null });
      return json(404, { error: 'not_found' });
    },
  });
  await recovered.waitUntil(() => !recovered.$('step-result').hidden, 'broken payment fields still recovered done order');

  // 3. Totally unusable sessionStorage entry (bad key) is wiped cleanly and boots to step 1.
  const garbageStorage = new Map([['sybyr-order', JSON.stringify({ id: 42, key: 'not-32-bytes' })]]);
  const clean = await openPage(t, {
    initialStorage: garbageStorage,
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  assert.equal(clean.$('step-write').hidden, false);
  assert.equal(garbageStorage.has('sybyr-order'), false, 'corrupt storage entry was cleaned up');
});

test('partial and empty shared links disclose omitted findings and never claim a contract is safe', async (t) => {
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  const total = sampleReview.findings.length;
  const page = await openPage(t, {
    search: '?example=ru',
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, sampleReview);
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('step-result').hidden, 'example opened');
  await page.$('to-share').click();

  const findById = (root, id) => {
    if (!root || typeof root !== 'object') return null;
    if (root.id === id) return root;
    for (const child of root.children ?? []) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  };
  const collectCheckboxes = (root) => {
    if (!root || typeof root !== 'object') return [];
    const own = root.tagName === 'INPUT' && root.type === 'checkbox' && root.id !== 'share-include-names' ? [root] : [];
    return [...own, ...(root.children ?? []).flatMap(collectCheckboxes)];
  };

  await page.waitUntil(() => Boolean(findById(page.$('share'), 'share-url')?.value), 'initial share url');
  const urlNode = findById(page.$('share'), 'share-url');
  const copyBtn = findById(page.$('share'), 'share-copy');
  const lengthNode = findById(page.$('share'), 'share-length');
  const boxes = collectCheckboxes(page.$('share'));
  assert.equal(boxes.length, total);

  // Unticking every finding refuses to build a misleading zero-finding link.
  for (const box of boxes) {
    box.checked = false;
    await box.dispatch('change');
  }
  assert.equal(urlNode.value, '');
  assert.equal(copyBtn.disabled, true);
  assert.equal(lengthNode.textContent, TEXTS.ru.shareNone);

  // Ticking only 2 of 7 findings builds a partial link that tells the recipient 2 of 7 were included.
  boxes[0].checked = true;
  await boxes[0].dispatch('change');
  boxes[1].checked = true;
  await boxes[1].dispatch('change');
  await page.waitUntil(() => urlNode.value.includes('#share='), 'partial share url');
  assert.equal(copyBtn.disabled, false);
  const partialHash = urlNode.value.slice(urlNode.value.indexOf('#'));
  await page.close();

  const recipient = await openPage(t, {
    hash: partialHash,
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  await recipient.waitUntil(() => !recipient.$('step-result').hidden, 'partial link opened');
  assert.ok(recipient.$('shared-note').textContent.includes(`2 из ${total}`), 'recipient must see 2 of N');
  await recipient.languageButton('en').click();
  assert.ok(recipient.$('shared-note').textContent.includes(`2 of ${total}`), 'translated partial warning');
  await recipient.close();

  // Even a hand-crafted untrusted #share= link with 0 findings must NEVER print "No dangerous clauses found."
  const emptyPayload = { v: 1, l: 'ru', t: 'Договор аренды', m: 'Краткий вывод.', f: [], x: [], r: true };
  const emptyHash = `#share=u.${toBase64Url(new TextEncoder().encode(JSON.stringify(emptyPayload)))}`;
  const spoofed = await openPage(t, {
    hash: emptyHash,
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  await spoofed.waitUntil(() => !spoofed.$('step-result').hidden, 'empty shared link opened');
  assert.equal(spoofed.$('report').textContent.includes(TEXTS.ru.noFindings), false, 'must never claim no dangerous clauses');
  assert.ok(spoofed.$('report').textContent.includes(TEXTS.ru.sharedNoFindings), 'must state findings were not included');
});

test('step 1 shows live tenge price pitch and #who states UFVK view-only wallet and timing honesty', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, { ...INFO, tenge: 650 }) : json(404, { error: 'not_found' })),
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'price pitch loaded');
  assert.ok(page.$('price-pitch').textContent.includes('650\u00a0₸'));
  assert.ok(page.$('who-wallet').textContent.includes('UFVK'));
  assert.ok(TEXTS.ru.seesServerText.includes('сопоставить'));

  await page.languageButton('kk').click();
  assert.ok(page.$('price-pitch').textContent.includes('650\u00a0₸'));
  assert.ok(page.$('who-wallet').textContent.includes('UFVK'));

  await page.languageButton('en').click();
  assert.ok(page.$('price-pitch').textContent.includes('650\u00a0₸'));
  assert.ok(page.$('who-wallet').textContent.includes('UFVK'));
  await page.close();

  // When /api/info fails, #price-pitch stays hidden instead of rendering an empty currency string.
  const offline = await openPage(t, {
    fetch: async () => json(503, { error: 'unavailable' }),
  });
  await offline.tick();
  assert.equal(offline.$('price-pitch').hidden, true);
  assert.ok(!offline.$('to-payment').textContent.includes('('), 'no empty brackets before the price is known');
});

test('version diff works offline on step 1 and step 4 with zero network calls, zero storage, and safe textContent', async (t) => {
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  const requests = [];
  const storage = new Map();
  const page = await openPage(t, {
    search: '?example=ru',
    initialStorage: storage,
    fetch: async (url) => {
      requests.push(url);
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, sampleReview);
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('step-result').hidden, 'example opened');
  const reqCountBefore = requests.length;

  const findById = (root, id) => {
    if (!root || typeof root !== 'object') return null;
    if (root.id === id) return root;
    for (const child of root.children ?? []) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  };
  const collectTags = (node) => [
    ...(node?.tagName ? [node.tagName.toLowerCase()] : []),
    ...(node?.children ?? []).flatMap((child) => (typeof child === 'string' ? [] : collectTags(child))),
  ];

  // Open Step 4 version diff: automatically uses the loaded example contract as base.
  assert.equal(page.$('to-diff').hidden, false);
  await page.$('to-diff').click();
  assert.equal(page.$('result-diff-wrap').hidden, false);
  assert.equal(findById(page.$('result-diff'), 'result-diff-base-note').hidden, false);

  const newBox = findById(page.$('result-diff'), 'result-diff-new');
  const output = findById(page.$('result-diff'), 'result-diff-output');
  const revised = SAMPLE_RU
    .replace(
      'Депозит не возвращается ни при каких обстоятельствах.',
      'Депозит возвращается в течение 5 рабочих дней.',
    )
    + '\n5.2. Арендодатель вправе удерживать паспорт <script>alert(1)</script> до выезда.';
  newBox.value = revised;
  await newBox.dispatch('input');

  // Shows no-longer-flagged traps with replacement clause, newly appeared trap, stayed traps — with zero network or storage writes.
  assert.ok(output.textContent.includes(TEXTS.ru.quickReasons.non_refundable), 'shows no-longer-flagged deposit trap');
  assert.ok(output.textContent.includes('возвращается в течение 5 рабочих дней'), 'shows what stands in place of removed trap');
  assert.ok(output.textContent.includes(TEXTS.ru.quickReasons.withhold_documents), 'shows snuck-in passport trap');
  assert.ok(output.textContent.includes('Больше не находим'), 'uses honest non-reassuring heading');
  assert.ok(output.textContent.includes('Появились или изменились, прочитайте'), 'shows appeared heading');
  assert.equal(collectTags(output).includes('script'), false, 'HTML in revised contract must stay inert text');
  assert.equal(requests.length, reqCountBefore, 'version diff must send zero requests');
  assert.equal(storage.size, 0, 'version diff must save nothing to sessionStorage');

  // Homoglyph attack in revised version warns explicitly about mixed alphabets.
  newBox.value = SAMPLE_RU.replace('Депозит', 'Дeпозит');
  await newBox.dispatch('input');
  assert.ok(output.textContent.includes('смешаны алфавиты') && output.textContent.includes('Дeпозит'));

  // Over-limit text warns honestly on line 1 and NEVER says "Различий в тексте не найдено".
  const hugeText = 'а. '.repeat(40_500);
  await page.$('new-order').click();
  assert.equal(page.$('step-write').hidden, false);
  const wOld = findById(page.$('write-diff'), 'write-diff-old');
  const wNew = findById(page.$('write-diff'), 'write-diff-new');
  const wOut = findById(page.$('write-diff'), 'write-diff-output');
  wOld.value = hugeText;
  await wOld.dispatch('input');
  wNew.value = `${hugeText} Депозит не возвращается.`;
  await wNew.dispatch('input');
  assert.ok(wOut.textContent.includes('120000'));
  assert.equal(wOut.textContent.includes(TEXTS.ru.diffIdentical), false, 'truncated diff must never claim identical');

  // Step 1 version diff also works standalone across RU/KK/EN without touching the server.
  wOld.value = '1. Deposit is non-refundable under any circumstances.';
  await wOld.dispatch('input');
  wNew.value = '2. Deposit is refunded within 5 business days after move-out.';
  await wNew.dispatch('input');
  await page.languageButton('kk').click();
  assert.ok(wOut.textContent.includes(TEXTS.kk.quickReasons.non_refundable));
  await page.languageButton('en').click();
  assert.ok(wOut.textContent.includes(TEXTS.en.quickReasons.non_refundable));
  assert.equal(requests.length, reqCountBefore, 'step 1 diff must also send zero requests');
});

test('accessibility: skip link, localized ARIA labels, bar reveal names, aria-expanded, WCAG focus/border contrast, and print rules', async (t) => {
  const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.ok(HTML.includes('href="#main-content"') && HTML.includes('id="main-content"'), 'skip link points to main');
  assert.ok(HTML.includes('data-i18n-label="languageGroupLabel"'), 'language group label is localized');
  assert.ok(HTML.includes('id="view-panel" role="tabpanel" aria-labelledby="view-tab-you" tabindex="0"'), 'tabpanel is keyboard focusable');
  assert.ok(HTML.includes('aria-controls="share"'), 'share toggle declares controlled panel');

  // Focus ring and control border contrast >= 3:1 (WCAG 1.4.11) on light surfaces.
  const hexOf = (name) => new RegExp(`${name}:\\s*(#[0-9a-f]{3,6})`, 'i').exec(css)?.[1];
  const lum = (hex) => {
    const full = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
    const [r, g, b] = full.slice(1).match(/../g).map((x) => {
      const c = parseInt(x, 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (l1 + 0.05) / (l2 + 0.05);
  };
  assert.ok(ratio(hexOf('--control'), hexOf('--ground')) >= 3, 'control border >= 3:1 on ground');
  for (const text of ['--ink', '--ink-soft', '--muted', '--accent', '--danger']) {
    for (const surface of ['--paper', '--ground']) {
      assert.ok(ratio(hexOf(text), hexOf(surface)) >= 4.5, `${text} >= 4.5:1 on ${surface}`);
    }
  }
  assert.ok(ratio(hexOf('--night-muted'), hexOf('--night')) >= 4.5, 'quiet text on the black tile');
  assert.ok(css.includes(':focus-visible { outline: 3px solid var(--accent);'), 'high-contrast focus outline');
  assert.ok(/@media print[\s\S]*\.chain-tip/.test(css), 'print hides live chain-tip pill');
  assert.ok(/@media print[\s\S]*#preview\.sheet\s*\{\s*max-height:\s*none/.test(css), 'print expands clipped sheets');

  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  const page = await openPage(t, {
    fetch: async (url, options) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, sampleReview);
      if (url === '/api/orders' && options?.method === 'POST') {
        return json(201, { address: `utest1${'q'.repeat(70)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/')) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', txids: [] });
      return json(404, { error: 'not_found' });
    },
  });

  // Step 2: every redaction bar gives screen readers both the kind and the hidden value.
  page.$('source').value = SAMPLE_RU;
  await page.$('to-review').click();
  const bar = page.$('preview').children.find((node) => node?.className === 'bar');
  assert.ok(bar, 'redaction bar rendered');
  assert.ok(bar.getAttribute('aria-label')?.includes(bar.title), 'bar aria-label exposes hidden value to screen readers');

  // Step 3: QR SVG uses localized aria-label.
  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'step 3 opened');
  assert.equal(page.$('qr').children[0].getAttribute('aria-label'), TEXTS.ru.qrLabel);

  // Step 4: #to-share tracks aria-expanded state cleanly.
  await page.$('cancel').click();
  await page.$('see-example').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'example opened');
  assert.equal(page.$('to-share').getAttribute('aria-expanded'), 'false');
  await page.$('to-share').click();
  assert.equal(page.$('to-share').getAttribute('aria-expanded'), 'true');
  await page.$('to-share').click();
  assert.equal(page.$('to-share').getAttribute('aria-expanded'), 'false');
});

test('first-visit guidance clarifies local step 2 and free demo payment vs own-contract payment code', async (t) => {
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, { ...INFO, demoPayment: true });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'info loaded');

  // Empty Step 1 tells a new visitor what to do next and reassures that step 2 sends nothing.
  assert.equal(page.$('step1-guide').dataset.tone, 'empty');
  assert.equal(page.$('step1-guide').textContent, TEXTS.ru.step1GuideEmpty);

  // Loading the example flips Step 1 guide to ready, and Step 2 explicitly announces free 1-click demo payment.
  await page.$('use-example').click();
  await page.waitUntil(() => page.$('step1-guide').dataset.tone === 'ready', 'step 1 ready');
  assert.equal(page.$('step1-guide').textContent, TEXTS.ru.step1GuideReady);

  await page.$('to-review').click();
  assert.equal(page.$('payment-next-note').dataset.tone, 'demo');
  assert.equal(page.$('payment-next-note').textContent, TEXTS.ru.paymentNextDemo);
  assert.ok(page.$('to-payment').textContent.includes('заплатим мы'));
  assert.ok(page.$('to-payment').textContent.includes('500'));

  // Clicking a bar edits the example -> no longer eligible for demo wallet -> switches honestly to own-contract payment copy.
  const bar = page.$('preview').children.find((node) => node?.className === 'bar');
  await bar.click();
  assert.equal(page.$('payment-next-note').dataset.tone, 'own');
  assert.equal(page.$('payment-next-note').textContent, TEXTS.ru.paymentNextOwn);
  assert.ok(page.$('to-payment').textContent.includes('код оплаты'));

  await page.languageButton('en').click();
  assert.equal(page.$('payment-next-note').textContent, TEXTS.en.paymentNextOwn);
});

test('prototype keys in URL/placeholders, oversized share links, and insecure shared discard fail safely', async (t) => {
  // 1. ?example=toString or ?example=constructor must not crash boot.
  const protoPage = await openPage(t, {
    search: '?example=toString',
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  assert.equal(protoPage.$('step-write').hidden, false);
  assert.equal(protoPage.$('alert').hidden, true);
  await protoPage.close();

  // 2. [toString_1] inside a shared review must render literally, never as Object.prototype.toString.
  const tricky = {
    isContract: true,
    documentType: 'Договор [toString_1]',
    summary: 'Проверка [constructor_2] без утечки прототипа.',
    findings: [
      { severity: 'high', quote: 'Пункт [valueOf_3] штрафа', problem: 'Риск [toString_1].', suggestion: 'Убрать.' },
    ],
    missing: [],
  };
  const frag = await encodeShareFragment({ review: tricky, selectedIndexes: [0], formatText: (s) => s, language: 'ru' });
  // Also verify insecure context re-disables Step 1 after discarding a shared review.
  const insecurePage = await openPage(t, {
    hash: frag,
    isSecureContext: false,
    fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' })),
  });
  await insecurePage.waitUntil(() => !insecurePage.$('step-result').hidden, 'shared review on http');
  assert.ok(insecurePage.$('report').textContent.includes('[toString_1]'));
  assert.ok(!insecurePage.$('report').textContent.includes('native code'), 'must not leak prototype function');
  await insecurePage.$('new-order').click();
  assert.equal(insecurePage.$('step-write').hidden, false);
  assert.equal(insecurePage.$('to-review').disabled, true, 'insecure context must stay blocked after discard');
  assert.equal(insecurePage.$('alert').textContent, TEXTS.ru.errorInsecure);
  await insecurePage.close();

  // 3. Oversized > 32 KB Cyrillic review in share panel disables Copy and shows honest shareTooLarge warning.
  const bigFinding = {
    severity: 'high',
    quote: 'Арендодатель вправе расторгнуть договор в одностороннем порядке без возврата депозита. '.repeat(4),
    problem: 'Это крайне опасное условие для арендатора: при любом споре вы теряете всю сумму залога. '.repeat(10),
    suggestion: 'Закрепите возврат депозита в течение 5 рабочих дней за вычетом подтверждённого ущерба. '.repeat(10),
  };
  const bigReview = {
    isContract: true,
    documentType: 'Договор аренды жилого помещения',
    summary: 'Краткий вывод по договору аренды квартиры с множеством односторонних условий. '.repeat(5),
    findings: Array.from({ length: 12 }, (_, i) => ({ ...bigFinding, quote: `${i + 1}. ${bigFinding.quote}` })),
    missing: Array.from({ length: 6 }, (_, i) => `Отсутствует гарантия номер ${i + 1} для защиты арендатора. `.repeat(4)),
  };
  const bigPage = await openPage(t, {
    search: '?example=ru',
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, bigReview);
      return json(404, { error: 'not_found' });
    },
  });
  await bigPage.waitUntil(() => !bigPage.$('step-result').hidden, 'big example opened');
  await bigPage.$('to-share').click();
  const findById = (root, id) => {
    if (!root || typeof root !== 'object') return null;
    if (root.id === id) return root;
    for (const child of root.children ?? []) {
      const hit = findById(child, id);
      if (hit) return hit;
    }
    return null;
  };
  await bigPage.waitUntil(
    () => findById(bigPage.$('share'), 'share-length')?.textContent === TEXTS.ru.shareTooLarge,
    'shareTooLarge warning shown',
  );
  assert.equal(findById(bigPage.$('share'), 'share-url').value, '', 'must not offer an undecodable URL');
  assert.equal(findById(bigPage.$('share'), 'share-copy').disabled, true, 'copy disabled for undecodable link');
});

test('first screen shows AI outage banner immediately with example button, multi-currency price, post-payment honesty, and demo wallet', async (t) => {
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-en.json', import.meta.url), 'utf8'));
  const sampleEn = readFileSync(new URL('../samples/rental-en.txt', import.meta.url), 'utf8');
  // 1. When AI is down, #ai-down is visible right on Step 1 with a button to open the saved review.
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, { ...INFO, aiDown: true, priceCents: 108, zatoshis: '160000', network: 'test' });
      if (url === '/samples/rental-en.txt') return new Response(sampleEn, { status: 200 });
      if (url === '/samples/review-en.json') return json(200, sampleReview);
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('ai-down').hidden, 'ai-down visible on step 1');
  assert.equal(page.$('step-write').hidden, false);
  assert.ok(HTML.indexOf('id="ai-down"') < HTML.indexOf('id="source"'), 'ai-down sits above step 1 form');

  assert.equal(page.$('see-example').hidden, true, 'the warning has the same button');

  // Switch to English: the pitch names tenge, dollars and coins, the button the first two.
  await page.languageButton('en').click();
  assert.ok(page.$('price-pitch').textContent.includes('500\u00a0₸'));
  assert.ok(page.$('price-pitch').textContent.includes('~$1.08'));
  assert.ok(page.$('price-pitch').textContent.includes('0.0016\u00a0TAZ'));
  assert.ok(page.$('to-payment').textContent.includes('~$1.08'));
  assert.ok(!page.$('to-payment').textContent.includes('TAZ'));

  // First screen honestly states post-payment server decryption & erasure, and #who-wallet mentions demo wallet.
  assert.ok(TEXTS.en.lead.includes('the server opens the contract without names'));
  assert.ok(TEXTS.ru.lead.includes('После оплаты сервер открывает договор без имён'));
  assert.ok(TEXTS.en.lead.includes('No account') && TEXTS.ru.lead.includes('Без аккаунта'));
  assert.ok(!TEXTS.en.viewTitleServer.includes('blind'), 'must not claim server is blind forever');
  assert.ok(!TEXTS.ru.viewTitleServer.includes('слепой'), 'must not claim server is blind forever');
  assert.ok(page.$('who-wallet').textContent.includes('demo wallet'));
  assert.ok(TEXTS.ru.seesWallet.includes('демо-кошелёк'));
  assert.ok(TEXTS.kk.seesWallet.includes('демо-әмиян'));

  // Clicking the button inside #ai-down opens the saved finished review and hides #ai-down on Step 4.
  await page.$('ai-down-example').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'example opened from ai-down button');
  assert.equal(page.$('ai-down').hidden, true, 'ai-down hides on finished review step');
  await page.close();

  // 2. When priceCents/zatoshis are absent and aiDown is null (not checked yet), show tenge only and hide #ai-down.
  const tengeOnly = await openPage(t, {
    fetch: async (url) => (url === '/api/info' ? json(200, { ...INFO, aiDown: null, priceCents: null, zatoshis: null }) : json(404, { error: 'not_found' })),
  });
  await tengeOnly.waitUntil(() => !tengeOnly.$('price-pitch').hidden, 'tenge-only pitch');
  assert.equal(tengeOnly.$('ai-down').hidden, true, 'aiDown: null must not raise a false outage banner');
  assert.ok(tengeOnly.$('price-pitch').textContent.includes('500\u00a0₸'));
  assert.ok(!tengeOnly.$('price-pitch').textContent.includes('$'));
  assert.ok(!tengeOnly.$('price-pitch').textContent.includes('TAZ'));
  assert.ok(!tengeOnly.$('to-payment').textContent.includes('$'));
});

test('economics hides on steps 2-4 while honesty warnings and wallet key caveats stay intact', async (t) => {
  const sampleReview = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));
  const page = await openPage(t, {
    fetch: async (url, options) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, sampleReview);
      if (url === '/api/orders' && options?.method === 'POST') {
        return json(201, { address: `utest1${'q'.repeat(70)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/')) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', txids: [] });
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('economics').hidden, 'economics visible on step 1');
  assert.equal(page.$('who').hidden, false);

  await page.$('use-example').click();
  await page.$('to-review').click();
  assert.equal(page.$('economics').hidden, true, 'economics must not repeat on step 2');
  assert.equal(page.$('who').hidden, false);

  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'step 3 opened');
  assert.equal(page.$('economics').hidden, true, 'economics must not repeat on step 3');

  await page.$('cancel').click();
  assert.equal(page.$('economics').hidden, false, 'economics returns on step 1');
  await page.$('see-example').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'step 4 opened');
  assert.equal(page.$('economics').hidden, true, 'economics must not repeat on step 4');
  assert.equal(page.$('who').hidden, false, 'privacy model stays visible even on direct example view');

  // Mandatory safety and honesty invariants remain explicit after trimming copy.
  assert.match(TEXTS.ru.testnet, /тестовая сеть/i);
  assert.match(TEXTS.ru.simulated, /имитация/i);
  assert.match(TEXTS.ru.temporary, /перезапуститься/i);
  assert.match(TEXTS.ru.keepTab, /не закрывайте вкладку/i);
  assert.match(TEXTS.ru.disclaimer, /ии может ошибаться/i);
  assert.match(TEXTS.ru.seesWallet, /базе кошелька/i);
  assert.match(TEXTS.en.testnet, /test network/i);
  assert.match(TEXTS.en.simulated, /simulation/i);
  assert.match(TEXTS.en.temporary, /restart and forget/i);
  assert.match(TEXTS.en.keepTab, /keep this tab open/i);
  assert.match(TEXTS.en.disclaimer, /ai can be wrong/i);
  assert.match(TEXTS.en.seesWallet, /stay in its database/i);
});

test('one button attacks a trial order on the server, and a closed server is not called safe', async (t) => {
  const orders = new Map();
  const asked = [];
  let open = true;
  const { publicKey } = await createTransitPair();
  const transitKey = { id: 'hour-key-1', publicKey };
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      const { method = 'GET' } = options;
      const body = options.body ? JSON.parse(options.body) : null;
      if (url === '/api/info') return json(200, { ...INFO, demoPayment: false, transitKey });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      asked.push(`${method} ${url}`);
      if (url === '/api/orders') {
        if (!open) return json(503, { error: 'busy' });
        if (orders.has(body.id)) return json(409, { error: 'order_exists' });
        // Sent as the page sends it: wrapped for the server's key, with no inner document beside it.
        assert.equal(body.document, undefined);
        assert.equal(body.wrapped.keyId, transitKey.id);
        orders.set(body.id, body);
        return json(201, { address: 'a', zatoshis: '1', network: 'test' });
      }
      const order = orders.get(url.split('/').at(-1));
      if (!order) return json(404, { error: 'not_found' });
      if (method === 'GET') return json(200, { state: 'waiting', answer: null });
      if ((await fingerprint(body.password)) !== order.eraseHash) return json(403, { error: 'wrong_password' });
      orders.delete(order.id);
      return json(200, { state: 'deleted' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'info loaded');
  assert.deepEqual(asked, [], 'nothing is sent before the visitor asks for it');
  assert.equal(page.$('cheat-list').hidden, true);

  await page.$('cheat-start').click();
  await page.waitUntil(() => !page.$('cheat-summary').hidden, 'the attack ended');
  const rows = page.$('cheat-list').children;
  assert.equal(rows.length, 9, 'the demo wallet is not attacked where there is none');
  assert.ok(rows.every((row) => row.dataset.held === 'true'));
  assert.equal(page.$('cheat-summary').textContent, TEXTS.ru.cheatSummary.replace('{n}', '8'));
  assert.equal(orders.size, 0);
  assert.ok(!SAMPLE_RU.split(' ').some((word) => word.length > 8 && asked.join().includes(word)));

  // Every verdict can be unfolded: the request and the answer, word for word.
  const fold = (row) => row.children.find((child) => child.tagName === 'DETAILS');
  const deletion = rows.find((row) => row.textContent.includes(TEXTS.ru.cheat_deleteByStranger));
  assert.ok(fold(deletion).textContent.includes('DELETE /api/orders/'));
  assert.ok(fold(deletion).textContent.includes('"error":"wrong_password"'));
  assert.ok(fold(deletion).textContent.includes(TEXTS.ru.cheatProofAnswer));

  // The visitor attacks by hand. Nothing exists before they ask for it.
  assert.equal(page.$('cheat-own').hidden, true);
  await page.$('cheat-own-start').click();
  await page.waitUntil(() => !page.$('cheat-own').hidden, 'an order of the visitor');
  assert.equal(orders.size, 1);
  assert.ok(page.$('cheat-own-lead').textContent.includes([...orders.keys()][0]));
  const lastTry = () => page.$('cheat-own-log').children[0].textContent;
  await page.$('cheat-own-read').click();
  await page.waitUntil(() => !page.$('cheat-own-log').hidden, 'the first answer');
  assert.ok(lastTry().includes(TEXTS.ru.cheatOwnNoAnswer) && lastTry().includes('"answer":null'));
  page.$('cheat-guess').value = 'qwerty';
  await page.$('cheat-own-delete').click();
  await page.waitUntil(() => lastTry().includes('qwerty'), 'the guess is shown as it was sent');
  assert.ok(lastTry().includes(TEXTS.ru.cheatOwnWrong) && lastTry().includes('HTTP 403'));
  assert.equal(orders.size, 1, 'a wrong password deletes nothing');
  await page.$('cheat-own-real').click();
  await page.waitUntil(() => lastTry().includes(TEXTS.ru.cheatOwnDeleted), 'the right password works');
  assert.equal(orders.size, 0);
  assert.equal(page.$('cheat-own-delete').disabled, true, 'there is nothing left to attack');

  await page.languageButton('en').click();
  assert.equal(page.$('cheat-summary').textContent, TEXTS.en.cheatSummary.replace('{n}', '8'));
  open = false;
  await page.$('cheat-start').click();
  await page.waitUntil(() => page.$('cheat-summary').dataset.tone === 'problem', 'the refusal is shown');
  assert.equal(page.$('cheat-summary').textContent, TEXTS.en.cheatUnavailable);
});

test('Authorization header on memo recovery, server restart, deleted order, unauth/legacy response, demo 429 limit, and null price/aiDown', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const expectedAuth = `Sybyr ${await deriveErasePassword(key)}`;
  const review = { isContract: true, documentType: 'Lease', summary: 'Checked.', findings: [], missing: [], costCents: 2, model: 'm' };
  const sealedAnswer = toBase64Url(await seal(key, 'answer', JSON.stringify(review)));
  const txid = 'a'.repeat(64);
  const seenAuthHeaders = [];

  // 1. Memo recovery sends Authorization: Sybyr <password> and receives txids/block/times.
  const recPage = await openPage(t, {
    fetch: async (url, options) => {
      if (url === '/api/info') return json(200, { ...INFO, aiDown: null, priceCents: null, zatoshis: null, stats: { completed: 1, earnedCents: null, spentCents: 2, onChain: 1 } });
      if (url === `/api/orders/${id}`) {
        seenAuthHeaders.push(options?.headers?.Authorization ?? null);
        return json(200, {
          state: 'done',
          answer: sealedAnswer,
          txids: [txid],
          block: 4_764_321,
          times: { created: 1_700_000_000_000, paid: 1_700_000_060_000, answered: 1_700_000_090_000 },
        });
      }
      return json(404, { error: 'not_found' });
    },
  });
  await recPage.waitUntil(() => !recPage.$('economics').hidden, 'info loaded');
  // Price without USD and without zatoshis: never renders "0 TAZ" or "$" in economics/totals.
  assert.equal(recPage.$('ai-down').hidden, true);
  assert.equal(recPage.$('econ-price-sub').textContent, '', 'must not render 0 TAZ when zatoshis is null');
  assert.equal(recPage.$('econ-margin').textContent, '—');
  assert.equal(recPage.$('totals').hidden, true);

  recPage.$('recover-memo').value = buildMemo(key);
  await recPage.$('recover-open').click();
  await recPage.waitUntil(() => !recPage.$('step-result').hidden, 'memo recovered review');
  assert.deepEqual(seenAuthHeaders, [expectedAuth]);
  assert.ok(recPage.$('proof').textContent.includes(txid.slice(0, 12)));
  assert.ok(recPage.$('cost').textContent.includes('500') && !recPage.$('cost').textContent.includes('~'));
  await recPage.close();

  // 2. Legacy/unauth response omitting txids, block, times still decrypts cleanly without crashing.
  const legacyPage = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) return json(200, { state: 'done', answer: sealedAnswer });
      return json(404, { error: 'not_found' });
    },
  });
  legacyPage.$('recover-memo').value = buildMemo(key);
  await legacyPage.$('recover-open').click();
  await legacyPage.waitUntil(() => !legacyPage.$('step-result').hidden, 'legacy review opened');
  assert.equal(legacyPage.$('proof').hidden, true);
  assert.ok(legacyPage.$('report').textContent.includes('Lease'));
  await legacyPage.close();

  // 3. Server restart (404 -> bringBack -> poll with Authorization), demo 429 limit, and deleted order (422 -> lost, stops polling).
  let phase = 'waiting';
  let postRestores = 0;
  let pollsAfterLost = 0;
  const flowAuths = [];
  const flowPage = await openPage(t, {
    fetch: async (url, options) => {
      if (url === '/api/info') return json(200, { ...INFO, demoPayment: true });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders' && options?.method === 'POST') {
        const body = JSON.parse(options.body);
        if (body.restore) {
          postRestores += 1;
          if (phase === 'deleted') return json(422, { error: 'bad_ticket' });
          phase = 'restored';
        }
        return json(201, { address: `utest1${'q'.repeat(70)}`, zatoshis: '160000', network: 'test', createdAt: Date.now(), ticket: 'signed-ticket' });
      }
      if (url === '/api/demo-payment') return json(429, { error: 'too_many_payments' });
      if (url.startsWith('/api/orders/')) {
        flowAuths.push(options?.headers?.Authorization ?? null);
        if (phase === 'restarted' || phase === 'deleted') {
          if (phase === 'deleted') pollsAfterLost += 1;
          return json(404, { error: 'not_found' });
        }
        return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', txids: [] });
      }
      return json(404, { error: 'not_found' });
    },
  });
  await flowPage.waitUntil(() => !flowPage.$('price-pitch').hidden, 'flow info');
  await flowPage.$('use-example').click();
  await flowPage.$('to-review').click();
  flowPage.setManualTimers(true);
  await flowPage.$('to-payment').click();
  await flowPage.waitUntil(() => !flowPage.$('step-pay').hidden && flowAuths.length >= 1, 'flow step 3 and auth poll');
  assert.ok(flowAuths.at(-1)?.startsWith('Sybyr '));

  // Demo 429 shows honest limit message instead of "try in a minute".
  await flowPage.$('demo-pay').click();
  await flowPage.waitUntil(() => flowPage.$('demo-status').textContent === TEXTS.ru.demo_limit, 'demo 429 limit text');

  // Simulated server restart: 404 triggers bringBack, then next poll re-sends Authorization header.
  phase = 'restarted';
  flowPage.fireTimers();
  await flowPage.waitUntil(() => postRestores === 1 && phase === 'restored', 'order restored after restart');
  flowPage.fireTimers();
  await flowPage.waitUntil(() => flowAuths.length >= 3, 're-polled after restore');
  assert.equal(flowAuths.at(-1), flowAuths[0], 'same Authorization password sent after server restart');

  // Deleted order: 404 + restore 422 -> state_lost and polling stops.
  phase = 'deleted';
  flowPage.fireTimers();
  await flowPage.waitUntil(() => flowPage.$('status').textContent === TEXTS.ru.state_lost, 'deleted order becomes lost');
  const countAtLost = pollsAfterLost;
  flowPage.fireTimers();
  await flowPage.tick();
  assert.equal(pollsAfterLost, countAtLost, 'polling stops once order is lost');
});

test('receipt shows trust-source badges, collapsed honest limits, and exports clean JSON without secrets or PII', async (t) => {
  const review = {
    isContract: true,
    documentType: 'Договор аренды',
    summary: 'Найден риск по депозиту.',
    findings: [
      { severity: 'high', quote: 'Депозит не возвращается.', problem: 'Риск для [ИМЯ_1].', suggestion: 'Вернуть.' },
    ],
    missing: [],
    costCents: 3,
    model: 'claude-sonnet',
    recorded: '2026-12-19',
  };
  let orderId = null;
  let sealedDoc = null;
  let capturedBlob = null;
  const savedStorage = new Map();
  const txid = 'b'.repeat(64);
  const address = encodeUnifiedAddress('utest', [{ typecode: 0x03, bytes: new Uint8Array(43).fill(0x7a) }]);
  const secretName = 'Сериков Алмас Болатұлы';
  const secretIin = '020202500456';
  const contract = `ДОГОВОР АРЕНДЫ. Арендатор ${secretName}, ИИН ${secretIin}, тел. +7 701 123 45 67. Депозит 500 000 тенге не возвращается при досрочном выезде.`;

  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = (blob) => {
    capturedBlob = blob;
    return 'blob:receipt';
  };
  URL.revokeObjectURL = () => {};
  t.after(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  });

  const page = await openPage(t, {
    initialStorage: savedStorage,
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/api/orders') {
        const body = JSON.parse(options.body);
        orderId = body.id;
        sealedDoc = body.wrapped.sealed;
        return json(201, { address, zatoshis: '160000', network: 'test' });
      }
      if (url === `/api/orders/${orderId}`) {
        const stored = JSON.parse(savedStorage.get('sybyr-order'));
        const keyBytes = Uint8Array.from(atob(stored.key.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
        const answer = toBase64Url(await seal(keyBytes, 'answer', JSON.stringify(review)));
        return json(200, {
          state: 'done',
          answer,
          txids: [txid],
          block: 4_764_328,
          times: { created: 1_766_000_000_000, seen: 1_766_000_010_000, paid: 1_766_000_060_000, answered: 1_766_000_075_000 },
        });
      }
      return json(404, { error: 'not_found' });
    },
  });

  page.$('source').value = contract;
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'finished review step');

  // Trust-source badges on each row across RU/EN/KK.
  const rows = page.$('receipt-checks').children;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.dataset.source), ['browser', 'zcash', 'server']);
  assert.ok(rows[0].textContent.includes(TEXTS.ru.trustBrowser));
  assert.ok(rows[1].textContent.includes(TEXTS.ru.trustZcash));
  assert.ok(rows[2].textContent.includes(TEXTS.ru.trustServer));

  // Honest limits: inside #receipt (so hidden for saved examples and shared links), collapsed, three items.
  assert.equal(page.$('receipt-limits').open, false);
  const receiptBlock = HTML.slice(HTML.indexOf('id="receipt"'), HTML.indexOf('</section>', HTML.indexOf('id="receipt"')));
  for (const key of ['receiptLimitsTitle', 'receiptLimitErase', 'receiptLimitAi', 'receiptLimitWalletDb', 'saveReceiptJson']) {
    assert.ok(receiptBlock.includes(`data-i18n="${key}"`), key);
  }
  assert.ok(!/<details id="receipt-limits"[^>]*\bopen\b/.test(HTML), 'limits start collapsed');

  // Switch to English and verify badges translate.
  await page.languageButton('en').click();
  assert.ok(page.$('receipt-checks').children[0].textContent.includes(TEXTS.en.trustBrowser));
  assert.ok(page.$('receipt-checks').children[1].textContent.includes(TEXTS.en.trustZcash));
  assert.ok(page.$('receipt-checks').children[2].textContent.includes(TEXTS.en.trustServer));

  // Export JSON receipt and verify every public field and strict absence of key/memo/PII/ciphertext.
  const stored = JSON.parse(savedStorage.get('sybyr-order'));
  await page.$('save-receipt-json').click();
  assert.ok(capturedBlob instanceof Blob);
  const rawJson = await capturedBlob.text();
  const parsed = JSON.parse(rawJson);
  assert.equal(parsed.schema, 'sybyr.receipt.v1');
  assert.equal(parsed.orderId, orderId);
  assert.equal(parsed.network, 'test');
  assert.equal(parsed.block, 4_764_328);
  assert.deepEqual(parsed.txids, [txid]);
  assert.equal(parsed.demoPaid, false);
  assert.equal(parsed.recoveredByMemo, false);
  assert.equal(parsed.recordedReviewDate, '2026-12-19');
  assert.ok(parsed.redaction.hiddenCount >= 3);
  assert.equal(parsed.ai.model, 'claude-sonnet');
  assert.equal(parsed.ai.costCents, 3);
  assert.deepEqual(
    parsed.guarantees.map((g) => g.verifiedBy),
    ['browser', 'zcash_shielded_memo', 'server_claim'],
  );
  assert.equal(parsed.limits.length, 3);

  for (const forbidden of [stored.key, 'SYBYR1', secretName, 'Сериков', secretIin, '+7 701 123 45 67', address, sealedDoc.slice(0, 32), 'Депозит не возвращается']) {
    assert.equal(rawJson.includes(forbidden), false, `JSON receipt must never leak: ${forbidden}`);
  }
});

test('the page never treats a live list of elements as an array', () => {
  // In a browser `children` is an HTMLCollection without forEach or map. In these tests it
  // is an array, so such a call works here and stops the page for a visitor.
  const folder = new URL('../public/', import.meta.url);
  for (const name of readdirSync(folder).filter((file) => file.endsWith('.js'))) {
    assert.doesNotMatch(
      readFileSync(new URL(name, folder), 'utf8'),
      /\.children\??\.(?:forEach|map|filter|find|findIndex|some|every|reduce|slice|indexOf|includes)\b/,
      name,
    );
  }
});

test('the steps under the four views stand in the order of the tabs', () => {
  const order = (prefix) => [...HTML.matchAll(new RegExp(`id="${prefix}-(you|server|chain|ai)"`, 'g'))].map((match) => match[1]);
  assert.deepEqual(order('view-tab'), ['you', 'server', 'chain', 'ai']);
  assert.deepEqual(order('route'), order('view-tab'));
});

test('the review can be erased from the server and stay on the page', async (t) => {
  const review = {
    isContract: true,
    documentType: 'Договор аренды',
    summary: 'Высокий риск.',
    findings: [{ severity: 'high', quote: 'Залог не возвращается', problem: 'Потеря залога.', suggestion: 'Вернуть залог.' }],
    missing: [],
    costCents: 2,
    model: 'claude',
  };
  let order = null;
  let paid = false;
  let broken = true;
  const erased = [];
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/samples/review-ru.json') return json(200, review);
      if (url === '/api/orders') {
        order = JSON.parse(options.body);
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (order && url === `/api/orders/${order.id}`) {
        if (options.method === 'DELETE') {
          if (broken) return json(500, { error: 'server_error' });
          erased.push(await fingerprint(JSON.parse(options.body).password));
          return json(200, { state: 'deleted' });
        }
        if (!paid) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
        const key = fromBase64Url(JSON.parse(page.storage.get('sybyr-order')).key);
        return json(200, { state: 'done', answer: toBase64Url(await seal(key, 'answer', JSON.stringify(review))), txids: [] });
      }
      return json(404, { error: 'not_found' });
    },
  });

  // The saved example is on no server, so there is nothing to erase.
  await page.$('see-example').click();
  await page.waitUntil(() => !page.$('step-result').hidden, 'saved example');
  assert.equal(page.$('erase-now').hidden, true);
  await page.$('new-order').click();

  await page.$('use-example').click();
  await page.$('to-review').click();
  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');
  paid = true;
  await page.fireUntil(() => !page.$('step-result').hidden, 'completed review');
  assert.equal(page.$('erase-now').hidden, false);
  assert.equal(page.$('backup').hidden, false);

  // The server did not answer: nothing may claim that it is erased.
  await page.$('erase-now').click();
  await page.waitUntil(() => page.$('alert').textContent === TEXTS.ru.errorErase, 'honest failure');
  assert.equal(page.$('erased-note').hidden, true);
  assert.ok(page.storage.get('sybyr-order'));

  broken = false;
  await page.$('erase-now').click();
  await page.waitUntil(() => !page.$('erased-note').hidden, 'erased');
  assert.deepEqual(erased, [order.eraseHash], 'erased with the password of this order');
  assert.equal(page.$('erase-now').hidden, true);
  assert.equal(page.$('backup').hidden, true, 'the memo opens nothing any more');
  assert.equal(page.$('step-result').hidden, false, 'the review stays on the page');
  assert.ok(page.$('report').textContent.includes('Залог не возвращается'));
  assert.ok(!page.storage.get('sybyr-order'), 'names and key are gone from the tab storage');

  // Another language draws the page again and must bring nothing back.
  await page.languageButton('en').click();
  assert.equal(page.$('erased-note').hidden, false);
  assert.equal(page.$('backup').hidden, true);
  assert.ok(!page.storage.get('sybyr-order'));
  await page.$('new-order').click();
  assert.equal(page.$('erased-note').hidden, true);
});

test('a photo of a contract gets advice and is never read as text', async (t) => {
  const page = await openPage(t, { fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, {})) });
  page.$('file').files = [{ name: 'contract.jpg', type: 'image/jpeg', size: 9, text: async () => assert.fail('a picture was read as text') }];
  await page.$('file').dispatch('change');
  await page.waitUntil(() => page.$('alert').textContent === TEXTS.ru.errorScan, 'advice about the photo');
  assert.equal(page.$('source').value, '');
});

test('the page asks before a contract goes to the backup AI, and sends the permission only when given', async (t) => {
  const bodies = [];
  const info = { ...INFO, aiDown: true, aiProblem: 'upstream_unavailable', backupAi: { name: 'Acme AI', model: 'gpt-backup' } };
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') return json(200, info);
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        bodies.push(JSON.parse(options.body));
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.startsWith('/api/orders/') && options.method !== 'DELETE') {
        return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
      }
      return json(200, { state: 'deleted' });
    },
  });
  page.setManualTimers(true);
  await page.waitUntil(() => !page.$('ai-down').hidden, 'the offer');
  assert.ok(page.$('ai-down-text').textContent.includes('Acme AI'));
  const own = `${SAMPLE_RU} Ещё один пункт от меня.`;
  const order = async (tick) => {
    page.$('source').value = own;
    await page.$('to-review').click();
    assert.equal(page.$('backup-consent').hidden, false);
    assert.equal(page.$('backup-allowed').checked, false, 'never ticked beforehand, also not from the last contract');
    assert.ok(page.$('backup-consent-text').textContent.includes('Acme AI'));
    page.$('backup-allowed').checked = tick;
    await page.$('to-payment').click();
    await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');
    return page.$('ai-down-text').textContent;
  };

  const fill = (key) => TEXTS.ru[key].replaceAll('{name}', 'Acme AI').replaceAll('{model}', 'gpt-backup');
  assert.equal(await order(true), fill('aiBackupActive'));
  assert.equal(bodies.at(-1).backup, true);
  assert.equal(JSON.parse(page.storage.get('sybyr-order')).sent.backup, true, 'a lost order comes back with it');
  assert.ok(page.$('evidence').textContent.includes(TEXTS.ru.sentBackup), 'what was sent is shown in full');
  await page.$('cancel').click();

  assert.equal(await order(false), fill('aiBackupWaits'));
  assert.ok(!('backup' in bodies.at(-1)));
  await page.$('cancel').click();

  // Our invented example has nothing to protect, so nobody is asked.
  await page.$('use-example').click();
  await page.$('to-review').click();
  assert.equal(page.$('backup-consent').hidden, true);
});

test('the page wraps the upload for the server key, sends again after a key change, and brings the document back after a restart', async (t) => {
  const { TransitKeys } = await import('../src/server/memory-keys.js');
  const { unseal } = await import('../src/shared/envelope.js');
  const clock = { now: Date.now() };
  const transit = new TransitKeys({ now: () => clock.now });
  const tries = [];
  const resent = [];
  let created = null;
  let needsDocument = false;
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      if (url === '/api/info') return json(200, { ...INFO, transitKey: await transit.current() });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        tries.push(body);
        // The server changes its key, and drops the old one, between the page's look and this upload.
        if (tries.length === 1) clock.now += 3 * 60 * 60 * 1000;
        assert.equal(body.document, undefined, 'the inner document never travels beside its outer layer');
        try {
          created = { ...body, inner: await transit.open(body.id, body.wrapped) };
        } catch (error) {
          return json(error.code === 'transit_key_expired' ? 409 : 422, { error: error.code });
        }
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (created && url === `/api/orders/${created.id}/document`) {
        resent.push(body);
        const inner = await transit.open(created.id, body.wrapped);
        assert.equal(inner, created.inner, 'the very same document comes back');
        assert.equal(await fingerprint(body.password), created.eraseHash);
        needsDocument = false;
        return json(200, { state: 'waiting', needsDocument: false });
      }
      if (created && url === `/api/orders/${created.id}`) {
        return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', needsDocument });
      }
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'info loaded');
  const firstKey = (await transit.current()).id;

  await page.$('use-example').click();
  await page.$('to-review').click();
  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');
  assert.equal(tries.length, 2, 'refused once for the old key, then sent again by itself');
  assert.equal(tries[0].wrapped.keyId, firstKey);
  assert.notEqual(tries[1].wrapped.keyId, firstKey);
  assert.equal(page.$('alert').hidden !== false || page.$('alert').textContent === '', true, 'the customer is not bothered');

  // What the server got opens with the order key only after its own layer came off.
  const saved = JSON.parse(page.storage.get('sybyr-order'));
  const orderKey = fromBase64Url(saved.key);
  assert.ok((await unseal(orderKey, 'document', fromBase64Url(created.inner))).length > 0);
  assert.deepEqual(saved.wire.wrapped, tries[1].wrapped, 'the panel shows what really went out');

  const checkButton = page.$('evidence').children.find((node) => node?.tagName === 'BUTTON');
  const checkResult = page.$('evidence').children.find((node) => node?.tagName === 'UL');
  assert.ok(page.$('evidence').textContent.includes(TEXTS.ru.sentServerKey));
  assert.ok(page.$('evidence').textContent.includes(tries[1].wrapped.sealed.slice(0, 48)));
  await checkButton.click();
  await page.waitUntil(() => !checkResult.hidden, 'checks done');
  assert.equal(checkResult.children.length, 4);
  assert.equal(checkResult.children[0].textContent, TEXTS.ru.sentWrongKey);
  assert.equal(checkResult.children[1].textContent, TEXTS.ru.sentTampered);
  assert.ok(checkResult.children[2].textContent.startsWith(TEXTS.ru.sentRightKeyInner.split('{line}')[0]));
  assert.equal(checkResult.children[3].textContent, TEXTS.ru.sentMemoAlone);
  assert.ok(checkResult.children.every((item) => item.dataset.tone === 'good'));

  // The server restarted and lost the memory key of the document: the tab sends it again.
  needsDocument = true;
  await page.fireUntil(() => resent.length === 1, 'the document is sent again');
  assert.equal(resent[0].document, undefined);
  assert.equal(resent[0].id, created.id);
  await page.fireTimers();
  assert.equal(resent.length, 1, 'once is enough');
});

test('a link with ?lang=kk opens the page in Kazakh, an unknown language is ignored', async (t) => {
  const info = async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' }));
  const kk = await openPage(t, { search: '?lang=kk', fetch: info });
  assert.equal(document.documentElement.lang, 'kk');
  assert.equal(kk.$('jump-to-form').textContent, TEXTS.kk.heroCheckBtn);
});

test('an unknown ?lang= falls back to the browser language', async (t) => {
  const info = async (url) => (url === '/api/info' ? json(200, INFO) : json(404, { error: 'not_found' }));
  const page = await openPage(t, { search: '?lang=toString', fetch: info });
  assert.equal(document.documentElement.lang, 'ru');
  assert.equal(page.$('jump-to-form').textContent, TEXTS.ru.heroCheckBtn);
});

test('under the hero buttons the page says how many orders were paid on chain, once there are any', async (t) => {
  const page = await openPage(t, { fetch: async (url) => (url === '/api/info' ? json(200, INFO) : json(404, {})) });
  await page.waitUntil(() => !page.$('hero-proof').hidden, 'the proof line');
  assert.equal(page.$('hero-proof-text').textContent, TEXTS.ru.heroProofTest.replace('{n}', '5'));
  assert.equal(page.$('hero-proof-cheat').textContent, TEXTS.ru.heroProofCheat);
  assert.match(HTML, /id="hero-proof-cheat"[^>]*href="#cheat"|href="#cheat"[^>]*id="hero-proof-cheat"/);
  assert.match(HTML, /<section class="cheat" id="cheat">/);
});

test('with no paid order yet the proof line stays hidden', async (t) => {
  const none = { ...INFO, stats: { completed: 0, earnedCents: 0, spentCents: 0, onChain: 0 } };
  const page = await openPage(t, { fetch: async (url) => (url === '/api/info' ? json(200, none) : json(404, {})) });
  await page.waitUntil(() => page.$('testnet').hidden === false, 'the info');
  assert.equal(page.$('hero-proof').hidden, true);
});

test('the footer links a judge to the proof, a payment on chain and the failure list', () => {
  for (const url of [
    'https://github.com/jegrud/Sybyr#proof-that-it-works',
    'https://testnet.zcashexplorer.app/transactions/d016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6',
    'https://github.com/jegrud/Sybyr/blob/main/docs/failures.md',
  ]) {
    assert.ok(HTML.includes(`href="${url}" target="_blank" rel="noreferrer"`), url);
  }
  // The transaction in the footer is one the README names, so verify:chain checks it too.
  assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes('d016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6'));
  assert.ok(readFileSync(new URL('../docs/failures.md', import.meta.url), 'utf8').length > 0);
});

test('a document the server keeps refusing is not sent again for ever', async (t) => {
  const { TransitKeys } = await import('../src/server/memory-keys.js');
  const transit = new TransitKeys();
  let id = null;
  let resent = 0;
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      if (url === '/api/info') return json(200, { ...INFO, transitKey: await transit.current() });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        id = body.id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (id && url === `/api/orders/${id}/document`) {
        resent += 1;
        return json(422, { error: 'other_document' });
      }
      if (id && url === `/api/orders/${id}`) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', needsDocument: true });
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'info loaded');
  await page.$('use-example').click();
  await page.$('to-review').click();
  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');
  for (let i = 0; i < 60; i += 1) await page.fireTimers();
  assert.ok(resent >= 1, "it was tried");
  assert.ok(resent <= 3, `sent ${resent} times`);
});

test('the demo payment right after a restart brings the document back first, instead of failing', async (t) => {
  const { TransitKeys } = await import('../src/server/memory-keys.js');
  const transit = new TransitKeys();
  let id = null;
  let hasDocument = true;
  const demo = [];
  let resent = 0;
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      if (url === '/api/info') return json(200, { ...INFO, demoPayment: true, transitKey: await transit.current() });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        id = body.id;
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url === '/api/demo-payment') {
        demo.push(body.id);
        return hasDocument ? json(202, { demo: 'sending' }) : json(409, { error: 'needs_document' });
      }
      if (id && url === `/api/orders/${id}/document`) {
        resent += 1;
        hasDocument = true;
        return json(200, { state: 'waiting', needsDocument: false });
      }
      if (id && url === `/api/orders/${id}`) return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', needsDocument: !hasDocument });
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'info loaded');
  await page.$('use-example').click();
  await page.$('to-review').click();
  page.setManualTimers(true);
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'payment step');
  hasDocument = false; // The server restarted, and the visitor presses the button before the next look.
  await page.$('demo-pay').click();
  await page.waitUntil(() => demo.length === 2, 'asked again after sending the document');
  assert.equal(resent, 1);
  assert.deepEqual(demo, [id, id]);
});

test('once a road key has been seen, a proxy stripping transitKey or a failing refresh cannot downgrade to unwrapped', async (t) => {
  const { TransitKeys } = await import('../src/server/memory-keys.js');
  const transit = new TransitKeys();
  const initialKey = await transit.current();
  let stripKey = false;
  let failInfo = false;
  const sentBodies = [];
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      if (url === '/api/info') {
        if (failInfo) return json(503, { error: 'unavailable' });
        return json(200, stripKey ? { ...INFO, transitKey: undefined } : { ...INFO, transitKey: initialKey });
      }
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        sentBodies.push(body);
        if (body.wrapped?.keyId === initialKey.id) return json(409, { error: 'transit_key_expired' });
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      return json(404, { error: 'not_found' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'initial info with transitKey');

  // Proxy strips transitKey on a later /api/info refresh before upload.
  stripKey = true;
  page.everyInterval();
  await page.tick();

  await page.$('use-example').click();
  await page.$('to-review').click();
  page.setManualTimers(true);
  const placing = page.$('to-payment').click();
  await page.tick();
  await page.tick();
  // Must NOT have sent an unwrapped { document }!
  assert.equal(sentBodies.some((b) => 'document' in b), false, 'must never downgrade to unwrapped document');
  await page.$('back').click();
  await placing;

  // Now /api/info has key, POST returns 409 transit_key_expired, and refresh /api/info fails (503):
  // must NOT resend the same dead keyId a second time.
  stripKey = false;
  page.everyInterval();
  await page.tick();
  await page.$('to-review').click();
  failInfo = true;
  const second = page.$('to-payment').click();
  await page.waitUntil(() => sentBodies.length === 1, 'first wrapped attempt');
  await page.tick();
  await page.tick();
  assert.equal(sentBodies.length, 1, 'must not resend the same expired keyId when /api/info refresh failed');
  await page.$('back').click();
  await second;
});

test('cancelling an order while /document resend hangs does not block the next order from resending', async (t) => {
  const { TransitKeys } = await import('../src/server/memory-keys.js');
  const transit = new TransitKeys();
  const ids = [];
  const docCalls = [];
  let releaseFirst;
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null;
      if (url === '/api/info') return json(200, { ...INFO, transitKey: await transit.current() });
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        ids.push(body.id);
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      if (url.endsWith('/document')) {
        docCalls.push(body.id);
        if (docCalls.length === 1) {
          return new Promise((resolve) => {
            releaseFirst = () => resolve(json(200, { state: 'waiting', needsDocument: false }));
          });
        }
        return json(200, { state: 'waiting', needsDocument: false });
      }
      if (url.startsWith('/api/orders/')) {
        return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0', needsDocument: true });
      }
      return json(200, { state: 'deleted' });
    },
  });
  await page.waitUntil(() => !page.$('price-pitch').hidden, 'info loaded');
  page.setManualTimers(true);

  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => docCalls.length === 1, 'first order resend hanging');

  await page.$('cancel').click();
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => docCalls.length === 2, 'second order must send its own /document');
  assert.equal(docCalls[1], ids[1]);
  releaseFirst?.();
  await page.tick();
});

test('while the server wakes up or the road key is cut out, the contract waits and never leaves under one layer', async (t) => {
  let answers = 0;
  const bodies = [];
  const page = await openPage(t, {
    fetch: async (url, options = {}) => {
      if (url === '/api/info') {
        answers += 1;
        // First no answer at all, then an answer with the key cut out, then the real one.
        if (answers <= 2) return json(503, { error: 'unavailable' });
        return json(200, answers <= 4 ? { ...INFO, transitKey: undefined } : INFO);
      }
      if (url === '/samples/rental-ru.txt') return new Response(SAMPLE_RU, { status: 200 });
      if (url === '/api/orders') {
        bodies.push(JSON.parse(options.body));
        return json(201, { address: `utest1${'q'.repeat(60)}`, zatoshis: '160000', network: 'test' });
      }
      return json(200, { state: 'waiting', zatoshis: '160000', receivedZatoshis: '0' });
    },
  });
  await page.$('use-example').click();
  await page.$('to-review').click();
  await page.$('to-payment').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'the order goes through once the key is there');
  assert.ok(answers >= 5);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].document, undefined);
  assert.equal(bodies[0].wrapped.keyId, INFO.transitKey.id);
});

test('an order opened by its memo after a restart says that the contract is gone, not that the AI is slow', async (t) => {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  let state = 'delayed';
  const page = await openPage(t, {
    fetch: async (url) => {
      if (url === '/api/info') return json(200, INFO);
      if (url === `/api/orders/${id}`) return json(200, { state, zatoshis: '160000', receivedZatoshis: '100000', needsDocument: true });
      return json(404, { error: 'not_found' });
    },
  });
  page.setManualTimers(true);
  page.$('recover-memo').value = buildMemo(key);
  await page.$('recover-open').click();
  await page.waitUntil(() => !page.$('step-pay').hidden, 'the open order');
  assert.equal(page.$('status').textContent, TEXTS.ru.state_document_gone);
  state = 'underpaid';
  await page.fireUntil(() => page.$('status').textContent === TEXTS.ru.state_document_gone, 'also before the rest is paid');
});
