// What the page shows about the request it sent. See public/evidence.js.

import { createOrderKey, fromBase64Url, unseal } from './envelope.js';

const EDGE = 48;

// Long ciphertext is shown by its two ends.
export function ends(text) {
  return text.length <= 2 * EDGE ? text : `${text.slice(0, EDGE)} … ${text.slice(-EDGE)}`;
}

// How many values of each kind were hidden. Never the values.
export function countKinds(entries) {
  const counts = new Map();
  for (const { kind } of entries) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts];
}

// Tries to open the ciphertext that was sent, with a wrong key and the real one.
export async function tryToOpen(sent, key) {
  const sealed = fromBase64Url(sent.document);
  const open = (with_) => unseal(with_, 'document', sealed).catch(() => null);
  const [wrong, right] = [await open(createOrderKey()), await open(fromBase64Url(key))];
  return { wrong, firstLine: right?.split('\n').find((line) => line.trim()) ?? null };
}

// Flips one bit in a copy of the sent ciphertext and tries to open it with the
// real key. AES-GCM refuses any modification, even a single bit.
export async function tryTampered(sent, key) {
  const sealed = fromBase64Url(sent.document);
  if (sealed.length === 0) return null;
  const copy = new Uint8Array(sealed);
  copy[copy.length - 1] ^= 1;
  return unseal(fromBase64Url(key), 'document', copy).catch(() => null);
}
