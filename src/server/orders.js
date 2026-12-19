// Orders on disk, so a restart loses nothing. Each order is one JSON file, and
// its encrypted document is a file of its own, read only when it is needed:
// kept in memory, many unpaid orders could bring a small server down.
//
// What is stored here cannot be read on its own: the document and the answer
// are encrypted, and the key is not in these files. It exists in the customer's
// browser, in the payment memo, which the shop's wallet can read, and in memory
// while an order is being worked on.

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ORDER_ID = /^[A-Za-z0-9_-]{22}$/;
const HOUR_MS = 60 * 60 * 1000;
export const KEEP_MS = 24 * HOUR_MS;
// Someone sent money and has no answer yet, so the order must outlive an outage
// and a payment that takes long to confirm.
export const KEEP_PAID_MS = 7 * KEEP_MS;
const WITH_MONEY = new Set(['seen', 'underpaid', 'no_memo', 'wrong_memo', 'paid', 'delayed', 'failed', 'refund']);

export const isOrderId = (value) => typeof value === 'string' && ORDER_ID.test(value);

export class OrderStore {
  #directory;
  #statsFile;
  #orders = new Map();
  #deletedFile;
  #deleted = {}; // id -> when its customer erased it
  #stats = { completed: 0, earnedZatoshis: '0', spentCents: 0 };

  constructor(directory) {
    this.#directory = join(directory, 'orders');
    this.#statsFile = join(directory, 'stats.json');
    this.#deletedFile = join(directory, 'deleted.json');
    mkdirSync(this.#directory, { recursive: true });
    const names = readdirSync(this.#directory);
    for (const name of names) {
      if (!name.endsWith('.json')) continue;
      const order = JSON.parse(readFileSync(join(this.#directory, name), 'utf8'));
      this.#orders.set(order.id, order);
    }
    // Documents whose order is gone: the process died between two steps.
    for (const name of names) {
      if (name.endsWith('.sealed') && !this.#orders.has(name.slice(0, -'.sealed'.length))) {
        rmSync(join(this.#directory, name), { force: true });
      }
    }
    this.#stats = this.#read(this.#statsFile) ?? this.#stats;
    this.#deleted = this.#read(this.#deletedFile) ?? {};
  }

  #read(file) {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  // Written to a temporary file first: a crash never leaves half an order.
  #write(file, text) {
    writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  #file(id, extension) {
    if (!isOrderId(id)) throw new TypeError('Not an order id');
    return join(this.#directory, `${id}.${extension}`);
  }

  get size() {
    return this.#orders.size;
  }

  orders() {
    return [...this.#orders.values()];
  }

  get(id) {
    return this.#orders.get(id) ?? null;
  }

  findByAddress(address) {
    for (const order of this.#orders.values()) if (order.address === address) return order;
    return null;
  }

  // The encrypted document, or null once it was erased.
  document(id) {
    try {
      return readFileSync(this.#file(id, 'sealed'), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  // `document` is stored next to the order: a string is written, null erases it.
  save({ document, ...order }) {
    if (document) this.#write(this.#file(order.id, 'sealed'), document);
    this.#write(this.#file(order.id, 'json'), JSON.stringify(order));
    if (document === null) rmSync(this.#file(order.id, 'sealed'), { force: true });
    this.#orders.set(order.id, order);
    return order;
  }

  update(id, changes) {
    const order = this.get(id);
    return order && this.save({ ...order, ...changes });
  }

  // `byCustomer`: remembered, so that the order does not come back with its
  // ticket. Otherwise one payment could be turned into many finished orders.
  remove(id, { byCustomer = false, now = Date.now() } = {}) {
    if (!this.#orders.has(id)) return false;
    if (byCustomer) {
      const recent = Object.entries(this.#deleted).filter(([, time]) => now - time < KEEP_PAID_MS);
      this.#deleted = { ...Object.fromEntries(recent), [id]: now };
      this.#write(this.#deletedFile, JSON.stringify(this.#deleted));
    }
    for (const extension of ['json', 'sealed']) rmSync(this.#file(id, extension), { force: true });
    return this.#orders.delete(id);
  }

  wasDeleted(id) {
    return Object.hasOwn(this.#deleted, id);
  }

  // An unpaid order is kept for a day, an answer for a day after it was ready.
  removeExpired(now = Date.now()) {
    for (const order of [...this.#orders.values()]) {
      // An order that came back needs time until its payment is found again.
      const age = now - (order.answeredAt ?? order.restoredAt ?? order.createdAt);
      if (age > (WITH_MONEY.has(order.state) ? KEEP_PAID_MS : KEEP_MS)) this.remove(order.id);
    }
  }

  // Makes place for one more order by dropping the oldest one nobody paid for
  // within an hour. Without this, unpaid orders could close the shop for a day.
  makeRoom(limit, now = Date.now()) {
    if (this.size < limit) return true;
    const idle = [...this.#orders.values()]
      .filter((order) => order.state === 'waiting' && now - order.createdAt > HOUR_MS)
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    return Boolean(idle) && this.remove(idle.id);
  }

  // Totals for the public "does it pay for itself" panel. No order details.
  get stats() {
    return { ...this.#stats };
  }

  recordCompleted({ zatoshis, costCents }) {
    this.#stats = {
      completed: this.#stats.completed + 1,
      earnedZatoshis: String(BigInt(this.#stats.earnedZatoshis) + BigInt(zatoshis)),
      spentCents: this.#stats.spentCents + costCents,
    };
    this.#write(this.#statsFile, JSON.stringify(this.#stats));
  }
}
