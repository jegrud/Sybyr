// HTTP API and static files. No cookies, no accounts, no request log.
//
//   GET    /api/info         price, network, limits, and the road key of this hour
//   POST   /api/orders       { id, wrapped, language, eraseHash } -> address and amount
//                            `wrapped` is the sealed document for the road, see transit.js;
//                            { document } in its place is refused: one layer is not enough.
//                            with { restore }: an order this server has lost
//   POST   /api/orders/:id/document { wrapped | document, password | restore }
//                            the same document again, after a restart took its memory key
//   GET    /api/orders/:id   state, and the encrypted answer when it is done
//   DELETE /api/orders/:id   { password } -> erase the order now, not after 24 hours
//   POST   /api/orders/:id/refund { password, address } -> money back, see refunds.js
//   POST   /api/demo-payment { id, memo } -> we pay for our own example contract
//
// The browser never sends the order key here. It sends the order id, which is
// derived from the key one way, and puts the key into the payment memo itself.
// The demo payment is the one exception, see demo-payer.js.
//
// The memo stays in our wallet for ever, so the document is closed off once more on
// the road and on disk by keys that live only in memory: docs/memory-keys.md.

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';

import { LANGUAGES, MAX_DOCUMENT_CHARS } from './analyze.js';
import { fingerprint } from '../shared/envelope.js';
import { DemoPayError } from './demo-payer.js';
import { TransitKeys } from './memory-keys.js';
import { documentHash, isOrderId, KEEP_PAID_MS } from './orders.js';
import { RefundError } from './refunds.js';
import { isWrapped, TRANSIT_OVERHEAD, TransitError } from '../shared/transit.js';

// The longest contract, at most 3 bytes a character, with 28 bytes of nonce and
// tag, in base64url.
export const MAX_SEALED_CHARS = Math.ceil(((MAX_DOCUMENT_CHARS * 3 + 28) * 4) / 3);
// The same document with the road's layer around it: 28 bytes more.
const MAX_WRAPPED_CHARS = Math.ceil(((MAX_DOCUMENT_CHARS * 3 + 28 + TRANSIT_OVERHEAD) * 4) / 3);
const MAX_BODY_BYTES = MAX_WRAPPED_CHARS + 1_000;
const MAX_SMALL_BODY_BYTES = 4_096;
const REQUEST_TIMEOUT_MS = 30_000;
const HEADERS_TIMEOUT_MS = 15_000;
// Nonce and tag alone: anything shorter cannot be one of our envelopes.
const MIN_SEALED_CHARS = 38;
const MAX_STORED_ORDERS = 1_000;
// Enough for a hall full of people behind one address.
const ORDERS_PER_HOUR = 60;
// Erasing and refunds cost little, but each compares a password. The page's own trial attack
// uses a handful.
const CHANGES_PER_HOUR = 300;
// The demo wallet pays for everybody out of one small daily budget, so nobody may empty it alone.
const DEMO_PAYMENTS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;
// Orders that can still use their document. A finished, failed or refunded one never asks for it.
const NEEDS_DOCUMENT = new Set(['waiting', 'seen', 'underpaid', 'no_memo', 'wrong_memo', 'paid', 'delayed']);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

// Nothing is loaded from or sent to other sites by our pages.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
    "connect-src 'self'; worker-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// Files are read once into a fixed list, so no request can reach another path.
function loadFiles(folders) {
  const files = new Map();
  for (const [prefix, folder] of Object.entries(folders)) {
    for (const name of readdirSync(folder)) {
      const type = TYPES[extname(name)];
      if (type) files.set(`${prefix}${name}`, { type, body: readFileSync(new URL(name, folder)) });
    }
  }
  files.set('/', files.get('/index.html'));
  return files;
}

