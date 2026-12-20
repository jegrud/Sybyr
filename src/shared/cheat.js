// Tries to cheat the server it runs against, so that a visitor need not believe us.
//
// It places a real order with a real encrypted contract, attacks it in the ways that
// would hurt a customer, and erases it. Nothing is paid. The answers come from the
// server and from AES-GCM, not from this file: if an attack works, that is reported too.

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
} from './envelope.js';
import { wrapDocument } from './transit.js';

const opens = (key, sealed) => unseal(key, 'document', sealed).then(() => true, () => false);

// `request(method, path, { body, password })` resolves to { status, body }.
// `onResult({ id, held, by, detail })` is called after every attempt. `by` says who
// answered: 'browser' (computed here) or 'server'.
export async function tryToCheat({ request, contract, language, demoPayment = false, onResult = () => {} }) {
  const results = [];
  const report = (id, by, held, detail = '') => {
    const result = { id, by, held: Boolean(held), detail: String(detail) };
    results.push(result);
    onResult(result);
  };

  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const password = await deriveErasePassword(key);
  // One line more than our example, so that this is nobody's and not the example itself.
  const sealed = await seal(key, 'document', `${contract}\n${id}`);
  const order = { id, document: toBase64Url(sealed), language, eraseHash: await fingerprint(password) };
  const path = `/orders/${id}`;
  // Sent the way the page sends it: wrapped for the server's key of this hour, if it offers one.
  const { body: info } = await request('GET', '/info').catch(() => ({ body: null }));
  const transitKey = info?.transitKey;
  const { document, ...rest } = order;
  const wire = transitKey ? { ...rest, wrapped: await wrapDocument({ orderId: id, transitKey, document }) } : order;
  // What somebody who recorded the upload holds: the sealed document as it went out.
  const recorded = fromBase64Url(wire.wrapped?.sealed ?? document);

  const placed = await request('POST', '/orders', { body: wire });
  if (placed.status !== 201) {
    throw Object.assign(new Error('The trial order was not accepted'), { code: placed.body?.error ?? 'unavailable' });
  }
  try {
    report('keyInRequest', 'browser', !JSON.stringify(wire).includes(toBase64Url(key)), sealed.length);
    report('otherKey', 'browser', !(await opens(createOrderKey(), sealed)));

    const forged = fromBase64Url(order.document);
    forged[forged.length >> 1] ^= 1;
    report('forgedContract', 'browser', !(await opens(key, forged)));

    // The memo stays in the shop's wallet for ever. With it and a recording of this upload,
    // the contract must still stay closed: the server's half of the road key is not in the memo.
    report('memoOpensRecording', 'browser', !(await opens(key, recorded)), transitKey ? 'wrapped' : 'not wrapped');

    const stranger = await request('GET', path);
    report('freeAnswer', 'server', stranger.status === 200 && stranger.body.state === 'waiting' && !stranger.body.answer, stranger.body.state);
    report('whichPayment', 'server', stranger.status === 200 && !('txids' in stranger.body) && !('times' in stranger.body));

    const guess = await request('DELETE', path, { body: { password: toBase64Url(createOrderKey()) } });
    const still = await request('GET', path);
    report('deleteByStranger', 'server', guess.status === 403 && still.status === 200, `HTTP ${guess.status}`);

    const again = await request('POST', '/orders', { body: wire });
    report('sameOrderTwice', 'server', again.status === 409, `HTTP ${again.status}`);

    if (demoPayment) {
      // The key goes to the server here, which is why it is a key nobody needs.
      const greedy = await request('POST', '/demo-payment', { body: { id, memo: buildMemo(key) } });
      report('payForMine', 'server', greedy.status >= 400 && greedy.body.error === 'not_the_example', `HTTP ${greedy.status}`);
    }
  } finally {
    // Also when something broke on the way: a trial must not leave anything behind.
    const erased = await request('DELETE', path, { body: { password } }).catch(() => ({ status: 0 }));
    const gone = await request('GET', path).catch(() => ({ status: 0 }));
    report('erased', 'server', erased.status === 200 && gone.status === 404, `HTTP ${gone.status}`);
  }
  return results;
}
