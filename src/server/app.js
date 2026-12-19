// HTTP API and static files. No cookies, no accounts, no request log.
//
//   GET    /api/info         price, network and limits
//   POST   /api/orders       { id, document, language } -> address and amount
//   GET    /api/orders/:id   state, and the encrypted answer when it is done
//   DELETE /api/orders/:id   erase the order now instead of after 24 hours
//   POST   /api/demo-payment { id, memo } -> we pay for our own example contract
//
// The browser never sends the order key here. It sends the order id, which is
// derived from the key one way, and puts the key into the payment memo itself.
// The demo payment is the one exception, see demo-payer.js.

import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';

import { LANGUAGES, MAX_DOCUMENT_CHARS } from './analyze.js';
import { DemoPayError } from './demo-payer.js';
import { isOrderId } from './orders.js';

const MAX_BODY_BYTES = 400_000;
const MAX_SEALED_CHARS = 330_000;
const MAX_STORED_ORDERS = 2_000;
const ORDERS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// Nothing is loaded from or sent to other sites by our pages.
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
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

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

// Counts new orders per visitor in memory, only to stop floods.
function createLimiter(now) {
  let windowStart = now();
  let counts = new Map();
  return (visitor) => {
    if (now() - windowStart > HOUR_MS) {
      windowStart = now();
      counts = new Map();
    }
    const count = (counts.get(visitor) ?? 0) + 1;
    counts.set(visitor, count);
    return count <= ORDERS_PER_HOUR;
  };
}

// `trustProxy`: the site is behind a host's proxy that names the visitor.
// `temporary`: the host may wipe orders at any time, and the page says so.
// `version`: the commit that is running, where the host tells it.
export function createApp({
  store,
  wallet,
  price,
  network,
  folders,
  treasury,
  trustProxy = false,
  temporary = false,
  version = null,
  demoPayer = null,
  now = Date.now,
}) {
  const files = loadFiles(folders);
  const allowOrder = createLimiter(now);

  async function info() {
    const { tenge, zatoshis, usdPerZec } = await price.quote();
    const { completed, earnedZatoshis, spentCents } = store.stats;
    const earnedCents = (Number(earnedZatoshis) / 1e8) * usdPerZec * 100;
    return {
      network,
      temporary,
      version,
      demoPayment: demoPayer?.available ?? false,
      tenge,
      zatoshis: String(zatoshis),
      maxDocumentChars: MAX_DOCUMENT_CHARS,
      stats: { completed, earnedCents, spentCents },
      funding: treasury?.summary ?? null,
    };
  }

  function visitor(request) {
    const forwarded = trustProxy && request.headers['x-forwarded-for'];
    return forwarded ? forwarded.split(',')[0].trim() : request.socket.remoteAddress;
  }

  async function createOrder(request) {
    if (!allowOrder(visitor(request))) throw new HttpError(429, 'too_many_orders');
    const body = await readJson(request);
    const { id, document, language } = body ?? {};
    if (
      !isOrderId(id) ||
      typeof document !== 'string' ||
      document.length > MAX_SEALED_CHARS ||
      !/^[A-Za-z0-9_-]+$/.test(document) ||
      typeof language !== 'string' ||
      !Object.hasOwn(LANGUAGES, language)
    ) {
      throw new HttpError(422, 'bad_order');
    }
    if (store.get(id)) throw new HttpError(409, 'order_exists');
    if (store.size >= MAX_STORED_ORDERS) throw new HttpError(503, 'busy');

    const { zatoshis } = await price.quote();
    const order = store.save({
      id,
      createdAt: now(),
      language,
      document,
      address: await wallet.newAddress(),
      zatoshis: String(zatoshis),
      state: 'waiting',
    });
    return { address: order.address, zatoshis: order.zatoshis, network };
  }

  function readOrder(id) {
    const order = store.get(id);
    if (!order) throw new HttpError(404, 'not_found');
    const { state, answer = null, reason = null } = order;
    return { state, answer, reason, demo: demoPayer?.progress(id) ?? null };
  }

  async function payDemo(request) {
    if (!demoPayer) throw new HttpError(404, 'not_found');
    const { id, memo } = (await readJson(request)) ?? {};
    const order = isOrderId(id) && store.get(id);
    if (!order) throw new HttpError(404, 'not_found');
    try {
      await demoPayer.start(order, memo);
    } catch (error) {
      throw error instanceof DemoPayError ? new HttpError(422, error.code) : error;
    }
    return { demo: 'sending' };
  }

  async function route(request, path) {
    if (path === '/api/info' && request.method === 'GET') return [200, await info()];
    if (path === '/api/orders' && request.method === 'POST') return [201, await createOrder(request)];
    if (path === '/api/demo-payment' && request.method === 'POST') return [202, await payDemo(request)];
    const id = /^\/api\/orders\/([^/]+)$/.exec(path)?.[1];
    if (id && request.method === 'GET') return [200, readOrder(id)];
    if (id && request.method === 'DELETE') {
      store.remove(id);
      return [200, { state: 'deleted' }];
    }
    throw new HttpError(404, 'not_found');
  }

  return createServer(async (request, response) => {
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
}
