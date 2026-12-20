// What the page shows about the request it sent. See public/evidence.js.

import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  fromBase64Url,
  parseMemo,
  unseal,
} from './envelope.js';
import { inspectAddress, isShieldedAddress, parseZec } from './zip321.js';

const EDGE = 48;
const EMBEDDED_MEMO = /(?:^|\s)(SYBYR1 [A-Za-z0-9_-]{43})(?![^\s\0])/;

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

// Tries to open the request as it really went out, with the order key alone: what a thief
// could do with the memo from the wallet and a recording of the upload. It must fail,
// because the outer layer needs the server's key from memory too (see transit.js).
// Returns null when it held, the opened text when it did not, undefined with no outer layer.
export async function tryMemoAlone(wire, key) {
  const sealed = wire?.wrapped?.sealed;
  if (typeof sealed !== 'string') return undefined;
  return unseal(fromBase64Url(key), 'document', fromBase64Url(sealed)).catch(() => null);
}

// Extracts an order key from either a SYBYR1 memo (including pasted wallet notes)
// or a full ZIP-321 zcash: payment URI carrying that memo.
export function extractAccessKey(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  const direct = parseMemo(trimmed);
  if (direct) return { key: direct, memo: buildMemo(direct), source: 'memo', uri: null };

  if (/^zcash:/i.test(trimmed)) {
    const match = /^zcash:([a-z0-9]+)\?([^#]+)$/i.exec(trimmed);
    if (!match) return null;
    try {
      const rawAddress = match[1];
      const address = rawAddress.toLowerCase();
      const params = new URLSearchParams(match[2]);
      const encodedMemo = params.get('memo');
      if (!encodedMemo) return null;
      const decodedMemo = new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(encodedMemo));
      const key = parseMemo(decodedMemo);
      if (!key) return null;
      const hintedNet = /^(?:u1|zs1|tex1|t1|t3)/.test(address) ? 'main' : 'test';
      const addressInfo = inspectAddress(rawAddress, hintedNet);
      const network = isShieldedAddress(address, 'main')
        ? 'main'
        : isShieldedAddress(address, 'test')
          ? 'test'
          : addressInfo.network;
      let zatoshis = null;
      if (params.get('amount')) {
        try {
          zatoshis = parseZec(params.get('amount'));
        } catch {
          zatoshis = null;
        }
      }
      return {
        key,
        memo: buildMemo(key),
        source: 'uri',
        uri: { address, network, zatoshis, addressInfo },
      };
    } catch {
      return null;
    }
  }

  const embedded = EMBEDDED_MEMO.exec(trimmed);
  if (embedded) {
    const key = parseMemo(embedded[1]);
    if (key) return { key, memo: buildMemo(key), source: 'memo', uri: null };
  }
  return null;
}

// Offline WebCrypto inspection of a bearer memo or ZIP-321 URI. Never sends anything.
export async function inspectAccessKey(input) {
  const extracted = extractAccessKey(input);
  if (!extracted) return null;
  const { key, memo, source, uri } = extracted;
  const orderId = await deriveOrderId(key);
  const eraseHash = await fingerprint(await deriveErasePassword(key));
  const memoBytes = new TextEncoder().encode(memo).length;
  return { key, memo, source, memoBytes, orderId, eraseHash, uri };
}
