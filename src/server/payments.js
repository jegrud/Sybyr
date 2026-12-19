// Turns wallet activity into paid orders.
//
// An order is paid when one shielded output:
//   1. lands on the address made for that order,
//   2. carries a memo whose order key derives to that same order id,
//   3. is at least the quoted price, and
//   4. has enough confirmations.
// A memo key for a different order, or money on the wrong address, never
// unlocks anything.

import { deriveOrderId, parseMemo } from '../shared/envelope.js';

// Depth at which zecd stops repeating an entry. Deeper than we require, so a
// payment moved by a small reorg is reported again.
const CURSOR_DEPTH = 10;

async function examine(payment, order, minConfirmations) {
  if (payment.memo === null) {
    // A memo can arrive a moment after the output itself, so this may change.
    return { state: 'no_memo' };
  }
  const orderKey = parseMemo(payment.memo);
  if (!orderKey || (await deriveOrderId(orderKey)) !== order.id) return { state: 'wrong_memo' };
  if (payment.zatoshis < order.zatoshis) return { state: 'underpaid' };
  if (payment.confirmations < minConfirmations) return { state: 'seen' };
  return { state: 'paid', orderKey };
}

export class PaymentWatcher {
  #wallet;
  #findOrderByAddress;
  #onUpdate;
  #minConfirmations;
  #cursor = null;
  #reported = new Map();

  // findOrderByAddress(address) -> { id, zatoshis } | null
  // onUpdate({ order, payment, state, orderKey }) runs once per state change.
  constructor({ wallet, findOrderByAddress, onUpdate, minConfirmations = 1 }) {
    this.#wallet = wallet;
    this.#findOrderByAddress = findOrderByAddress;
    this.#onUpdate = onUpdate;
    this.#minConfirmations = minConfirmations;
  }

  // One pass over the wallet. The cursor moves only after every payment was
  // handled, so a crash or a failing handler means a repeat, never a loss.
  async poll() {
    const { payments, cursor } = await this.#wallet.receivedSince(this.#cursor, CURSOR_DEPTH);
    for (const payment of payments) {
      const order = await this.#findOrderByAddress(payment.address);
      if (!order) continue;

      const last = this.#reported.get(payment.id);
      if (last === 'paid') continue;
      const { state, orderKey } = await examine(payment, order, this.#minConfirmations);
      if (state === last) continue;

      await this.#onUpdate({ order, payment, state, orderKey });
      this.#reported.set(payment.id, state);
    }
    this.#cursor = cursor;
  }
}
