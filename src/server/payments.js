// Turns wallet activity into paid orders.
//
// An output counts towards an order when it
//   1. lands on the address made for that order, and
//   2. carries a memo whose order key derives to that same order id.
// The order is paid when such outputs, each with enough confirmations, reach
// the quoted price together. A memo key for a different order, or money on the
// wrong address, never unlocks anything.

import { deriveOrderId, parseMemo } from '../shared/envelope.js';

// Depth at which zecd stops repeating an entry. Deeper than we require, so a
// payment moved by a small reorg is reported again.
const CURSOR_DEPTH = 10;

const sum = (outputs) => outputs.reduce((total, { zatoshis }) => total + zatoshis, 0n);

export class PaymentWatcher {
  #wallet;
  #findOrderByAddress;
  #onUpdate;
  #minConfirmations;
  #cursor = null;
  #rescans = 0;
  #orders = new Map(); // order id -> { outputs, reported }
  #keysSeen = new Set(); // ids of all orders whose key arrived in a block

  // findOrderByAddress(address) -> { id, zatoshis } | null
  // onUpdate({ order, state, received, orderKey }) runs once per change.
  constructor({ wallet, findOrderByAddress, onUpdate, minConfirmations = 1 }) {
    this.#wallet = wallet;
    this.#findOrderByAddress = findOrderByAddress;
    this.#onUpdate = onUpdate;
    this.#minConfirmations = minConfirmations;
  }

  // Orders paid over the whole life of the wallet. It is read from the chain,
  // so it survives a host that wipes its disk.
  get ordersOnChain() {
    return this.#keysSeen.size;
  }

  // For an order that came back after its payment may have been passed over.
  rescan(orderId) {
    this.#orders.delete(orderId);
    this.#cursor = null;
    this.#rescans += 1;
  }

  // One pass over the wallet. The cursor moves only after every payment was
  // handled, so a crash or a failing handler means a repeat, never a loss.
  // After a restart the wallet reports everything again, so the parts of an
  // order are never stored by us and never counted twice.
  async poll() {
    const rescans = this.#rescans;
    const { payments, cursor } = await this.#wallet.receivedSince(this.#cursor, CURSOR_DEPTH);
    const touched = new Map();
    for (const payment of payments) {
      const orderKey = parseMemo(payment.memo);
      const paidId = orderKey && (await deriveOrderId(orderKey));
      if (paidId && payment.confirmations > 0) this.#keysSeen.add(paidId);

      const order = await this.#findOrderByAddress(payment.address);
      if (!order) continue;
      if (!this.#orders.has(order.id)) this.#orders.set(order.id, { outputs: new Map(), reported: null });
      const entry = this.#orders.get(order.id);
      // A memo can arrive a moment after the output itself, so this may change.
      const problem = payment.memo === null ? 'no_memo' : paidId === order.id ? null : 'wrong_memo';
      entry.outputs.set(payment.id, { problem, zatoshis: payment.zatoshis, confirmations: payment.confirmations });
      if (!problem) entry.orderKey = orderKey;
      touched.set(order.id, order);
    }

    for (const order of touched.values()) {
      const entry = this.#orders.get(order.id);
      const { state, received } = this.#summarise(entry, order);
      const report = `${state}:${received}`;
      if (entry.reported === 'paid' || entry.reported === report) continue;
      const orderKey = state === 'paid' ? entry.orderKey : undefined;
      await this.#onUpdate({ order, state, received, orderKey });
      entry.reported = state === 'paid' ? 'paid' : report;
    }
    if (rescans === this.#rescans) this.#cursor = cursor;
  }

  #summarise({ outputs }, order) {
    const all = [...outputs.values()];
    const ours = all.filter(({ problem }) => !problem);
    const confirmed = ours.filter(({ confirmations }) => confirmations >= this.#minConfirmations);
    const received = sum(ours);
    if (ours.length === 0) return { state: all.at(-1).problem, received };
    if (sum(confirmed) >= order.zatoshis) return { state: 'paid', received };
    return { state: received >= order.zatoshis ? 'seen' : 'underpaid', received };
  }
}
