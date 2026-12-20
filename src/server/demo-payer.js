// Pays for the example contract from our own test wallet, so that a visitor
// without a testnet wallet can see the whole path. The payment is real testnet
// money in a real transaction, seen by the same code as any other payment.
//
// This is the one case in which the order key passes through our server before
// the payment. That is why it works only when the uploaded document is exactly
// one of our examples, with nothing in it that belongs to the visitor.

import { deriveOrderId, fromBase64Url, parseMemo, unseal } from '../shared/envelope.js';
import { redact } from '../shared/redact.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export class DemoPayError extends Error {
  constructor(code) {
    super(code);
    this.name = 'DemoPayError';
    this.code = code;
  }
}

export class DemoPayer {
  #pay;
  #examples;
  #perDay;
  #now;
  #log;
  #times = [];
  #queue = Promise.resolve();
  #progress = new Map();

  // pay({ address, zatoshis, memo }) sends the payment and resolves to its
  // transaction id. `examples` are the original texts of our sample contracts.
  constructor({ pay, examples, perDay, now = Date.now, log = console.error }) {
    this.#pay = pay;
    this.#examples = new Set(examples.map((text) => redact(text.trim()).text));
    this.#perDay = perDay;
    this.#now = now;
    this.#log = log;
  }

  get available() {
    this.#times = this.#times.filter((time) => this.#now() - time < DAY_MS);
    return this.#times.length < this.#perDay;
  }

  // null, 'sending', 'sent' or 'failed'.
  progress(orderId) {
    return this.#progress.get(orderId) ?? null;
  }

  // Checks the request and starts paying in the background: on a slow host the
  // proof alone can take longer than a browser waits for an answer.
  async start(order, memo) {
    const orderKey = parseMemo(memo);
    if (!orderKey || (await deriveOrderId(orderKey)) !== order.id) throw new DemoPayError('wrong_memo');
    const text = await this.#open(orderKey, order.document);
    if (text === null || !this.#examples.has(text)) throw new DemoPayError('not_the_example');
    // From here on nothing waits, so a double click cannot pay twice.
    // After a restart progress is gone, so order.demo guards against paying a waiting order again.
    if (
      order.state !== 'waiting' ||
      (order.demo && this.progress(order.id) !== 'failed') ||
      ['sending', 'sent'].includes(this.progress(order.id))
    ) {
      throw new DemoPayError('already_paid');
    }
    if (!this.available) throw new DemoPayError('limit_reached');
    // Counted before sending: a failed attempt may still have cost something.
    this.#times.push(this.#now());
    this.#progress.set(order.id, 'sending');
    const { id, address, zatoshis } = order;
    // One at a time, because they all spend from one small wallet.
    this.#queue = this.#queue
      .then(() => this.#pay({ address, zatoshis: BigInt(zatoshis), memo }))
      .then(
        () => this.#progress.set(id, 'sent'),
        (error) => {
          this.#log(`Demo payment failed: ${error.code ?? error.name}`);
          this.#progress.set(id, 'failed');
        },
      );
  }

  async #open(orderKey, document) {
    try {
      return await unseal(orderKey, 'document', fromBase64Url(document ?? ''));
    } catch {
      return null;
    }
  }

  // Resolves when nothing is being paid. For tests.
  async idle() {
    await this.#queue;
  }
}
