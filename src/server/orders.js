// Orders on disk, one JSON file each, so a restart loses nothing.
// What is stored can never be read on its own: the document and the answer are
// encrypted, and the key is not here. It exists only in the customer's browser,
// in the payment memo, and in memory while an order is being worked on.

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ORDER_ID = /^[A-Za-z0-9_-]{22}$/;
export const KEEP_MS = 24 * 60 * 60 * 1000;
// Someone paid and has no answer yet, so the order must outlive an outage.
export const KEEP_PAID_MS = 7 * KEEP_MS;

export const isOrderId = (value) => typeof value === 'string' && ORDER_ID.test(value);

export class OrderStore {
  #directory;
  #statsFile;
  #orders = new Map();
  #stats = { completed: 0, earnedZatoshis: '0', spentCents: 0 };

  constructor(directory) {
    this.#directory = join(directory, 'orders');
    this.#statsFile = join(directory, 'stats.json');
    mkdirSync(this.#directory, { recursive: true });
    for (const name of readdirSync(this.#directory)) {
      if (!name.endsWith('.json')) continue;
      const order = JSON.parse(readFileSync(join(this.#directory, name), 'utf8'));
      this.#orders.set(order.id, order);
    }
    try {
      this.#stats = JSON.parse(readFileSync(this.#statsFile, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  // Written to a temporary file first: a crash never leaves half an order.
  #write(file, value) {
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  #file(id) {
    if (!isOrderId(id)) throw new TypeError('Not an order id');
    return join(this.#directory, `${id}.json`);
  }

  get size() {
    return this.#orders.size;
  }

  get(id) {
    return this.#orders.get(id) ?? null;
  }

  findByAddress(address) {
    for (const order of this.#orders.values()) if (order.address === address) return order;
    return null;
  }

  save(order) {
    this.#write(this.#file(order.id), order);
    this.#orders.set(order.id, order);
    return order;
  }

  update(id, changes) {
    const order = this.get(id);
    return order && this.save({ ...order, ...changes });
  }

  remove(id) {
    if (!this.#orders.has(id)) return false;
    rmSync(this.#file(id), { force: true });
    return this.#orders.delete(id);
  }

  // An unpaid order is kept for a day, an answer for a day after it was ready.
  removeExpired(now = Date.now()) {
    for (const order of [...this.#orders.values()]) {
      const unanswered = ['paid', 'delayed'].includes(order.state);
      const age = now - (order.answeredAt ?? order.createdAt);
      if (age > (unanswered ? KEEP_PAID_MS : KEEP_MS)) this.remove(order.id);
    }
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
    this.#write(this.#statsFile, this.#stats);
  }
}
