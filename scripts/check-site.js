// Checks a running Sybyr site from the outside, without trusting its page. This
// is a second, independent customer: it makes the key itself, seals our example
// and then tries what nobody should be able to do.
//
//   npm run check:site                                   the public site, free, about 10 seconds
//   npm run check:site -- --pay                          also a real testnet payment from our demo wallet
//   npm run check:site -- --pay http://localhost:3000    another server
//
// It needs no wallet, coins or keys. Every order it makes is deleted at the end.

import { readFileSync } from 'node:fs';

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
import { redact } from '../src/shared/redact.js';
import { wrapDocument } from '../src/shared/transit.js';
import { classifyAddress, formatZec } from '../src/shared/zip321.js';

const options = process.argv.slice(2);
const site = options.find((option) => /^https?:/.test(option)) ?? 'https://sybyr.onrender.com';
const pay = options.includes('--pay');
const WAIT_MS = 10 * 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (words) => words.toLowerCase().replace(/[«»„“”"']/g, '"').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim();
let failures = 0;
// What could not be tried is said at the end, or "everything holds" would be a lie.
const unchecked = [];
function check(what, passed, detail = '') {
  if (!passed) failures += 1;
  console.log(`${passed ? '  ok   ' : '  FAIL '} ${what}${detail && `: ${detail}`}`);
}

async function api(method, path, body, key) {
  const response = await fetch(new URL(`/api${path}`, site), {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(key && { Authorization: `Sybyr ${await deriveErasePassword(key)}` }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(90_000),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

const contract = readFileSync(new URL('../samples/rental-en.txt', import.meta.url), 'utf8').trim();
const { text, entries } = redact(contract);

async function placeOrder(document) {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const sent = {
    id,
    document: toBase64Url(await seal(key, 'document', document)),
    language: 'en',
    eraseHash: await fingerprint(await deriveErasePassword(key)),
  };
  // Sent the way the page sends it: wrapped for the server's key of this hour, if it offers one.
  const { document: inner, ...rest } = sent;
  const wire = info.transitKey ? { ...rest, wrapped: await wrapDocument({ orderId: id, transitKey: info.transitKey, document: inner }) } : sent;
  const answer = await api('POST', '/orders', wire);
  if (answer.status === 201) orders.push({ key, id });
  return { key, id, sent, wire, answer };
}

console.log(`\n${site}`);
const { body: info } = await api('GET', '/info');
if (!info.network) throw new Error('This is not a Sybyr site, or it is not awake yet. Try again in a minute.');
console.log(`  ${info.network}net, block ${info.block ?? 'not known yet'}, commit ${info.version?.slice(0, 7) ?? 'not named'}${info.simulated ? ', SIMULATED wallet and AI' : ''}`);

if (info.simulated) unchecked.push('anything about real payments and the real AI: this server simulates both');
if (!info.block) unchecked.push('the chain: the wallet of the server has not named a block yet');

console.log('\nThe page');
const page = await fetch(site, { signal: AbortSignal.timeout(90_000) });
const html = await page.text();
check('it opens', page.status === 200 && html.includes('app.js'), `HTTP ${page.status}`);
const script = await fetch(new URL('app.js', site), { signal: AbortSignal.timeout(90_000) });
check('its script loads', script.status === 200 && (await script.text()).length > 1_000, `HTTP ${script.status}`);
const policy = page.headers.get('content-security-policy') ?? '';
check('the browser may load and send things only here', /connect-src 'self'(;|$)/.test(policy) && /script-src 'self'(;|$| 'wasm)/.test(policy), policy ? undefined : 'no Content-Security-Policy');
check('no script comes from another site', !/<script[^>]+src="(?:https?:)?\/\//.test(html));

const orders = [];
try {
  await tryOrders();
} finally {
  console.log('\nAfterwards');
  for (const { id, key } of orders) {
    const erased = await api('DELETE', `/orders/${id}`, { password: await deriveErasePassword(key) });
    const gone = await api('GET', `/orders/${id}`);
    check('the order can be deleted with the key, and is gone', erased.status === 200 && gone.status === 404);
  }
}
for (const what of unchecked) console.log(`  not checked: ${what}`);
console.log(failures > 0 ? `\n${failures} checks failed.\n` : unchecked.length > 0 ? '\nEverything that was checked holds.\n' : '\nEverything holds.\n');
process.exitCode = failures === 0 ? 0 : 1;

async function tryOrders() {
  console.log('\nBefore the payment');
  const order = await placeOrder(text);
  check('an order needs no name, email or account', order.answer.status === 201, `HTTP ${order.answer.status}`);
  const { address = '', zatoshis = '0' } = order.answer.body;
  check('it names a price and a shielded address', classifyAddress(address, info.network) === 'ok' && BigInt(zatoshis) > 0n, formatZec(BigInt(zatoshis)));
  const request = JSON.stringify(order.wire);
  check('the key is not in what was sent', !request.includes(toBase64Url(order.key)));
  if (order.wire.wrapped) {
    // What a thief holds who recorded the upload and later read the memo in our wallet.
    const recorded = await unseal(order.key, 'document', fromBase64Url(order.wire.wrapped.sealed)).catch(() => null);
    check('the memo key alone does not open a recording of the upload', recorded === null, 'it needs the server key that lives in memory');
  } else {
    unchecked.push('the layer for the road: this server offers no key for it');
  }
  check('personal data is not even inside the encrypted contract', entries.every(({ value }) => !text.includes(value)), `${entries.length} values stayed here`);
  const stranger = await unseal(createOrderKey(), 'document', fromBase64Url(order.sent.document)).catch(() => null);
  check('another key does not open the contract', stranger === null);
  const early = await api('GET', `/orders/${order.id}`);
  check('nobody gets an answer before paying', early.body.state === 'waiting' && early.body.answer === null);

  console.log('\nAttempts that must fail');
  const guess = await api('DELETE', `/orders/${order.id}`, { password: toBase64Url(createOrderKey()) });
  const still = await api('GET', `/orders/${order.id}`);
  check('deleting an order with a wrong password', guess.status === 403 && still.status === 200, `HTTP ${guess.status}, the order is still there`);
  const again = await api('POST', '/orders', order.wire);
  check('placing the same order twice', again.status === 409, `HTTP ${again.status}`);
  const own = await placeOrder(`${text}\nOne more line.`);
  check('linking two orders by their address', own.answer.status === 201 && own.answer.body.address !== address, 'each has its own');
  if (info.demoPayment) {
    const greedy = await api('POST', '/demo-payment', { id: own.id, memo: buildMemo(own.key) });
    check('having the site pay for a contract that is not its example', greedy.body.error === 'not_the_example', greedy.body.error);
    const swapped = await api('POST', '/demo-payment', { id: order.id, memo: buildMemo(createOrderKey()) });
    check('paying with the key of another order', swapped.body.error === 'wrong_memo', swapped.body.error);
  } else {
    unchecked.push('misuse of the demo wallet: this server has none right now');
  }

  if (pay) {
    console.log('\nA real payment from our demo wallet. Only here does the key pass through our server.');
    const started = Date.now();
    const seconds = () => `${Math.round((Date.now() - started) / 1000)} s`;
    const { status, body } = await api('POST', '/demo-payment', { id: order.id, memo: buildMemo(order.key) });
    check('the demo wallet starts paying', status === 202, body.error ?? body.demo);
    let seen = '';
    let now = {};
    while (status === 202 && Date.now() - started < WAIT_MS) {
      now = (await api('GET', `/orders/${order.id}`, undefined, order.key)).body;
      if (now.state !== seen) console.log(`         ${seconds().padStart(5)}  ${now.state}${now.block ? `, block ${now.block}` : ''}`);
      seen = now.state;
      if (['done', 'failed'].includes(now.state)) break;
      // The AI is away. The order is kept and answered later, but not while we watch.
      const aiDown = now.state === 'delayed' && (await api('GET', '/info')).body.aiDown;
      if (now.state === 'delayed' && (aiDown || Date.now() - started > 3 * 60_000)) break;
      await sleep(3_000);
    }
    check('the payment is in the chain', Boolean(now.txids?.length), now.txids?.[0]);
    const passerby = await api('GET', `/orders/${order.id}`);
    check('the address of the order alone does not tell which payment it was', passerby.status === 200 && !JSON.stringify(passerby.body).includes(now.txids?.[0] ?? 'txids'));
    if (now.state === 'done') {
      const locked = await unseal(createOrderKey(), 'answer', fromBase64Url(now.answer)).catch(() => null);
      check('another key does not open the review', locked === null);
      const review = JSON.parse(await unseal(order.key, 'answer', fromBase64Url(now.answer)));
      check('our key does', review.findings.length > 0, `${review.findings.length} findings by ${review.model}`);
      if (review.recorded) unchecked.push(`a fresh review: the AI is unreachable, and the site gave the one it recorded on ${review.recorded}, which it says`);
      check('every finding quotes the contract', review.findings.every(({ quote }) => plain(quote).length > 10 && plain(text).includes(plain(quote))));
    } else {
      const { aiDown } = (await api('GET', '/info')).body;
      if (now.state === 'delayed' && aiDown) unchecked.push('the review: the site says that the AI is unreachable. The order would be answered later');
      else check('the review arrives', false, now.state ?? 'no answer');
    }
  }
}
