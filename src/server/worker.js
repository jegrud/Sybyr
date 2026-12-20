// Takes an order from payment to answer, and survives crashes on the way.
//
// Order states:
//   waiting -> seen -> paid -> done
//   waiting -> no_memo | wrong_memo | underpaid   (another payment can fix it)
//   paid -> delayed -> paid ...                   (the AI failed, we retry)
//   paid -> failed                                (retrying cannot help)
//   underpaid | no_memo | wrong_memo | failed -> refund   (see refunds.js)
//
// While the AI service is down, a paid order is retried for as long as the
// order is kept. Only answers we had to pay for and could not use are limited.
// A call that did not finish in time is asked for again, not bought again.
//
// The order key is kept in memory only. After a restart the watcher reads the
// payment from the wallet again and hands the key back. The document's own memory
// key does not come back (see memory-keys.js): such an order waits for the page.

import { seal, unseal, fromBase64Url, toBase64Url } from '../shared/envelope.js';
import { analyzeContract, analyzeWithBackup, findAiProblem } from './analyze.js';
import { PaymentWatcher } from './payments.js';

const MAX_UNUSABLE_ANSWERS = 3;
// The service worked, and still there was nothing for the customer.
const UNUSABLE = new Set(['bad_answer', 'empty_answer', 'rejected', 'cancelled']);
// The AI itself is there, only its answer is of no use.
const ANSWERED = new Set(['bad_answer', 'empty_answer']);
// How often we ask for one unfinished call, and how many of them we give up on.
const MAX_WAITS = 6;
const MAX_ABANDONED = 10;
// Trouble that passes, so the customer's order waits for as long as it is kept.
const OUTAGES = new Set([
  'upstream_unavailable', 'timeout', 'no_connection', 'download_failed', 'unreadable_answer', 'unknown',
  'insufficient_credits', 'spend_limit_reached', 'rate_limited',
]);
// Any other refusal is tried again for a few hours and then given up.
const MAX_REFUSALS = 20;
const MAX_PAUSE_MS = 10 * 60 * 1000;
// A refused call is free, and the customer has paid and is looking at the page.
const MAX_OUTAGE_PAUSE_MS = 2 * 60 * 1000;
const FINAL = new Set(['done', 'failed', 'refund']);
const PAID = new Set(['paid', 'delayed', ...FINAL]);
// Trying again with the same document would fail the same way.
const PERMANENT = new Set(['bad_language', 'empty_document', 'document_too_long', 'unreadable']);

// Overpay learns the name of a call. It must not be the order id, because that
// id is enough to delete the order.
export async function callName(orderId, run) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`sybyr-call:${orderId}`));
  return `${toBase64Url(new Uint8Array(digest)).slice(0, 22)}:${run}`;
}

export class Worker {
  #store;
  #client;
  #watcher;
  #retryMs;
  #log;
  #now;
  #recorded;
  #backup;
  #active = new Map();
  // The code of the last outage, such as 'upstream_unavailable', null when the AI answered,
  // and undefined until we have heard anything: a fresh start must not claim that all is well.
  #aiProblem;
  #aiCheckedAt = null;
  #heard = 0; // How often an order has told us something about the AI.

