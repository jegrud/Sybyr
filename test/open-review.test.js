// npm run open:review: the memo alone opens the review, with no page and no network here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { buildMemo, createOrderKey, deriveOrderId, seal, toBase64Url } from '../src/shared/envelope.js';
import { buildPaymentUri } from '../src/shared/zip321.js';
import { openReview } from '../scripts/open-review.js';

const REVIEW = {
  documentType: 'Rental agreement',
  summary: 'A one-year lease with a steep penalty.',
  isContract: true,
  findings: [{ severity: 'high', quote: 'penalty of 50%', problem: 'Far above the usual.', suggestion: 'Cap it at 10%.' }],
  missing: ['Who repairs the heating'],
};

async function anOrder() {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const answer = toBase64Url(await seal(key, 'answer', JSON.stringify(REVIEW)));
  return { key, id, memo: buildMemo(key), answer };
}

// A site that answers from a table and records every request.
function fakeSite(orders) {
  const requests = [];
  const fetch = async (url, init = {}) => {
    requests.push({ url: String(url), init: JSON.stringify(init) });
    const id = new URL(url).pathname.split('/').pop();
    const order = orders[id];
    if (!order) return new Response('{"error":"not_found"}', { status: 404 });
    return Response.json(order);
  };
  return { fetch, requests };
}

test('the memo alone opens a finished review, and the key goes nowhere', async () => {
  const { key, id, memo, answer } = await anOrder();
  const site = fakeSite({ [id]: { state: 'done', answer } });
  const { ok, text } = await openReview(memo, { site: 'https://example.test', fetch: site.fetch });
  assert.equal(ok, true);
  assert.match(text, new RegExp(`Order ${id}`));
  assert.match(text, /A one-year lease with a steep penalty/);
  assert.match(text, /\[Dangerous\] penalty of 50%/);
  assert.match(text, /Who repairs the heating/);
  assert.equal(site.requests.length, 1);
  assert.equal(site.requests[0].url, `https://example.test/api/orders/${id}`);
  const secret = toBase64Url(key);
  assert.ok(!text.includes(secret), 'the key is not printed');
  assert.ok(!JSON.stringify(site.requests).includes(secret), 'the key is not sent');
});

test('a zcash: payment link opens the same review', async () => {
  const { id, memo, answer } = await anOrder();
  const uri = buildPaymentUri({ address: `utest1${'q'.repeat(100)}`, zatoshis: 160_000n, memo, network: 'test' });
  const site = fakeSite({ [id]: { state: 'done', answer } });
  const { ok, text } = await openReview(uri, { site: 'https://example.test', fetch: site.fetch });
  assert.equal(ok, true);
  assert.match(text, /Rental agreement/);
});

test('clear answers: no such order, not ready yet, wrong memo, changed answer, no server', async () => {
  const { id, memo, answer } = await anOrder();
  const other = await anOrder();
  const options = (orders) => ({ site: 'https://example.test', fetch: fakeSite(orders).fetch });

  const missing = await openReview(memo, options({}));
  assert.equal(missing.ok, false);
  assert.match(missing.text, /no such order/);

  const waiting = await openReview(memo, options({ [id]: { state: 'waiting', answer: null } }));
  assert.equal(waiting.ok, false);
  assert.match(waiting.text, /not ready yet \(state: waiting\)/);

  for (const bad of ['', 'hello', 'SYBYR1 short', `${memo.slice(0, -1)}!`]) {
    const result = await openReview(bad, options({}));
    assert.equal(result.ok, false);
    assert.match(result.text, /not a Sybyr memo/);
  }

  // Another order's answer under this order's number: the memo does not open it.
  const swapped = await openReview(memo, options({ [id]: { state: 'done', answer: other.answer } }));
  assert.equal(swapped.ok, false);
  assert.match(swapped.text, /does not open the answer/);
  assert.ok(!/penalty/.test(swapped.text));

  const down = await openReview(memo, {
    site: 'https://example.test',
    fetch: async () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    },
  });
  assert.equal(down.ok, false);
  assert.match(down.text, /cannot be reached \(ECONNREFUSED\)/);
  assert.ok(answer);
});

test('the command reads the memo from standard input, not from its arguments', () => {
  const run = spawnSync(process.execPath, ['scripts/open-review.js'], {
    input: 'not a memo\n',
    encoding: 'utf8',
    env: { ...process.env, SITE: 'http://127.0.0.1:9' },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /not a Sybyr memo/);
  assert.equal(run.stdout, '');
});
