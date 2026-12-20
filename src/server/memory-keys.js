// Keys that exist only in this process's memory. A restart, a copy of the disk or a
// stolen viewing key of the wallet does not bring them back, and that is the point:
// see docs/memory-keys.md.
//
// TransitKeys: the server's ECDH pairs for the road from the browser (src/shared/transit.js).
// A new pair every hour; the one before it is still accepted for another hour, so an
// upload that began just before the change goes through, and then it is dropped.
//
// DocumentVault: every stored document is encrypted on disk with a random key of its
// own order. The key is forgotten together with the document: when the review is
// ready, or the order is erased, refunded or expires.

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { createTransitPair, TransitError, unwrapDocument } from '../shared/transit.js';

export const ROTATE_MS = 60 * 60 * 1000;
// Browser keys remembered per pair, so that a recorded upload cannot be played back.
// When a pair has seen this many, it takes no more and a new one is made: memory
// stays bounded even under a flood.
export const MAX_SEEN = 20_000;
// More pairs than this only come from such floods; the oldest goes first.
const MAX_PAIRS = 3;

export class TransitKeys {
  #now;
  #rotateMs;
  #pairs = []; // newest first: { id, publicKey, privateKey, bornAt, seen: Set of client keys }
  #making = null;

  #maxSeen;

  constructor({ now = Date.now, rotateMs = ROTATE_MS, maxSeen = MAX_SEEN } = {}) {
    this.#now = now;
    this.#rotateMs = rotateMs;
    this.#maxSeen = maxSeen;
  }

  // Drops pairs older than two periods. Also called on a timer, so that an old
  // private key does not wait in memory for the next visitor.
  prune() {
    const now = this.#now();
    this.#pairs = this.#pairs.filter(({ bornAt }) => now - bornAt < 2 * this.#rotateMs).slice(0, MAX_PAIRS);
  }

  // How many browser keys are remembered in all. For tests.
  get remembered() {
    return this.#pairs.reduce((total, { seen }) => total + seen.size, 0);
  }

  get size() {
    return this.#pairs.length;
  }

  // { id, publicKey } of the pair browsers should use now.
  async current() {
    this.prune();
    const newest = this.#pairs[0];
    const fresh = newest && this.#now() - newest.bornAt < this.#rotateMs && newest.seen.size < this.#maxSeen;
    if (fresh) return { id: newest.id, publicKey: newest.publicKey };
    // Two visitors at the same moment get one new pair, not two.
    this.#making ??= (async () => {
      const { privateKey, publicKey } = await createTransitPair();
      const pair = { id: randomBytes(9).toString('base64url'), publicKey, privateKey, bornAt: this.#now(), seen: new Set() };
      this.#pairs = [pair, ...this.#pairs].slice(0, MAX_PAIRS);
      return pair;
    })().finally(() => {
      this.#making = null;
    });
    const { id, publicKey } = await this.#making;
    return { id, publicKey };
  }

  // Throws TransitError: 'transit_key_expired' when the pair is gone or full (the page
  // then asks for the new one and sends again), 'replayed' for an upload this pair has
  // opened before, 'bad_transit' for anything else.
  async open(orderId, wrapped, { remember = true } = {}) {
    this.prune();
    const pair = this.#pairs.find(({ id }) => id === wrapped.keyId);
    if (!pair || pair.seen.size >= this.#maxSeen) throw new TransitError('transit_key_expired');
    const document = await unwrapDocument({ orderId, wrapped, privateKey: pair.privateKey, publicKey: pair.publicKey });
    // Remembered only once it opened: nobody can block a key they could not have made.
    // The page makes a new browser key for every send, so only a recording comes twice.
    if (pair.seen.has(wrapped.clientKey)) throw new TransitError('replayed');
    if (pair.seen.size >= this.#maxSeen) throw new TransitError('transit_key_expired');
    if (remember) pair.seen.add(wrapped.clientKey);
    return document;
  }

  // Marks a browser key as spent after the handler has verified auth and fields.
  remember(keyId, clientKey) {
    this.prune();
    const pair = this.#pairs.find(({ id }) => id === keyId);
    if (!pair) throw new TransitError('transit_key_expired');
    if (pair.seen.has(clientKey)) throw new TransitError('replayed');
    if (pair.seen.size >= this.#maxSeen) throw new TransitError('transit_key_expired');
    pair.seen.add(clientKey);
  }
}

const DISK_PREFIX = 'sybyr-disk-v1.';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class DocumentVault {
  #keys = new Map(); // order id -> Buffer of 32 bytes

  get size() {
    return this.#keys.size;
  }

  has(id) {
    return this.#keys.has(id);
  }

  static isSealed(text) {
    return typeof text === 'string' && text.startsWith(DISK_PREFIX);
  }

  // A fresh key every time: what was written before cannot be read with the new one.
  seal(id, text) {
    this.forget(id);
    const key = randomBytes(32);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(`${DISK_PREFIX}${id}`));
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    this.#keys.set(id, key);
    return DISK_PREFIX + Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url');
  }

  // The text, or null when the key is gone or the file is not what we wrote.
  open(id, stored) {
    const key = this.#keys.get(id);
    if (!key || !DocumentVault.isSealed(stored)) return null;
    try {
      const raw = Buffer.from(stored.slice(DISK_PREFIX.length), 'base64url');
      if (raw.length < IV_BYTES + TAG_BYTES) return null;
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
      decipher.setAAD(Buffer.from(`${DISK_PREFIX}${id}`));
      decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
      return Buffer.concat([decipher.update(raw.subarray(IV_BYTES, raw.length - TAG_BYTES)), decipher.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  forget(id) {
    const key = this.#keys.get(id);
    if (key) key.fill(0);
    return this.#keys.delete(id);
  }
}
