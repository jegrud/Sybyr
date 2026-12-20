// The road from the browser to the server gets a layer of its own.
//
// The memo of the payment holds the order key for ever, in the shop's wallet. Whoever
// later steals the wallet's viewing key and also kept a recording of the upload must
// not be able to open the contract with the memo alone. So the sealed document is
// encrypted once more, for an ECDH key of the server that lives only in its memory and
// is replaced every hour. The browser's half is made for this one upload and is never
// stored, so once the server forgets its half, the recording cannot be opened by anyone.
//
// Runs unchanged in browsers and in Node (WebCrypto only, no dependencies).

import { fromBase64Url, toBase64Url } from './envelope.js';

const VERSION = 'sybyr-transit-v1';
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
const IV_BYTES = 12;
const TAG_BYTES = 16;
// An uncompressed P-256 point: 0x04, then x and y of 32 bytes each.
const POINT_BYTES = 65;
export const TRANSIT_OVERHEAD = IV_BYTES + TAG_BYTES;
const KEY_ID = /^[A-Za-z0-9_-]{8,32}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const encoder = new TextEncoder();

export class TransitError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// The server's pair. The private half cannot be exported, not even by our own code.
export async function createTransitPair() {
  const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  const publicKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  return { privateKey: pair.privateKey, publicKey };
}

// Everything the derived key depends on: a recording replayed for another order or
// another server key does not open.
const context = (orderId, keyId, serverKey, clientKey) =>
  encoder.encode(JSON.stringify([VERSION, orderId, keyId, serverKey, clientKey]));

async function importPoint(text) {
  if (typeof text !== 'string' || !BASE64URL.test(text)) throw new TransitError('bad_transit');
  let raw;
  try {
    raw = fromBase64Url(text);
  } catch {
    throw new TransitError('bad_transit');
  }
  if (raw.length !== POINT_BYTES || raw[0] !== 4 || toBase64Url(raw) !== text) throw new TransitError('bad_transit');
  try {
    // Refuses points that are not on the curve.
    return await crypto.subtle.importKey('raw', raw, CURVE, false, []);
  } catch {
    throw new TransitError('bad_transit');
  }
}

async function roadKey(privateKey, publicKey, info) {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(VERSION), info },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// `document` is the base64url text that seal() produced. Returns what goes into the
// request instead of it: { keyId, clientKey, sealed }.
export async function wrapDocument({ orderId, transitKey, document }) {
  const { id: keyId, publicKey: serverKey } = transitKey ?? {};
  if (typeof keyId !== 'string' || !KEY_ID.test(keyId)) throw new TransitError('bad_transit');
  const server = await importPoint(serverKey);
  // Made for this request only, and dropped when this function returns.
  const mine = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
  const clientKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey)));
  const info = context(orderId, keyId, serverKey, clientKey);
  const key = await roadKey(mine.privateKey, server, info);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const body = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: info }, key, fromBase64Url(document)),
  );
  const sealed = new Uint8Array(IV_BYTES + body.length);
  sealed.set(iv);
  sealed.set(body, IV_BYTES);
  return { keyId, clientKey, sealed: toBase64Url(sealed) };
}

// Checks only the form, so that the server can refuse nonsense before any work.
export function isWrapped(wrapped, maxSealedChars) {
  return Boolean(
    wrapped && typeof wrapped === 'object' && !Array.isArray(wrapped)
      && typeof wrapped.keyId === 'string' && KEY_ID.test(wrapped.keyId)
      && typeof wrapped.clientKey === 'string' && wrapped.clientKey.length === 87
      && typeof wrapped.sealed === 'string' && BASE64URL.test(wrapped.sealed)
      && wrapped.sealed.length % 4 !== 1
      && wrapped.sealed.length > Math.ceil((TRANSIT_OVERHEAD * 4) / 3)
      && wrapped.sealed.length <= maxSealedChars,
  );
}

// The server's side. Returns the document as the browser sealed it, in base64url.
// Any change, a wrong order id or a key that is not ours ends in 'bad_transit'.
export async function unwrapDocument({ orderId, wrapped, privateKey, publicKey }) {
  const client = await importPoint(wrapped.clientKey);
  const info = context(orderId, wrapped.keyId, publicKey, wrapped.clientKey);
  try {
    const key = await roadKey(privateKey, client, info);
    const sealed = fromBase64Url(wrapped.sealed);
    if (toBase64Url(sealed) !== wrapped.sealed) throw new TransitError('bad_transit');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.subarray(0, IV_BYTES), additionalData: info },
      key,
      sealed.subarray(IV_BYTES),
    );
    return toBase64Url(new Uint8Array(plain));
  } catch {
    throw new TransitError('bad_transit');
  }
}
