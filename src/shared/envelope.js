// Order envelope: the customer's browser makes one random 32-byte order key.
// The document is encrypted with it before upload, and the key itself travels
// only inside the encrypted memo of the Zcash payment. Until that payment
// arrives, the server holds ciphertext it cannot read.
//
// Runs unchanged in browsers and in Node (WebCrypto only, no dependencies).

const MEMO_PREFIX = 'SYBYR1';
// Some wallets add a line of their own, such as a reply address, after the memo.
const MEMO_PATTERN = /^SYBYR1 ([A-Za-z0-9_-]{43})(?![^\s\0])/;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const PURPOSES = new Set(['document', 'answer']);

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function fromBase64Url(text) {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function createOrderKey() {
  return crypto.getRandomValues(new Uint8Array(KEY_BYTES));
}

function assertOrderKey(orderKey) {
  if (!(orderKey instanceof Uint8Array) || orderKey.length !== KEY_BYTES) {
    throw new TypeError('Order key must be 32 bytes');
  }
}

async function derive(orderKey, label, length) {
  assertOrderKey(orderKey);
  const material = await crypto.subtle.importKey('raw', orderKey, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('sybyr-v1'),
      info: encoder.encode(label),
    },
    material,
    length * 8,
  );
  return new Uint8Array(bits);
}

// Public name of the order. It is derived one way, so knowing it does not help
// anyone recover the order key.
export async function deriveOrderId(orderKey) {
  return toBase64Url(await derive(orderKey, 'order-id', 16));
}

// Only who has the order key can make this password, and only with it can the
// order be erased before its time. The server learns its fingerprint at first.
export async function deriveErasePassword(orderKey) {
  return toBase64Url(await derive(orderKey, 'erase', 16));
}

export async function fingerprint(text) {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
}

async function cipherParams(orderKey, purpose, iv) {
  if (!PURPOSES.has(purpose)) throw new TypeError(`Unknown purpose: ${purpose}`);
  const raw = await derive(orderKey, `${purpose}-key`, 32);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const additionalData = encoder.encode(`sybyr-v1:${purpose}:${await deriveOrderId(orderKey)}`);
  return [{ name: 'AES-GCM', iv, additionalData }, key];
}

// Returns iv || ciphertext || tag.
export async function seal(orderKey, purpose, text) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const [algorithm, key] = await cipherParams(orderKey, purpose, iv);
  const body = new Uint8Array(await crypto.subtle.encrypt(algorithm, key, encoder.encode(text)));
  const sealed = new Uint8Array(IV_BYTES + body.length);
  sealed.set(iv);
  sealed.set(body, IV_BYTES);
  return sealed;
}

// Throws if the key is wrong, the purpose differs, or a single byte changed.
export async function unseal(orderKey, purpose, sealed) {
  const [algorithm, key] = await cipherParams(orderKey, purpose, sealed.subarray(0, IV_BYTES));
  const plain = await crypto.subtle.decrypt(algorithm, key, sealed.subarray(IV_BYTES));
  return decoder.decode(plain);
}

// One line of printable ASCII: the form wallets pass through unchanged.
export function buildMemo(orderKey) {
  assertOrderKey(orderKey);
  return `${MEMO_PREFIX} ${toBase64Url(orderKey)}`;
}

// Returns the order key, or null for any memo that is not ours.
export function parseMemo(memo) {
  if (typeof memo !== 'string') return null;
  const match = MEMO_PATTERN.exec(memo);
  if (!match) return null;
  const orderKey = fromBase64Url(match[1]);
  // 43 characters hold 2 spare bits; reject spellings that are not canonical.
  return toBase64Url(orderKey) === match[1] ? orderKey : null;
}