async function readJson(request, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(request.headers['content-length']);
  if (declared > maxBytes) throw new HttpError(413, 'too_large');
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

// One household or server gets 2^64 addresses in IPv6, so its network counts as
// one visitor. "2001:db8::1" is short for "2001:db8:0:0:0:0:0:1".
export function visitorName(address) {
  if (!address.includes(':') || address.includes('.')) return address;
  const [head, tail] = address.split('::').map((half) => half.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(':');
}

// Takes the same time wherever the first difference is.
function sameText(given, expected) {
  const [a, b] = [given, expected].map((text) => Buffer.from(String(text)));
  return a.length === b.length && timingSafeEqual(a, b);
}

// Counts per visitor in memory, only to stop floods.
function createLimiter(now, perHour) {
  let windowStart = now();
  let counts = new Map();
  const allow = (visitor) => {
    if (now() - windowStart > HOUR_MS) {
      windowStart = now();
      counts = new Map();
    }
    const count = (counts.get(visitor) ?? 0) + 1;
    counts.set(visitor, count);
    return count <= perHour;
  };
  allow.undo = (visitor) => counts.set(visitor, Math.max(0, (counts.get(visitor) ?? 0) - 1));
  return allow;
}

// `ticketSecret`: on a host that may wipe its disk, the customer's browser keeps
// the encrypted order and a ticket signed by us. If the order is lost, the page
// brings both back, and the payment is found on the chain again. The secret must
// outlive the disk. `onRestore(id)` looks for payments that came meanwhile.
// `visitorHeader`: where the host's proxy names the visitor. It must be a header
// the proxy overwrites. X-Forwarded-For will not do: visitors can start it with
// any address they like, and so get around the limit.
// `temporary`: the host may wipe orders at any time, and the page says so.
// `simulated`: the wallet and the AI are not real, and the page says so.
// `version`: the commit that is running, where the host tells it.
export function createApp({
  store,
  wallet,
  price,
  network,
  folders,
  treasury,
  visitorHeader = null,
  ticketSecret = null,
  onRestore = () => {},
  temporary = false,
  simulated = false,
  version = null,
  demoPayer = null,
  refunder = null,
  countOrders = () => 0,
  aiProblem = () => null,
  aiCheckedAt = () => null,
  backupAi = null,
  block = () => null,
  now = Date.now,
  transit = new TransitKeys({ now }),
  // Uploads under one layer only, as pages sent them before December 20. Tests still do.
  plainUploads = false,
}) {
  const files = loadFiles(folders);
  const allowOrder = createLimiter(now, ORDERS_PER_HOUR);
  const allowChange = createLimiter(now, CHANGES_PER_HOUR);
  const allowDemo = createLimiter(now, DEMO_PAYMENTS_PER_HOUR);
  const startedAt = new Date(now()).toISOString();

  async function info(request) {
    const { tenge, zatoshis, usdPerZec, estimated = false } = await price.quote();
    const { completed, earnedZatoshis, spentCents } = store.stats;
    const earnedCents = (Number(earnedZatoshis) / 1e8) * usdPerZec * 100;
    const priceCents = Math.round((Number(zatoshis) / 1e8) * usdPerZec * 100);
    return {
      network,
      temporary,
      simulated,
      version,
      // The totals below count from here. It also shows whether the host let us sleep.
      startedAt,
      // False when the host does not name its visitors, and they share one limit.
      visitorKnown: !visitorHeader || Boolean(request.headers[visitorHeader]),
      demoPayment: demoPayer?.available ?? false,
      refunds: refunder?.available ?? false,
      // From the last order or the last check, whichever came later.
      aiDown: aiProblem() === undefined ? null : aiProblem() !== null,
      // Ours to fix when it says insufficient_credits or spend_limit_reached.
      aiProblem: aiProblem() ?? null,
      // When Overpay was last checked (ISO timestamp), or null before the first check.
      aiCheckedAt: aiCheckedAt() ?? null,
      // Safe public description of the backup AI provider, never key or URL.
      backupAi: (() => {
        const backup = typeof backupAi === 'function' ? backupAi() : backupAi;
        return backup ? { name: String(backup.name), model: String(backup.model) } : null;
      })(),
      // The last block our wallet has read.
      block: block(),
      tenge,
      zatoshis: String(zatoshis),
      // No dollars on the page when the rate is only our estimate.
      priceCents: estimated ? null : priceCents,
      maxDocumentChars: MAX_DOCUMENT_CHARS,
      // The key the page encrypts the upload for. It lives in memory and changes every hour.
      transitKey: await transit.current(),
      stats: { completed, earnedCents: estimated ? null : earnedCents, spentCents, onChain: countOrders((zatoshis * 4n) / 5n) },
      funding: treasury?.summary ?? null,
    };
  }

  function visitor(request) {
    return visitorName((visitorHeader && request.headers[visitorHeader]) || request.socket.remoteAddress);
  }

  // Fixes everything about an order: without our signature somebody could claim
  // another address or a lower price, swap the document after the demo wallet
  // agreed to pay, or turn on backup AI consent without the customer.
  const sign = ({ id, address, zatoshis, createdAt, language, document, eraseHash, backup = false }) => {
    const contents = createHash('sha256').update(document).digest('base64url');
    const fields = JSON.stringify([id, address, zatoshis, createdAt, language, contents, eraseHash, Boolean(backup)]);
    return createHmac('sha256', ticketSecret).update(fields).digest();
  };

  // A ticket is good for as long as an order with money in it is kept.

  function isOurs({ id, language, document, eraseHash, backup = false }, { address, zatoshis, createdAt, ticket }) {
    if (!ticketSecret || typeof ticket !== 'string' || store.wasDeleted(id)) return false;
    const given = Buffer.from(ticket, 'base64url');
    const expected = sign({ id, address, zatoshis, createdAt, language, document, eraseHash, backup });
    return given.length === expected.length && timingSafeEqual(given, expected) && now() - createdAt < KEEP_PAID_MS;
  }

  function mapTransitError(error) {
    if (!(error instanceof TransitError)) return error;
    // The page asks for the new key and sends again, without bothering the customer.
    if (error.code === 'transit_key_expired') return new HttpError(409, 'transit_key_expired');
    // A recording played back: whatever it was for, it is not done a second time.
    if (error.code === 'replayed') return new HttpError(409, 'replayed');
    return new HttpError(422, 'bad_transit');
  }

  // The document as the browser sealed it, with the road's layer taken off in memory.
  // Everything after this sees only that inner document: its size, the ticket, the hash.
  async function innerDocument(id, body, { remember = false } = {}) {
    const { wrapped, document } = body;
    if (wrapped === undefined) {
      if (!plainUploads) throw new HttpError(422, 'old_page');
      return document;
    }
    if (document !== undefined || !isWrapped(wrapped, MAX_WRAPPED_CHARS)) throw new HttpError(422, 'bad_order');
    try {
      return await transit.open(id, wrapped, { remember });
    } catch (error) {
      throw mapTransitError(error);
    }
  }

  function commitTransit(wrapped) {
    if (wrapped === undefined) return;
    try {
      transit.remember(wrapped.keyId, wrapped.clientKey);
    } catch (error) {
      throw mapTransitError(error);
    }
  }

  const isDocument = (document) =>
    typeof document === 'string' &&
    document.length >= MIN_SEALED_CHARS &&
    document.length <= MAX_SEALED_CHARS &&
    document.length % 4 !== 1 && // No bytes encode to such a length.
    /^[A-Za-z0-9_-]+$/.test(document);

  async function createOrder(request) {
    if (!allowOrder(visitor(request))) throw new HttpError(429, 'too_many_orders');
    const body = (await readJson(request)) ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) throw new HttpError(422, 'bad_order');
    const { id, language, eraseHash, restore, backup } = body;
    if (
      !isOrderId(id) ||
      !/^[A-Za-z0-9_-]{43}$/.test(eraseHash) ||
      typeof language !== 'string' ||
      !Object.hasOwn(LANGUAGES, language)
    ) {
      throw new HttpError(422, 'bad_order');
    }
    const document = await innerDocument(id, body, { remember: false });
    if (!isDocument(document)) throw new HttpError(422, 'bad_order');
    if (store.get(id)) throw new HttpError(409, 'order_exists');
    if (restore && !isOurs({ id, language, document, eraseHash, backup: backup === true }, restore)) {
      throw new HttpError(422, 'bad_ticket');
    }
    // A recording of the upload, replayed while its road key still lives, must not bring
    // back an order its customer erased: with the memo, somebody could then pay for it
    // and read the review. (With a ticket, isOurs has refused it already.)
    if (store.wasDeleted(id)) throw new HttpError(409, 'order_deleted');
    const { address, zatoshis, createdAt } = restore ?? {
      zatoshis: String((await price.quote()).zatoshis),
      address: await wallet.newAddress(),
      createdAt: now(),
    };
    // Asked again: the same order may have arrived or been erased while we waited.
    if (store.get(id)) throw new HttpError(409, 'order_exists');
    if (store.wasDeleted(id)) throw new HttpError(409, 'order_deleted');
    if (!store.makeRoom(MAX_STORED_ORDERS, now())) throw new HttpError(503, 'busy');
    commitTransit(body.wrapped);
    const order = { id, createdAt, language, document, eraseHash, address, zatoshis, state: 'waiting' };
    if (backup === true) order.backup = true; // Permission to ask the backup AI. See worker.js.
    if (restore) order.restoredAt = now();
    store.save(order);
    if (restore) onRestore(id);
    return {
      address,
      zatoshis,
      network,
      ...(ticketSecret && { createdAt, ticket: sign(order).toString('base64url') }),
    };
  }

  // The address of this request holds the id, and a host may log it next to the IP. Whoever
  // reads such a log must not learn from us which transaction it was, so that part needs the
  // password, which travels in a header. The answer itself is encrypted.
  async function isOwner(request, order) {
    const password = /^sybyr ([A-Za-z0-9_-]{22})$/i.exec(request.headers.authorization ?? '')?.[1];
    return Boolean(password) && sameText(await fingerprint(password), order.eraseHash);
  }

  // A restart took the memory key of this order's document, and the customer's page
  // still has the document. It must be the very document of the order, and only its
  // customer may send it: with the erase password, or with our ticket.
  async function provideDocument(request, id) {
    if (!allowOrder(visitor(request))) throw new HttpError(429, 'too_many_orders');
    const body = (await readJson(request)) ?? {};
    if (typeof body !== 'object' || Array.isArray(body)) throw new HttpError(422, 'bad_order');
    const order = isOrderId(id) ? store.get(id) : null;
    if (!order) throw new HttpError(404, 'not_found');
    const { password, restore } = body;
    const proof = typeof password === 'string' && (await fingerprint(password));
    const byPassword = Boolean(proof) && sameText(proof, order.eraseHash);
    const hasTicket = Boolean(restore) && typeof restore === 'object' && typeof restore.ticket === 'string';
    if (!byPassword && !hasTicket) throw new HttpError(403, 'wrong_password');
    const document = await innerDocument(id, body, { remember: false });
    if (!isDocument(document)) throw new HttpError(422, 'bad_order');
    const { language, eraseHash, address, zatoshis, createdAt, backup } = order;
    const byTicket = !byPassword && hasTicket
      && isOurs({ id, language, document, eraseHash, backup: Boolean(backup) }, { address, zatoshis, createdAt, ticket: restore.ticket });
    if (!byPassword && !byTicket) throw new HttpError(403, 'wrong_password');
    // The ticket signs the document itself; with the password, the stored fingerprint decides.
    if (!byTicket && !(order.documentHash && sameText(documentHash(document), order.documentHash))) {
      throw new HttpError(422, 'other_document');
    }
    // Asked again: another tab may have sent it while we checked.
    const latest = store.get(id);
    if (!latest) throw new HttpError(404, 'not_found');
    if (store.hasDocument(id)) return { state: latest.state, needsDocument: false };
    if (!NEEDS_DOCUMENT.has(latest.state)) throw new HttpError(409, 'not_needed');
    commitTransit(body.wrapped);
    store.save({ ...latest, document });
    // A payment that came meanwhile is read again, now with a document to work on.
    onRestore(id);
    return { state: latest.state, needsDocument: false };
  }

  async function showOrder(request, id) {
    const order = readOrder(id);
    if (await isOwner(request, store.get(id) ?? {})) return order;
    const { txids, block: at, times, refund, ...open } = order;
    // That money went back is no secret, the transaction it went back in is.
    return { ...open, refund: refund && { ...refund, txid: null } };
  }

  function readOrder(id) {
    const order = store.get(id);
    if (!order) throw new HttpError(404, 'not_found');
    const { state, answer = null, reason = null, receivedZatoshis = '0', zatoshis, refund = null, txids = [] } = order;
    const { createdAt: created, seenAt: seen, paidAt: paid, answeredAt: answered, block = null } = order;
    return {
      state,
      answer,
      reason,
      zatoshis,
      receivedZatoshis,
      refundableZatoshis: String(refunder?.quote(order) ?? 0),
      refund,
      txids,
      block,
      // When things happened here, for the customer's own record. JSON leaves out what did not.
      times: { created, seen, paid, answered },
      // A restart took the memory key of the document: the customer's page sends it again.
      needsDocument: NEEDS_DOCUMENT.has(state) && !store.hasDocument(id),
      // After a restart only the mark on the order is left. It says that the key passed
      // through this server, not that a payment went out, so it counts once money came.
      demo: demoPayer?.progress(id) ?? (order.demo && state !== 'waiting' ? 'sent' : null),
    };
  }

  // The id alone is not enough: it is part of addresses that a host may log.
  async function readOwned(request, id) {
    if (!allowChange(visitor(request))) throw new HttpError(429, 'too_many_requests');
    const body = (await readJson(request, MAX_SMALL_BODY_BYTES)) ?? {};
    const { password } = body;
    const proof = typeof password === 'string' && (await fingerprint(password));
    const order = store.get(id);
    if (!order) throw new HttpError(404, 'not_found');
    if (!proof || !sameText(proof, order.eraseHash)) throw new HttpError(403, 'wrong_password');
    return { order, body };
  }

  async function refundOrder(request, id) {
    if (!refunder) throw new HttpError(404, 'not_found');
    const { body } = await readOwned(request, id);
    try {
      refunder.start(id, typeof body.address === 'string' ? body.address.trim() : null);
    } catch (error) {
      throw error instanceof RefundError ? new HttpError(422, error.code) : error;
    }
    return readOrder(id);
  }

  async function eraseOrder(request, id) {
    const { order } = await readOwned(request, id);
    // Its record is the proof that the money went back. Nothing private is left in it.
    if (order.state === 'refund') throw new HttpError(409, 'refunded');
    store.remove(id, { byCustomer: true, now: now() });
    return { state: 'deleted' };
  }

  async function payDemo(request) {
    if (!demoPayer) throw new HttpError(404, 'not_found');
    const { id, memo } = (await readJson(request, MAX_SMALL_BODY_BYTES)) ?? {};
    const order = isOrderId(id) && store.get(id);
    if (!order) throw new HttpError(404, 'not_found');
    const document = store.document(id);
    if (document === null) throw new HttpError(409, 'needs_document');
    // Where the host does not name its visitors they would all share one limit.
    const known = !visitorHeader || Boolean(request.headers[visitorHeader]);
    const allowed = !known || allowDemo(visitor(request));
    if (!allowed) throw new HttpError(429, 'too_many_payments');
    try {
      await demoPayer.start({ ...order, document }, memo);
    } catch (error) {
      // What was refused cost nothing, and must not use up the visitor's share.
      if (known && error instanceof DemoPayError) allowDemo.undo(visitor(request));
      throw error instanceof DemoPayError ? new HttpError(422, error.code) : error;
    }
    store.update(id, { demo: true });
    return { demo: 'sending' };
  }

  async function route(request, path) {
    if (path === '/api/info' && request.method === 'GET') return [200, await info(request)];
    if (path === '/api/orders' && request.method === 'POST') return [201, await createOrder(request)];
    if (path === '/api/demo-payment' && request.method === 'POST') return [202, await payDemo(request)];
    const documentId = /^\/api\/orders\/([^/]+)\/document$/.exec(path)?.[1];
    if (documentId && request.method === 'POST') return [200, await provideDocument(request, documentId)];
    const refundId = /^\/api\/orders\/([^/]+)\/refund$/.exec(path)?.[1];
    if (refundId && request.method === 'POST') return [202, await refundOrder(request, refundId)];
    const id = /^\/api\/orders\/([^/]+)$/.exec(path)?.[1];
    if (id && request.method === 'GET') return [200, await showOrder(request, id)];
    if (id && request.method === 'DELETE') return [200, await eraseOrder(request, id)];
    throw new HttpError(404, 'not_found');
  }

  const server = createServer(async (request, response) => {
    const path = request.url.split('?')[0];
    const send = (status, type, body) => {
      response.writeHead(status, {
        ...SECURITY_HEADERS,
        'Content-Type': type,
        'Cache-Control': path.startsWith('/api/') ? 'no-store' : 'no-cache',
      });
      response.end(request.method === 'HEAD' ? undefined : body);
    };

    const file = files.get(path);
    if (file && ['GET', 'HEAD'].includes(request.method)) return send(200, file.type, file.body);
    try {
      const [status, body] = await route(request, path);
      return send(status, 'application/json', JSON.stringify(body));
    } catch (error) {
      const known = error instanceof HttpError;
      if (!known) console.error(`Request failed: ${error.code ?? error.name}`);
      const [status, code] = known ? [error.status, error.code] : [503, 'unavailable'];
      return send(status, 'application/json', JSON.stringify({ error: code }));
    }
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  return server;
}
