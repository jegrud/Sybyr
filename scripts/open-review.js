// Opens a finished review with nothing but the memo, without our page.
//
//   npm run open:review                                 asks for the memo, reads the public site
//   SITE=http://localhost:3000 npm run open:review      another server
//
// The memo or zcash: link is read from standard input, not from the command line,
// so the key stays out of the terminal's history. Only the order number, derived
// from the key one way, goes to the server. The answer is decrypted here.

import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

import { deriveOrderId, fromBase64Url, unseal } from '../src/shared/envelope.js';
import { extractAccessKey } from '../src/shared/evidence.js';
import { formatReport } from '../src/shared/report.js';
import { TEXTS } from '../public/i18n.js';

const DEFAULT_SITE = 'https://sybyr.onrender.com';
const t = (name, values = {}) =>
  (TEXTS.en[name] ?? name).replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole));

// Returns { ok, text }. Never puts the key into the text or into the request.
export async function openReview(input, { site = DEFAULT_SITE, fetch = globalThis.fetch } = {}) {
  const access = extractAccessKey(input);
  if (!access) {
    return { ok: false, text: 'This is not a Sybyr memo. Paste the line that starts with SYBYR1, or the whole zcash: link.' };
  }
  const id = await deriveOrderId(access.key);
  let reply;
  try {
    reply = await fetch(new URL(`/api/orders/${id}`, site), { headers: { accept: 'application/json' } });
  } catch (error) {
    return { ok: false, text: `Order ${id}: ${site} cannot be reached (${error.cause?.code ?? error.message}).` };
  }
  if (reply.status === 404) {
    return {
      ok: false,
      text: `Order ${id}: no such order on ${site}. It was erased, its day passed, or it was never placed there.`,
    };
  }
  if (!reply.ok) return { ok: false, text: `Order ${id}: the server answered HTTP ${reply.status}.` };
  const order = await reply.json().catch(() => null);
  if (!order || typeof order.state !== 'string') return { ok: false, text: `Order ${id}: the server's answer is not an order.` };
  if (order.state !== 'done' || typeof order.answer !== 'string') {
    return { ok: false, text: `Order ${id}: the review is not ready yet (state: ${order.state}). Try again later.` };
  }
  let review;
  try {
    review = JSON.parse(await unseal(access.key, 'answer', fromBase64Url(order.answer)));
  } catch {
    return { ok: false, text: `Order ${id}: this memo does not open the answer. The memo is wrong or the answer was changed.` };
  }
  const report = formatReport({ review, show: (text) => text, t });
  return { ok: true, text: `Order ${id}, decrypted on this computer.\n\n${report}` };
}

async function readInput() {
  const lines = createInterface({ input: process.stdin, terminal: false });
  if (process.stdin.isTTY) process.stderr.write('Memo or zcash: link, then Enter: ');
  for await (const line of lines) {
    if (line.trim()) {
      lines.close();
      return line;
    }
  }
  return '';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const input = await readInput();
  const { ok, text } = await openReview(input, { site: process.env.SITE || DEFAULT_SITE });
  (ok ? process.stdout : process.stderr).write(`${text}\n`);
  process.exitCode = ok ? 0 : 1;
}
