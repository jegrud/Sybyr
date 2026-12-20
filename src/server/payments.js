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
// A payment that never gets into a block expires after about 17 minutes.
const FORGET_MS = 20 * 60 * 1000;
// The wallet lists a payment before it has read the memo. Saying "no memo" too
// early would make somebody pay twice.
const MEMO_MS = 60 * 1000;
const CATCH_UP_MS = 3 * 60 * 1000;
// How the memo of a refund begins, see refunds.js.
export const REFUND_MEMO = 'Sybyr: refund ';

const sum = (outputs) => outputs.reduce((total, { zatoshis }) => total + zatoshis, 0n);

export class PaymentWatcher {
  #wallet;
  #findOrder;
  #onUpdate;
  #minConfirmations;
  #cursor = null;
  #rescans = 0;
  #now;
  #orders = new Map(); // order id -> { outputs, orderKey, reported, order }, until it is paid
  #owners = new Map(); // output id -> order id
  #counted = new Set(); // outputs that a refund of their order would return
  #refunded = new Map(); // order id -> { txid, reported }
  #readRefund;
  #isClosed;
  #behindSince = null;
  #onChain = new Map(); // order id -> confirmed outputs with its key, for the public count

  // findOrder(address, paidId) -> { id, zatoshis } | null, where paidId is the
  // order the memo belongs to, or null.
  // onUpdate({ order, state, received, arrived, orderKey, txids, block }) runs once per change.
  // `block` is the height at which the last part of the price was confirmed.
  // `received` counts towards the price, `arrived` is all confirmed money on the
  // address, also with a wrong memo: what could be given back.
  // readRefund(memo) -> the id of an order whose refund this memo proves, or null.
  // isClosed(id): the order is being refunded, so its money counts no more.
  constructor({
    wallet,
    findOrder,
    onUpdate,
    minConfirmations = 1,
    now = Date.now,
    readRefund = () => null,
    isClosed = () => false,
  }) {
    this.#wallet = wallet;
    this.#findOrder = findOrder;
    this.#onUpdate = onUpdate;
    this.#minConfirmations = minConfirmations;
    this.#now = now;
    this.#readRefund = readRefund;
    this.#isClosed = isClosed;
  }

