// Money back for an order that did not work out: too little arrived, the memo
// was missing or wrong, or the AI could not review the contract.
//
// The server does not know who paid, so the customer names an address and shows
// with the order's password that the order is theirs. Sending is never repeated
// on its own: if we cannot tell whether the money left, a person has to look.

import { isShieldedAddress } from '../shared/zip321.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const REFUNDABLE = new Set(['underpaid', 'no_memo', 'wrong_memo', 'failed']);
// What the network takes for an ordinary shielded payment. The customer bears
// it, or somebody could empty our wallet with refunds of next to nothing.
export const REFUND_FEE = 10_000n;

export class RefundError extends Error {
  constructor(code) {
    super(code);
    this.name = 'RefundError';
    this.code = code;
  }
}

export class Refunder {
  #store;
  #pay;
  #network;
  #perDay;
  #now;
  #log;
  #times = [];
  #working = new Set();

  // pay({ address, zatoshis, memo }) resolves to a transaction id. An error with
  // `notSent: true` means that nothing has left the wallet for certain.
  constructor({ store, pay, network, perDay, now = Date.now, log = console.error }) {
    this.#store = store;
    this.#pay = pay;
    this.#network = network;
    this.#perDay = perDay;
    this.#now = now;
    this.#log = log;
    // The process died while sending. The wallet may have finished on its own.
    for (const { id, refund } of store.orders()) {
      if (refund?.status === 'sending') store.update(id, { refund: { ...refund, status: 'unknown' } });
    }
  }

  get available() {
    this.#times = this.#times.filter((time) => this.#now() - time < DAY_MS);
    return this.#times.length < this.#perDay;
  }

  // What would be sent back for this order now, 0 if nothing.
  quote({ state, demo, arrivedZatoshis = '0' }) {
    // We paid for this one ourselves.
    if (demo || !REFUNDABLE.has(state)) return 0n;
    const rest = BigInt(arrivedZatoshis) - REFUND_FEE;
    return rest > 0n ? rest : 0n;
  }

  // Nothing waits between the checks and the mark, so a double click sends once.
  start(id, address) {
    const order = this.#store.get(id);
    const zatoshis = this.quote(order);
    if (zatoshis === 0n) throw new RefundError('nothing_to_refund');
    if (!isShieldedAddress(address, this.#network) || address === order.address) throw new RefundError('bad_address');
    if (!this.available) throw new RefundError('limit_reached');
    this.#times.push(this.#now());
    const refund = { zatoshis: String(zatoshis), status: 'sending' };
    this.#store.update(id, { state: 'refund', refund });
    const work = this.#send(order, refund, { address, zatoshis }).finally(() => this.#working.delete(work));
    this.#working.add(work);
  }

  async #send({ id, state }, refund, { address, zatoshis }) {
    try {
      const txid = await this.#pay({ address, zatoshis, memo: `Sybyr: refund for order ${id}` });
      // Nobody will review this contract any more.
      this.#store.update(id, { refund: { ...refund, status: 'sent', txid }, document: null });
    } catch (error) {
      this.#log(`Refund failed: ${error.code ?? error.name}`);
      if (error.notSent) this.#store.update(id, { state, refund: { ...refund, status: 'failed' } });
      else this.#store.update(id, { refund: { ...refund, status: 'unknown' } });
    }
  }

  // Resolves when nothing is being sent. For tests.
  async idle() {
    await Promise.all(this.#working);
  }
}
