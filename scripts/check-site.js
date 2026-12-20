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
import { formatZec } from '../src/shared/zip321.js';

const options = process.argv.slice(2);
const site = options.find((option) => /^https?:/.test(option)) ?? 'https://sybyr.onrender.com';
const pay = options.includes('--pay');
const WAIT_MS = 10 * 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(what, passed, detail = '') {
  if (!passed) failures += 1;
  console.log(`${passed ? '  ok   ' : '  FAIL '} ${what}${detail && `: ${detail}`}`);
}

async function api(method, path, body) {
  const response = await fetch(new URL(`/api${path}`, site), {
    method,
    headers: body && { 'Content-Type': 'application/json' },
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
  return { key, id, sent, answer: await api('POST', '/orders', sent) };
}

console.log(`\n${site}`);
const { body: info } = await api('GET', '/info');
if (!info.network) throw new Error('This is not a Sybyr site, or it is not awake yet. Try again in a minute.');
console.log(`  ${info.network}net, block ${info.block ?? 'not known yet'}, commit ${info.version?.slice(0, 7) ?? 'not named'}${info.simulated ? ', SIMULATED wallet and AI' : ''}`);

console.log('\nBefore the payment');
const order = await placeOrder(text);
check('an order needs no name, email or account', order.answer.status === 201, `${formatZec(BigInt(order.answer.body.zatoshis ?? 0))} to a fresh address`);
const request = JSON.stringify(order.sent);
check('the key is not in what was sent', !request.includes(toBase64Url(order.key)));
check('personal data is not even inside the encrypted contract', entries.every(({ value }) => !text.includes(value)), `${entries.length} values stayed here`);
const stranger = await unseal(createOrderKey(), 'document', fromBase64Url(order.sent.document)).catch(() => null);
check('another key does not open the contract', stranger === null);
const early = await api('GET', `/orders/${order.id}`);
check('nobody gets an answer before paying', early.body.state === 'waiting' && early.body.answer === null);

console.log('\nAttempts that must fail');
const guess = await api('DELETE', `/orders/${order.id}`, { password: toBase64Url(createOrderKey()) });
check('deleting an order with a wrong password', guess.status >= 400, `HTTP ${guess.status}`);
const again = await api('POST', '/orders', order.sent);
check('placing the same order twice', again.status === 409, `HTTP ${again.status}`);
const own = await placeOrder(`${text}\nOne more line.`);
if (info.demoPayment) {
  const greedy = await api('POST', '/demo-payment', { id: own.id, memo: buildMemo(own.key) });
  check('having the site pay for a contract that is not its example', greedy.body.error === 'not_the_example', greedy.body.error);
  const swapped = await api('POST', '/demo-payment', { id: order.id, memo: buildMemo(createOrderKey()) });
  check('paying with the key of another order', swapped.body.error === 'wrong_memo', swapped.body.error);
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
    now = (await api('GET', `/orders/${order.id}`)).body;
    if (now.state !== seen) console.log(`         ${seconds().padStart(5)}  ${now.state}${now.block ? `, block ${now.block}` : ''}`);
    seen = now.state;
    if (['done', 'failed'].includes(now.state)) break;
    // The AI is away. The order is kept and answered later, but not while we watch.
    if (now.state === 'delayed' && (info.aiDown || Date.now() - started > 3 * 60_000)) break;
    await sleep(3_000);
  }
  check('the payment is in the chain', Boolean(now.txids?.length), now.txids?.[0]);
  if (now.state === 'done') {
    const locked = await unseal(createOrderKey(), 'answer', fromBase64Url(now.answer)).catch(() => null);
    check('another key does not open the review', locked === null);
    const review = JSON.parse(await unseal(order.key, 'answer', fromBase64Url(now.answer)));
    check('our key does', review.findings.length > 0, `${review.findings.length} findings by ${review.model}`);
    check('every finding quotes the contract', review.findings.every(({ quote }) => text.replace(/\s+/g, ' ').toLowerCase().includes(quote.replace(/\s+/g, ' ').toLowerCase())));
  } else {
    console.log(`         The review is not there yet (${now.state}). ${info.aiDown ? 'The site says that the AI is unreachable.' : ''}`);
  }
}

console.log('\nAfterwards');
for (const { id, key } of [own, order]) {
  const erased = await api('DELETE', `/orders/${id}`, { password: await deriveErasePassword(key) });
  const gone = await api('GET', `/orders/${id}`);
  check('the order can be deleted with the key, and is gone', erased.status === 200 && gone.status === 404);
}
console.log(failures === 0 ? '\nEverything holds.\n' : `\n${failures} checks failed.\n`);
process.exitCode = failures === 0 ? 0 : 1;