  // Orders paid over the whole life of the wallet. It is read from the chain,
  // so it survives a host that wipes its disk. The price of old orders is not
  // known any more, so money below `minimum` is not called a paid order.
  countOrders(minimum) {
    return [...this.#onChain.values()].filter((outputs) => sum([...outputs.values()]) >= minimum).length;
  }

  // For an order that came back after its payment may have been passed over.
  rescan(orderId) {
    this.#orders.delete(orderId);
    const refund = this.#refunded.get(orderId);
    if (refund) refund.reported = false;
    this.#cursor = null;
    this.#rescans += 1;
  }

  // One pass over the wallet. The cursor moves only after every payment was
  // handled, so a crash or a failing handler means a repeat, never a loss.
  // After a restart the wallet reports everything again, so the parts of an
  // order are never stored by us and never counted twice.
  // Resolves to true when the wallet has read everything there is.
  async poll() {
    const rescans = this.#rescans;
    const { payments, cursor, caughtUp = true } = await this.#wallet.receivedSince(this.#cursor, CURSOR_DEPTH);
    // A wallet that is still reading old blocks may show a payment and not yet
    // that it was refunded. Wait, but not for ever.
    if (caughtUp) this.#behindSince = null;
    else this.#behindSince ??= this.#now();
    if (!caughtUp && this.#now() - this.#behindSince < CATCH_UP_MS) return false;

    // Refunds first: an order with one never gets a review or a second refund.
    for (const { memo, txid, confirmations } of payments) {
      const refundedId = this.#readRefund(memo);
      if (!refundedId) continue;
      if (confirmations < 0) this.#refunded.delete(refundedId);
      else if (!this.#refunded.has(refundedId)) this.#refunded.set(refundedId, { txid, reported: false });
    }

    const touched = new Map();
    for (const payment of payments) {
      const orderKey = parseMemo(payment.memo);
      const paidId = orderKey && (await deriveOrderId(orderKey));
      if (paidId && payment.confirmations > 0) {
        if (!this.#onChain.has(paidId)) this.#onChain.set(paidId, new Map());
        this.#onChain.get(paidId).set(payment.id, { zatoshis: payment.zatoshis });
      }
      // Our own refund, sent to an address of ours: no payment for anything.
      if (payment.memo?.startsWith(REFUND_MEMO) || this.#readRefund(payment.memo)) continue;

      const order = await this.#findOrder(payment.address, paidId);
      if (!order || this.#refunded.has(order.id)) continue;
      // With its memo read, a payment may turn out to belong to another order on
      // the same address. Only money that went back already stays where it was.
      const owner = this.#owners.get(payment.id);
      const returned = Boolean(owner) && this.#isClosed(owner) && this.#counted.has(payment.id);
      if (this.#isClosed(order.id) || returned) continue;
      if (!this.#orders.has(order.id)) this.#orders.set(order.id, { outputs: new Map(), reported: null });
      const entry = this.#orders.get(order.id);
      if (owner && owner !== order.id) {
        const wrong = this.#orders.get(owner);
        if (wrong?.outputs.delete(payment.id)) touched.set(owner, wrong.order);
        this.#counted.delete(payment.id);
      }
      this.#owners.set(payment.id, order.id);
      if (entry.reported === 'paid') continue;
      const problem = payment.memo === null ? 'no_memo' : paidId === order.id ? null : 'wrong_memo';
      const firstAt = entry.outputs.get(payment.id)?.firstAt ?? this.#now();
      const { zatoshis, confirmations } = payment;
      // With the key of another order in its memo, the money is that customer's.
      const foreign = Boolean(paidId) && paidId !== order.id;
      // Below zero: another transaction spent the same coins, it will never count.
      if (confirmations < 0) entry.outputs.delete(payment.id);
      else entry.outputs.set(payment.id, {
        problem, foreign, zatoshis, confirmations, firstAt, seenAt: this.#now(), txid: payment.txid, block: payment.block ?? null,
      });
      if (!problem) entry.orderKey = orderKey;
      touched.set(order.id, order);
      entry.order = order;
    }
    this.#lookAgain(touched, caughtUp);

    for (const order of touched.values()) {
      const entry = this.#orders.get(order.id);
      if (!entry || this.#isClosed(order.id)) continue;
      const { state, received } = this.#summarise(entry, order);
      // A wallet that is still behind may not have shown the mark of a refund yet.
      const returnable = caughtUp ? [...entry.outputs].filter(([, output]) => this.#isReturnable(output)) : [];
      for (const [id] of returnable) this.#counted.add(id);
      const arrived = sum(returnable.map(([, output]) => output));
      const report = `${state}:${received}:${arrived}:${caughtUp}`;
      if (entry.reported === report) continue;
      const orderKey = state === 'paid' ? entry.orderKey : undefined;
      const paying = [...entry.outputs.values()].filter(({ problem }) => !problem);
      const txids = [...new Set(paying.map(({ txid }) => txid))];
      const block = Math.max(...paying.map((output) => output.block ?? 0)) || null;
      await this.#onUpdate({ order, state, received, arrived, orderKey, txids, block, caughtUp });
      // The key and the rest are not needed any more once caught up, so they do not stay here.
      if (state === 'paid' && caughtUp) this.#orders.set(order.id, { outputs: new Map(), reported: 'paid' });
      else {
        if (state === 'paid') entry.orderKey = undefined;
        entry.behind = !caughtUp;
        entry.reported = report;
      }
    }

    for (const [id, refund] of this.#refunded) {
      if (refund.reported) continue;
      await this.#onUpdate({ order: { id }, state: 'refunded', received: 0n, arrived: 0n, txid: refund.txid });
      refund.reported = true;
      this.#orders.delete(id);
    }
    if (rescans === this.#rescans) this.#cursor = cursor;
    return caughtUp;
  }

  // What changes with time alone. The wallet repeats an unconfirmed payment every
  // time: one that has been gone for long expired, and its customer must be able
  // to pay again.
  #lookAgain(touched, caughtUp) {
    for (const entry of this.#orders.values()) {
      const { outputs, order } = entry;
      if (caughtUp && entry.behind && order) touched.set(order.id, order);
      for (const [id, { problem, confirmations, seenAt }] of outputs) {
        const expired = confirmations === 0 && this.#now() - seenAt >= FORGET_MS;
        if (expired) outputs.delete(id);
        if (expired) this.#owners.delete(id);
        if (expired || problem === 'no_memo') touched.set(order.id, order);
      }
    }
  }

  #isConfirmed({ confirmations }) {
    return confirmations >= this.#minConfirmations;
  }

  // Until its memo is read, a payment may turn out to be somebody else's.
  #isReturnable(output) {
    const unread = output.problem === 'no_memo' && this.#now() - output.firstAt < MEMO_MS;
    return this.#isConfirmed(output) && !output.foreign && !unread;
  }

  #summarise({ outputs }, order) {
    const all = [...outputs.values()];
    const ours = all.filter(({ problem }) => !problem);
    const confirmed = ours.filter((output) => this.#isConfirmed(output));
    const received = sum(ours);
    if (all.length === 0) return { state: 'waiting', received };
    if (ours.length === 0) {
      const { problem, firstAt } = all.at(-1);
      const unread = problem === 'no_memo' && this.#now() - firstAt < MEMO_MS;
      return { state: unread ? 'seen' : problem, received };
    }
    if (sum(confirmed) >= order.zatoshis) return { state: 'paid', received };
    return { state: received >= order.zatoshis ? 'seen' : 'underpaid', received };
  }
}
