import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OverpayClient, OverpayError } from '../src/server/overpay.js';

// Overpay is simulated here; `npm run check:overpay` talks to the real service.
function simulate(...responses) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    const { status = 200, body } = responses.shift();
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  const client = new OverpayClient({ token: 'test-token', fetch, sleep: async () => {} });
  return { client, requests };
}

const CALL = {
  model: 'test/model',
  messages: [{ role: 'user', content: 'Привет' }],
  maxTokens: 100,
  authorizationCents: 25,
  idempotencyKey: 'order-1',
};
const order = (fields) => ({ body: { data: { id: 'o1', payment_status: 'paid', ...fields } } });
const delivered = (content, fields) =>
  order({
    fulfillment_status: 'delivered',
    delivered_content: JSON.stringify(content),
    ...fields,
  });

test('a call is placed once, polled and returned with its real cost', async () => {
  const { client, requests } = simulate(
    order({ fulfillment_status: 'awaiting_seller' }),
    order({ fulfillment_status: 'processing' }),
    delivered({ error: false, model: 'm', description: 'Ответ' }, { captured_cents: 3.5 }),
  );
  assert.deepEqual(await client.complete(CALL), {
    orderId: 'o1', text: 'Ответ', model: 'm', chargedCents: 3.5,
  });

  assert.deepEqual(requests.map((r) => r.method), ['POST', 'GET', 'GET']);
  const [placed] = requests;
  assert.equal(placed.headers['Idempotency-Key'], 'order-1');
  assert.equal(placed.headers.Authorization, 'Bearer test-token');
  assert.equal(placed.body.authorization_cents, 25);
  assert.equal(placed.body.pay, 'merchant_credits');
  assert.deepEqual(JSON.parse(placed.body.buyer_note), {
    model: 'test/model', messages: CALL.messages, max_tokens: 100,
  });
});

test('a long answer is downloaded from its link without sending our key', async () => {
  const { client, requests } = simulate(
    order({
      fulfillment_status: 'delivered',
      captured_cents: 4,
      delivered_content_url: 'https://files.example/answer',
    }),
    { body: { error: false, model: 'm', description: 'Длинный ответ' } },
  );
  assert.equal((await client.complete(CALL)).text, 'Длинный ответ');
  assert.equal(requests[1].url, 'https://files.example/answer');
  assert.equal(requests[1].headers, undefined);
});

test('a failed download of the answer is reported', async () => {
  const { client } = simulate(
    order({ fulfillment_status: 'delivered', delivered_content_url: 'https://files.example/a' }),
    { status: 404, body: 'gone' },
  );
  await assert.rejects(client.complete(CALL), { code: 'download_failed', orderId: 'o1' });
});

test('API errors keep their code', async () => {
  const { client } = simulate({
    status: 402,
    body: { error: 'Not enough credits', code: 'insufficient_credits' },
  });
  await assert.rejects(client.complete(CALL), { code: 'insufficient_credits', status: 402 });
});

test('an unpaid order is an error, not an endless wait', async () => {
  const { client, requests } = simulate(
    order({ payment_status: 'pending', payment: { code: 'spend_limit_reached' } }),
  );
  await assert.rejects(client.complete(CALL), { code: 'spend_limit_reached' });
  assert.equal(requests.length, 1);
});

test('trouble with downloading a finished answer is not a reason to buy it again', async () => {
  const link = order({ fulfillment_status: 'delivered', delivered_content_url: 'https://files.example/answer' });
  const refused = simulate(link, { status: 503, body: 'busy' });
  await assert.rejects(refused.client.complete(CALL), { code: 'download_failed', unfinished: true });
  const offline = simulate(link); // No second response: the connection breaks.
  await assert.rejects(offline.client.complete(CALL), { code: 'download_failed', unfinished: true });
});

test('an answer that cannot be read is asked for again, not bought again', async () => {
  const page = simulate({ status: 200, body: '<html>maintenance</html>' });
  await assert.rejects(page.client.complete(CALL), { code: 'unreadable_answer', unfinished: true });
  const cut = simulate(order({ fulfillment_status: 'delivered', delivered_content: '{"description": "half' }));
  await assert.rejects(cut.client.complete(CALL), { code: 'download_failed', unfinished: true });
});

test('failed and rejected work is reported with the order id', async () => {
  const failed = simulate(order({ fulfillment_status: 'failed', fulfillment_error: 'boom' }));
  await assert.rejects(failed.client.complete(CALL), { message: 'boom', code: 'failed', orderId: 'o1' });

  const rejected = simulate(
    order({ fulfillment_status: 'rejected', rejection: { reason_code: 'authorization_too_small' } }),
  );
  await assert.rejects(rejected.client.complete(CALL), { code: 'authorization_too_small' });
});

test('an empty answer is an error', async () => {
  const { client } = simulate(delivered({ error: false, description: '' }));
  await assert.rejects(client.complete(CALL), { code: 'empty_answer' });
});

test('waiting stops at the time limit', async () => {
  const { client } = simulate(order({ fulfillment_status: 'processing' }));
  await assert.rejects(client.complete({ ...CALL, timeoutMs: 0 }), { code: 'timeout' });
});

test('an HTML error page does not crash the client', async () => {
  const { client } = simulate({ status: 502, body: '<html>Bad gateway</html>' });
  await assert.rejects(client.balanceCents(), { status: 502, code: 'unknown' });
  const maintenance = simulate({ status: 200, body: '<html>maintenance</html>' });
  await assert.rejects(maintenance.client.balanceCents(), { code: 'unreadable_answer' });
  const badAllowance = simulate({ status: 200, body: '<html>maintenance</html>' });
  await assert.rejects(badAllowance.client.allowance(), { code: 'unreadable_answer' });
});

test('any error while polling an already-paid order asks again instead of buying a second call', async () => {
  const pending = order({ fulfillment_status: 'processing' });
  const rateLimited = simulate(pending, { status: 429, body: { error: 'Slow down', code: 'rate_limited' } });
  await assert.rejects(rateLimited.client.complete(CALL), { code: 'rate_limited', orderId: 'o1', unfinished: true });

  const busy = simulate(pending, { status: 503, body: { error: 'Busy', code: 'upstream_unavailable' } });
  await assert.rejects(busy.client.complete(CALL), { code: 'upstream_unavailable', orderId: 'o1', unfinished: true });

  const html = simulate(pending, { status: 200, body: '<html>maintenance</html>' });
  await assert.rejects(html.client.complete(CALL), { code: 'unreadable_answer', orderId: 'o1', unfinished: true });
});

test('the balance counts only credits that pay for inference', async () => {
  const { client } = simulate({
    body: { data: [{ core: false, balance_cents: 900 }, { core: true, balance_cents: '5000.0' }] },
  });
  assert.equal(await client.balanceCents(), 5000);
  const empty = simulate({ body: { data: [] } });
  assert.equal(await empty.client.balanceCents(), 0);
});

test('a missing key fails at once', () => {
  assert.throws(() => new OverpayClient({ token: '' }), OverpayError);
});