  constructor({
    store,
    wallet,
    client,
    backup = null,
    minConfirmations,
    retryMs = 5_000,
    log = console.log,
    now = Date.now,
    readRefund,
    recorded = () => null,
  }) {
    this.#store = store;
    this.#recorded = recorded;
    this.#client = client;
    this.#backup = backup;
    this.#retryMs = retryMs;
    this.#log = log;
    this.#now = now;
    this.#watcher = new PaymentWatcher({
      wallet,
      minConfirmations,
      now,
      readRefund,
      isClosed: (id) => store.get(id)?.state === 'refund',
      findOrder: (address, paidId) => {
        // The memo names the order. The address alone is only a hint, for
        // payments whose memo is missing or wrong.
        const named = paidId && store.get(paidId);
        const order = named?.address === address ? named : store.findByAddress(address);
        return order && { id: order.id, zatoshis: BigInt(order.zatoshis) };
      },
      onUpdate: (update) => this.#onPayment(update),
    });
  }

  poll() {
    return this.#watcher.poll();
  }

  // Whether the last thing we heard from the AI was that it cannot be reached.
  get aiDown() {
    return Boolean(this.#aiProblem);
  }

  get aiProblem() {
    return this.#aiProblem;
  }

  get aiCheckedAt() {
    return this.#aiCheckedAt;
  }

  #hearAi(problem) {
    this.#aiProblem = problem;
    this.#aiCheckedAt = new Date(this.#now()).toISOString();
    this.#heard += 1;
  }

  async checkAi() {
    const heard = this.#heard;
    const problem = await findAiProblem(this.#client);
    this.#aiCheckedAt = new Date(this.#now()).toISOString();
    // An order that ended meanwhile knows better than a check begun before it.
    if (heard === this.#heard) this.#hearAi(problem);
  }

  rescan(orderId) {
    this.#watcher.rescan(orderId);
  }

  countOrders(minimum) {
    return this.#watcher.countOrders(minimum);
  }

  // Resolves when no order is being worked on. Used by tests and on shutdown.
  async idle() {
    while (this.#active.size > 0) await Promise.all(this.#active.values());
  }

  #onPayment({ order: { id }, state, received, arrived, orderKey, txid, txids, block = null, caughtUp = true }) {
    const order = this.#store.get(id);
    if (order && state === 'refunded') {
      const refund = { zatoshis: order.refund?.zatoshis ?? null, status: 'sent', txid };
      this.#store.update(id, { state: 'refund', refund, document: null });
      return;
    }
    if (!order) return;
    const prevArrived = BigInt(order.arrivedZatoshis ?? '0');
    // A wallet that has not caught up reports arrived as 0; never erase what was already recorded.
    const nextArrived = caughtUp ? arrived : arrived > prevArrived ? arrived : prevArrived;
    if (FINAL.has(order.state)) {
      // An order that failed while the wallet was still behind learns its refundable sum once caught up.
      if (order.state === 'failed' && caughtUp && nextArrived > prevArrived) {
        this.#store.update(id, { arrivedZatoshis: String(nextArrived) });
      }
      return;
    }
    const money = { receivedZatoshis: String(received), arrivedZatoshis: String(nextArrived) };
    if (state !== 'paid') {
      // A stray second payment must not push a paid order back.
      const seenAt = order.seenAt ?? (state === 'waiting' ? undefined : this.#now());
      if (!PAID.has(order.state)) this.#store.update(id, { state, ...money, seenAt });
      return;
    }
    if (this.#active.has(id) || !orderKey) {
      if (nextArrived !== prevArrived) this.#store.update(id, { arrivedZatoshis: String(nextArrived) });
      return;
    }
    // Kept from the first time: a server that starts again reads the payment anew.
    const { seenAt = this.#now(), paidAt = this.#now() } = order;
    this.#store.update(id, { state: 'paid', ...money, txids, seenAt, paidAt, block });
    const work = this.#work(id, orderKey).finally(() => this.#active.delete(id));
    this.#active.set(id, work);
  }

  async #work(id, orderKey) {
    for (;;) {
      const order = this.#store.get(id);
      if (!order || FINAL.has(order.state)) return; // Deleted or settled (such as refunded) meanwhile.
      // Its memory key died with a restart. The order stays paid and waits until the
      // customer's page sends the document again; then the payment is read anew (see
      // app.js), and the key is not kept here meanwhile.
      if (!this.#store.hasDocument(id)) {
        this.#log('A paid order waits for its document');
        // Delayed, not paid: if no page ever sends it, the money can go back under the
        // usual rule for a delayed order (see refunds.js).
        if (order.state === 'paid') this.#store.update(id, { state: 'delayed' });
        return;
      }
      const run = order.run ?? 1;
      try {
        this.#hearAi(await this.#answer(order, orderKey, run));
        return;
      } catch (error) {
        // Only the error code is logged: messages could quote the document.
        const code = error.code ?? error.name;
        this.#log(`Order run ${run} failed: ${code}`);
        if (OUTAGES.has(code)) this.#hearAi(code);
        else if (ANSWERED.has(code)) this.#hearAi(null);
        const latest = this.#store.get(id);
        if (!latest || FINAL.has(latest.state)) return;
        const waits = error.unfinished ? (order.waits ?? 0) + 1 : 0;
        const giveUp = waits > MAX_WAITS;
        const askAgain = waits > 0 && !giveUp;
        // A run that is asked for again reports its cost and its answers once it ends.
        const spentCents = (order.spentCents ?? 0) + (askAgain ? 0 : (error.costCents ?? 0));
        const wasted = UNUSABLE.has(code) || error.unusable;
        const unusable = (order.unusable ?? 0) + (wasted && !askAgain ? 1 : 0);
        const abandoned = (order.abandoned ?? 0) + (giveUp ? 1 : 0);
        const refusals = (order.refusals ?? 0) + (OUTAGES.has(code) ? 0 : 1);
        const hopeless = unusable >= MAX_UNUSABLE_ANSWERS || abandoned >= MAX_ABANDONED || refusals >= MAX_REFUSALS;
        if (PERMANENT.has(code) || hopeless) {
          // Nobody will review this document any more: it goes now, with its memory key.
          // Money back needs only the record (see refunds.js).
          this.#store.update(id, { state: 'failed', reason: code, spentCents, document: null });
          return;
        }
        this.#store.update(id, {
          state: 'delayed',
          run: askAgain ? run : run + 1,
          waits: askAgain ? waits : 0,
          taken: askAgain ? error.taken : undefined,
          spentCents,
          unusable,
          abandoned,
          refusals,
        });
        const longest = OUTAGES.has(code) ? MAX_OUTAGE_PAUSE_MS : MAX_PAUSE_MS;
        const pause = Math.min(this.#retryMs * 2 ** (run + waits - 1), longest);
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  }

  // Returns the outage it had to work around, or null when the AI really answered.
  async #answer(order, orderKey, run) {
    let document;
    try {
      document = await unseal(orderKey, 'document', fromBase64Url(this.#store.document(order.id) ?? ''));
    } catch {
      throw Object.assign(new Error('The document cannot be opened'), { code: 'unreadable' });
    }
    // The run number is part of the payment key at Overpay: repeating a run
    // after a crash returns the same paid call, a new run buys a new one.
    let outage = null;
    let usedBackup = false;
    let costCents = 0;
    let review;
    try {
      ({ costCents, ...review } = await analyzeContract({
        client: this.#client,
        document,
        language: order.language,
        orderId: await callName(order.id, run),
        taken: order.taken,
      }));
    } catch (error) {
      // Backup runs only after every Overpay model refused an outage without charging.
      // It is a company the customer did not choose, so a contract goes there only with their
      // permission. Our own example, known to the last character, needs none.
      const permitted = order.backup === true || Boolean(this.#recorded(document));
      const canUseBackup = Boolean(this.#backup) && permitted && error.allRefused === true && !error.unfinished && !(error.costCents > 0);
      let fallback = null;
      if (canUseBackup) {
        try {
          fallback = await analyzeWithBackup({ client: this.#backup, document, language: order.language });
          usedBackup = true;
        } catch (backupError) {
          // Only the error code is logged: never messages, documents, or API keys.
          this.#log(`Backup AI failed: ${backupError.code ?? backupError.name}`);
        }
      }
      if (!fallback && OUTAGES.has(error.code) && !error.unfinished) {
        // For our own example: Overpay, then backup, then the review recorded on December 19.
        const earlier = this.#recorded(document);
        if (earlier) fallback = { ...earlier, costCents: error.costCents ?? 0 };
      }
      if (!fallback) throw error;
      outage = error.code;
      ({ costCents, ...review } = fallback);
    }
    const spentCents = usedBackup ? (order.spentCents ?? 0) : (order.spentCents ?? 0) + (costCents ?? 0);
    // The customer sees what the review cost at Overpay; backup reviews were not bought there.
    const sealed = { ...review, costCents: usedBackup ? null : spentCents };
    const answer = toBase64Url(await seal(orderKey, 'answer', JSON.stringify(sealed)));
    // The document is no longer needed, so it goes away right now.
    const done = { state: 'done', answer, document: null, spentCents, answeredAt: this.#now() };
    const latest = this.#store.get(order.id);
    if (latest && !FINAL.has(latest.state) && this.#store.update(order.id, done)) {
      const zatoshis = order.receivedZatoshis ?? order.zatoshis;
      // The totals on the page speak of reviews bought from Overpay, not recorded or backup ones.
      if (!outage) this.#store.recordCompleted({ zatoshis, costCents: spentCents });
    }
    return outage;
  }
}
