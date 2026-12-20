// Money back for an order that did not work out: too little arrived, the memo
// was missing or wrong, or the AI could not review the contract.
//
// The server does not know who paid, so the customer names an address and shows
// with the order's password that the order is theirs. Sending is never repeated
// on its own: if we cannot tell whether the money left, a person has to look.
//
// A host that wipes its disk forgets refunds, and the customer's page can bring
// the order back. So the transaction that returns the money also leaves a mark
// on the order's own address: our wallet reads it from the chain, also after it
// was rebuilt, and the order stays closed.

import { createHmac } from 'node:crypto';

import { REFUND_MEMO } from './payments.js';
import { isShieldedAddress } from '../shared/zip321.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const REFUNDABLE = new Set(['underpaid', 'no_memo', 'wrong_memo', 'failed']);
// What the network takes for a payment with three outputs: the refund, the mark
// and our change. The customer bears it, or somebody could empty our wallet
// with refunds of next to nothing.
export const REFUND_FEE = 15_000n;
const MARK = /^SYBYR-REFUNDED ([A-Za-z0-9_-]{22}) ([A-Za-z0-9_-]{22})(?![^\s\0])/;

// The mark is signed, so nobody can close somebody else's order with one.
export function createRefundMarks(secret) {
  const sign = (id) => createHmac('sha256', secret).update(`refunded:${id}`).digest('base64url').slice(0, 22);
  return {
    write: (id) => `SYBYR-REFUNDED ${id} ${sign(id)}`,
    read: (memo) => {
      const [, id, signature] = MARK.exec(memo ?? '') ?? [];
      return id && signature === sign(id) ? id : null;
    },
  };
}

// A paid order waits for the AI as long as it is kept. Who does not want to wait any
// longer than this gets the money back instead.
export const PATIENCE_MS = 10 * 60 * 1000;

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
  #largest;
  #marks;
  #onFailed;
  #isAddress;
  #now;
  #log;
  #times = [];
  #working = new Set();

  // pay(...payments) resolves to a transaction id. An error with `notSent: true`
  // means that nothing has left the wallet for certain. `largest` is for a small
  // wallet that does not hold what customers pay. `marks` are needed where an
  // order can come back after its record is gone. onFailed(id): nothing was sent,
  // so look again at what has arrived for this order.
  constructor({
    store,
    pay,
    network,
    perDay,
    largest = null,
    marks = null,
    onFailed = () => {},
    isAddress = isShieldedAddress,
    now = Date.now,
    log = console.error,
  }) {
    this.#store = store;
    this.#pay = pay;
    this.#network = network;
    this.#perDay = perDay;
    this.#largest = largest;
    this.#marks = marks;
    this.#onFailed = onFailed;
    this.#isAddress = isAddress;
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
  quote({ state, demo, arrivedZatoshis = '0', paidAt, createdAt }) {
    const tired = state === 'delayed' && this.#now() - (paidAt ?? createdAt) >= PATIENCE_MS;
    // We paid for this one ourselves.
    if (demo || !(REFUNDABLE.has(state) || tired)) return 0n;
    const rest = BigInt(arrivedZatoshis) - REFUND_FEE;
    return rest > 0n ? rest : 0n;
  }

  // Nothing waits between the checks and the mark, so a double click sends once.
  start(id, address) {
    const order = this.#store.get(id);
    const zatoshis = this.quote(order);
    if (zatoshis === 0n) throw new RefundError('nothing_to_refund');
    // Not to an address of ours either: the money would come round again.
    if (!this.#isAddress(address, this.#network) || this.#store.findByAddress(address)) {
      throw new RefundError('bad_address');
    }
    if (this.#largest !== null && zatoshis > this.#largest) throw new RefundError('too_large');
    if (!this.available) throw new RefundError('limit_reached');
    this.#times.push(this.#now());
    const refund = { zatoshis: String(zatoshis), status: 'sending' };
    // The contract stays while the money is on its way: if nothing could be sent, the
    // customer may pay the rest instead and still get the review.
    this.#store.update(id, { state: 'refund', refund });
    const work = this.#send(order, refund, { address, zatoshis }).finally(() => this.#working.delete(work));
    this.#working.add(work);
  }

  async #send({ id, state, address: mark }, refund, { address, zatoshis }) {
    try {
      const payments = [{ address, zatoshis, memo: `${REFUND_MEMO}for order ${id}` }];
      if (this.#marks) payments.push({ address: mark, zatoshis: 1n, memo: this.#marks.write(id) });
      const txid = await this.#pay(...payments);
      // Nobody will review this contract any more.
      this.#store.update(id, { refund: { ...refund, status: 'sent', txid }, document: null });
    } catch (error) {
      this.#log(`Refund failed: ${error.code ?? error.name}`);
      if (!error.notSent) {
        // Never sent again and never reviewed: the contract and its memory key go now.
        this.#store.update(id, { refund: { ...refund, status: 'unknown' }, document: null });
        return;
      }
      this.#store.update(id, { state, refund: { ...refund, status: 'failed' } });
      this.#onFailed(id);
    }
  }

  // Resolves when nothing is being sent. For tests.
  async idle() {
    await Promise.all(this.#working);
  }
}
