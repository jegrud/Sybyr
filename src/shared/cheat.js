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

// What AES-GCM said: the first line of the text, or the name of the error.
const opening = (key, sealed) => unseal(key, 'document', sealed).then(
  (text) => ({ opened: true, said: JSON.stringify(text.split('\n')[0].slice(0, 60)) }),
  (error) => ({ opened: false, said: error.name }),
);

// Long values by their two ends, so that a request fits on the screen and can be compared
// with the one in the browser's developer tools.
export function brief(value) {
  if (typeof value === 'string') return value.length > 44 ? `${value.slice(0, 20)}…${value.slice(-8)} (${value.length})` : value;
  if (Array.isArray(value)) return value.map(brief);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, brief(inner)]));
  return value;
}

// One request and its answer, as they went over the wire.
export const exchange = (method, path, body, reply) => [
  { kind: 'sent', text: `${method} /api${path}${body ? `\n${JSON.stringify(brief(body))}` : ''}` },
  { kind: 'answer', text: `HTTP ${reply.status}\n${JSON.stringify(brief(reply.body ?? {}))}` },
];

// A trial order nobody needs, sent the way the page sends a real one.
export async function placeTrial({ request, contract, language }) {
  const key = createOrderKey();
  const id = await deriveOrderId(key);
  const password = await deriveErasePassword(key);
  // One line more than our example, so that this is nobody's and not the example itself.
  const sealed = await seal(key, 'document', `${contract}\n${id}`);
  const order = { id, document: toBase64Url(sealed), language, eraseHash: await fingerprint(password) };
  // Wrapped for the server's key of this hour, if it offers one.
  const { body: info } = await request('GET', '/info').catch(() => ({ body: null }));
  const transitKey = info?.transitKey;
  const { document, ...rest } = order;
  const wire = transitKey ? { ...rest, wrapped: await wrapDocument({ orderId: id, transitKey, document }) } : order;
  const placed = await request('POST', '/orders', { body: wire });
  if (placed.status !== 201) {
    throw Object.assign(new Error('The trial order was not accepted'), { code: placed.body?.error ?? 'unavailable' });
  }
  return { key, id, password, sealed, order, wire, path: `/orders/${id}`, wrapped: Boolean(transitKey) };
}

// `request(method, path, { body, password })` resolves to { status, body }.
// `onResult({ id, held, by, detail, proof })` is called after every attempt. `by` says who
// answered: 'browser' (computed here) or 'server'. `proof` is what was tried and what came
// back, word for word, so that nobody has to believe the verdict.
export async function tryToCheat({ request, contract, language, demoPayment = false, onResult = () => {} }) {
  const results = [];
  const report = (id, by, held, detail = '', proof = []) => {
    const result = { id, by, held: Boolean(held), detail: String(detail), proof };
    results.push(result);
    onResult(result);
  };

  const { key, id, password, sealed, wire, path, wrapped } = await placeTrial({ request, contract, language });
  // What somebody who recorded the upload holds: the sealed document as it went out.
  const recorded = fromBase64Url(wire.wrapped?.sealed ?? wire.document);
  try {
    const sent = JSON.stringify(wire);
    const inside = sent.includes(toBase64Url(key));
    report('keyInRequest', 'browser', !inside, sealed.length, [
      { kind: 'sent', text: `POST /api/orders\n${JSON.stringify(brief(wire))}` },
      { kind: 'tried', text: `request.includes(key) → ${inside} (${sent.length})` },
    ]);

    // With the right key it does open: without that the other attempts would prove nothing.
    const right = { kind: 'control', text: `decrypt(contract, rightKey) → ${(await opening(key, sealed)).said}` };
    const other = await opening(createOrderKey(), sealed);
    report('otherKey', 'browser', !other.opened, '', [{ kind: 'tried', text: `decrypt(contract, randomKey) → ${other.said}` }, right]);

    const forged = Uint8Array.from(sealed);
    const place = forged.length >> 1;
    forged[place] ^= 1;
    const bent = await opening(key, forged);
    report('forgedContract', 'browser', !bent.opened, '', [{ kind: 'tried', text: `contract[${place}] ^= 1\ndecrypt(contract, rightKey) → ${bent.said}` }, right]);

    // The memo stays in the shop's wallet for ever. With it and a recording of this upload,
    // the contract must still stay closed: the server's half of the road key is not in the memo.
    const replayed = await opening(key, recorded);
    report('memoOpensRecording', 'browser', !replayed.opened, wrapped ? 'wrapped' : 'not wrapped', [
      { kind: 'tried', text: `decrypt(recordedUpload, keyFromMemo) → ${replayed.said}` }, right,
    ]);

    const stranger = await request('GET', path);
    const seen = exchange('GET', path, null, stranger);
    report('freeAnswer', 'server', stranger.status === 200 && stranger.body.state === 'waiting' && !stranger.body.answer, stranger.body.state, seen);
    report('whichPayment', 'server', stranger.status === 200 && !('txids' in stranger.body) && !('times' in stranger.body), '', seen);

    const wrong = { password: toBase64Url(createOrderKey()) };
    const guess = await request('DELETE', path, { body: wrong });
    const still = await request('GET', path);
    report('deleteByStranger', 'server', guess.status === 403 && still.status === 200, `HTTP ${guess.status}`, exchange('DELETE', path, wrong, guess));

    const again = await request('POST', '/orders', { body: wire });
    report('sameOrderTwice', 'server', again.status === 409, `HTTP ${again.status}`, exchange('POST', '/orders', wire, again));

    if (demoPayment) {
      // The key goes to the server here, which is why it is a key nobody needs.
      const ask = { id, memo: buildMemo(key) };
      const greedy = await request('POST', '/demo-payment', { body: ask });
      report('payForMine', 'server', greedy.status >= 400 && greedy.body.error === 'not_the_example', `HTTP ${greedy.status}`, exchange('POST', '/demo-payment', ask, greedy));
    }
  } finally {
    // Also when something broke on the way: a trial must not leave anything behind.
    const erased = await request('DELETE', path, { body: { password } }).catch(() => ({ status: 0 }));
    const gone = await request('GET', path).catch(() => ({ status: 0 }));
    report('erased', 'server', erased.status === 200 && gone.status === 404, `HTTP ${gone.status}`, [
      ...exchange('DELETE', path, { password }, erased), ...exchange('GET', path, null, gone),
    ]);
  }
  return results;
}
