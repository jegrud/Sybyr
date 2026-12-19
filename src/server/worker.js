// Takes an order from payment to answer, and survives crashes on the way.
//
// Order states:
//   waiting -> seen -> paid -> done
//   waiting -> no_memo | wrong_memo | underpaid   (a later payment can fix it)
//   paid -> delayed -> paid ...                   (the AI failed, we retry)
//   paid -> failed                                (retrying cannot help)
//
// The order key is kept in memory only. After a restart the watcher reads the
// payment from the wallet again and hands the key back.

import { seal, unseal, fromBase64Url, toBase64Url } from '../shared/envelope.js';
import { analyzeContract } from './analyze.js';
import { PaymentWatcher } from './payments.js';

const MAX_RUNS = 5;
const FINAL = new Set(['done', 'failed']);
const PAID = new Set(['paid', 'delayed', ...FINAL]);
// Trying again with the same document would fail the same way.
const PERMANENT = new Set(['bad_language', 'empty_document', 'document_too_long', 'unreadable']);

export class Worker {
  #store;
  #client;
  #watcher;
  #retryMs;
  #log;
  #active = new Map();

  constructor({ store, wallet, client, minConfirmations, retryMs = 30_000, log = console.log }) {
    this.#store = store;
    this.#client = client;
    this.#retryMs = retryMs;
    this.#log = log;
    this.#watcher = new PaymentWatcher({
      wallet,
      minConfirmations,
      findOrderByAddress: (address) => {
        const order = store.findByAddress(address);
        return order && { id: order.id, zatoshis: BigInt(order.zatoshis) };
      },
      onUpdate: (update) => this.#onPayment(update),
    });
  }

  poll() {
    return this.#watcher.poll();
  }

  // Resolves when no order is being worked on. Used by tests and on shutdown.
  async idle() {
    while (this.#active.size > 0) await Promise.all(this.#active.values());
  }

  #onPayment({ order: { id }, state, orderKey }) {
    const order = this.#store.get(id);
    if (!order || FINAL.has(order.state)) return;
    if (state !== 'paid') {
      // A stray second payment must not push a paid order back.
      if (!PAID.has(order.state)) this.#store.update(id, { state });
      return;
    }
    if (this.#active.has(id)) return;
    this.#store.update(id, { state: 'paid' });
    const work = this.#work(id, orderKey).finally(() => this.#active.delete(id));
    this.#active.set(id, work);
  }

  async #work(id, orderKey) {
    for (;;) {
      const order = this.#store.get(id);
      if (!order) return; // The customer deleted it.
      const run = order.run ?? 1;
      try {
        await this.#answer(order, orderKey, run);
        return;
      } catch (error) {
        // Only the error code is logged: messages could quote the document.
        const code = error.code ?? error.name;
        this.#log(`Order run ${run} failed: ${code}`);
        const spentCents = (order.spentCents ?? 0) + (error.costCents ?? 0);
        if (PERMANENT.has(code) || run >= MAX_RUNS) {
          this.#store.update(id, { state: 'failed', reason: code, spentCents });
          return;
        }
        this.#store.update(id, { state: 'delayed', run: run + 1, spentCents });
        await new Promise((resolve) => setTimeout(resolve, this.#retryMs * run));
      }
    }
  }

  async #answer(order, orderKey, run) {
    let document;
    try {
      document = await unseal(orderKey, 'document', fromBase64Url(order.document));
    } catch {
      throw Object.assign(new Error('The document cannot be opened'), { code: 'unreadable' });
    }
    // The run number is part of the payment key at Overpay: repeating a run
    // after a crash returns the same paid call, a new run buys a new one.
    const { costCents, ...review } = await analyzeContract({
      client: this.#client,
      document,
      language: order.language,
      orderId: `${order.id}:${run}`,
    });
    const answer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify(review)));
    const spentCents = (order.spentCents ?? 0) + costCents;
    // The document is no longer needed, so it goes away right now.
    if (this.#store.update(order.id, { state: 'done', answer, document: null, spentCents })) {
      this.#store.recordCompleted({ zatoshis: order.zatoshis, costCents: spentCents });
    }
  }
}
