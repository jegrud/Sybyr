// ZIP-321 payment requests (https://zips.z.cash/zip-0321) and
// ZIP-316 Unified Address decoding (Bech32m + F4Jumble^-1 + receiver TLV).
// Amounts are integer zatoshis (BigInt) everywhere, so no float rounding.

import { fromBase64Url, toBase64Url } from './envelope.js';

export const ZATOSHIS_PER_ZEC = 100_000_000n;
const MAX_ZATOSHIS = 21_000_000n * ZATOSHIS_PER_ZEC;
const MAX_MEMO_BYTES = 512;

// Only shielded receivers can carry a memo, and our memo is the order key.
const SHIELDED_ADDRESS = {
  main: /^(?:u1|zs1)[02-9ac-hj-np-z]{38,}$/,
  test: /^(?:utest1|ztestsapling1)[02-9ac-hj-np-z]{38,}$/,
};
const TRANSPARENT_ADDRESS = /^(?:t1|t3|tm|t2)[1-9A-HJ-NP-Za-km-z]{25,40}$/;

// ---- Bech32 / Bech32m (BIP-173 / BIP-350, unrestricted length for ZIP-316) ----

const BECH32_ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_CHAR = Object.fromEntries([...BECH32_ALPHABET].map((ch, i) => [ch, i]));
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;
const MAX_BECH32_LEN = 4_096;

function bech32Polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ value) >>> 0;
    for (let i = 0; i < 5; i += 1) {
      if ((top >>> i) & 1) chk = (chk ^ GEN[i]) >>> 0;
    }
  }
  return chk;
}

function hrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i += 1) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function decodeBech32(str, expectedConst) {
  if (typeof str !== 'string' || str.length < 8 || str.length > MAX_BECH32_LEN) return null;
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) return null;
  const lower = str.toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep < 1 || sep + 7 > lower.length) return null;
  const hrp = lower.slice(0, sep);
  for (let i = 0; i < hrp.length; i += 1) {
    const code = hrp.charCodeAt(i);
    if (code < 33 || code > 126) return null;
  }
  const words = [];
  for (let i = sep + 1; i < lower.length; i += 1) {
    const value = BECH32_CHAR[lower[i]];
    if (value === undefined) return null;
    words.push(value);
  }
  if (bech32Polymod([...hrpExpand(hrp), ...words]) !== expectedConst) return null;
  return { hrp, words: words.slice(0, -6) };
}

function encodeBech32(hrp, words, encodingConst) {
  const values = [...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0];
  const mod = bech32Polymod(values) ^ encodingConst;
  const checksum = [];
  for (let i = 0; i < 6; i += 1) checksum.push((mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => BECH32_ALPHABET[w]).join('')}`;
}

function convertBits(data, fromBits, toBits, pad) {
  let acc = 0;
  let bits = 0;
  const maxv = (1 << toBits) - 1;
  const out = [];
  for (const value of data) {
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      out.push((acc >>> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (toBits - bits)) & maxv);
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null;
  }
  return Uint8Array.from(out);
}

// ---- RFC 7693 BLAKE2b (unkeyed, with 16-byte personalization for ZIP-316 F4Jumble) ----
// Written directly because Web Crypto does not expose BLAKE2b personalization.

const MASK64 = 0xffffffffffffffffn;
const B2B_IV = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const B2B_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
];

function u64LE(bytes, offset) {
  let out = 0n;
  for (let i = 7; i >= 0; i -= 1) out = (out << 8n) | BigInt(bytes[offset + i] ?? 0);
  return out;
}

const rotr64 = (x, n) => ((x >> n) | (x << (64n - n))) & MASK64;

function blake2b(input, outLen, personal) {
  const h = B2B_IV.slice();
  h[0] ^= 0x01010000n ^ BigInt(outLen);
  if (personal) {
    h[6] ^= u64LE(personal, 0);
    h[7] ^= u64LE(personal, 8);
  }
  const v = new Array(16);
  const m = new Array(16);
  const mix = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) & MASK64;
    v[d] = rotr64(v[d] ^ v[a], 32n);
    v[c] = (v[c] + v[d]) & MASK64;
    v[b] = rotr64(v[b] ^ v[c], 24n);
    v[a] = (v[a] + v[b] + y) & MASK64;
    v[d] = rotr64(v[d] ^ v[a], 16n);
    v[c] = (v[c] + v[d]) & MASK64;
    v[b] = rotr64(v[b] ^ v[c], 63n);
  };
  const compress = (block, counter, last) => {
    for (let i = 0; i < 8; i += 1) {
      v[i] = h[i];
      v[i + 8] = B2B_IV[i];
    }
    v[12] ^= counter & MASK64;
    v[13] ^= counter >> 64n;
    if (last) v[14] ^= MASK64;
    for (let i = 0; i < 16; i += 1) m[i] = u64LE(block, i * 8);
    for (let r = 0; r < 12; r += 1) {
      const s = B2B_SIGMA[r % 10];
      mix(0, 4, 8, 12, m[s[0]], m[s[1]]);
      mix(1, 5, 9, 13, m[s[2]], m[s[3]]);
      mix(2, 6, 10, 14, m[s[4]], m[s[5]]);
      mix(3, 7, 11, 15, m[s[6]], m[s[7]]);
      mix(0, 5, 10, 15, m[s[8]], m[s[9]]);
      mix(1, 6, 11, 12, m[s[10]], m[s[11]]);
      mix(2, 7, 8, 13, m[s[12]], m[s[13]]);
      mix(3, 4, 9, 14, m[s[14]], m[s[15]]);
    }
    for (let i = 0; i < 8; i += 1) h[i] ^= v[i] ^ v[i + 8];
  };

  let offset = 0;
  let remaining = input.length;
  while (remaining > 128) {
    compress(input.subarray(offset, offset + 128), BigInt(offset + 128), false);
    offset += 128;
    remaining -= 128;
  }
  const tail = new Uint8Array(128);
  tail.set(input.subarray(offset));
  compress(tail, BigInt(input.length), true);

  const out = new Uint8Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    out[i] = Number((h[i >> 3] >> BigInt((i & 7) * 8)) & 0xffn);
  }
  return out;
}

// ---- ZIP-316 F4Jumble & Unified Address receiver decoding ----

const F4_PREFIX_H = new TextEncoder().encode('UA_F4Jumble_H');
const F4_PREFIX_G = new TextEncoder().encode('UA_F4Jumble_G');
const RECEIVER_KINDS = new Map([
  [0x00, { name: 'p2pkh', len: 20 }],
  [0x01, { name: 'p2sh', len: 20 }],
  [0x02, { name: 'sapling', len: 43 }],
  [0x03, { name: 'orchard', len: 43 }],
]);

function f4RoundH(round, data, outLen) {
  const personal = new Uint8Array(16);
  personal.set(F4_PREFIX_H, 0);
  personal[13] = round;
  return blake2b(data, outLen, personal);
}

function f4RoundG(round, data, outLen) {
  const out = new Uint8Array(outLen);
  const personal = new Uint8Array(16);
  personal.set(F4_PREFIX_G, 0);
  personal[13] = round;
  const blocks = Math.ceil(outLen / 64);
  for (let j = 0; j < blocks; j += 1) {
    personal[14] = j & 0xff;
    personal[15] = (j >> 8) & 0xff;
    const chunk = blake2b(data, 64, personal);
    out.set(chunk.subarray(0, Math.min(64, outLen - j * 64)), j * 64);
  }
  return out;
}

function xorInto(target, mask) {
  for (let i = 0; i < target.length; i += 1) target[i] ^= mask[i];
}

function f4Jumble(bytes, inverse) {
  if (bytes.length < 48 || bytes.length > 2_048) return null;
  const lL = Math.min(64, Math.floor(bytes.length / 2));
  const lR = bytes.length - lL;
  const a = bytes.slice(0, lL);
  const b = bytes.slice(lL);
  if (inverse) {
    xorInto(a, f4RoundH(1, b, lL));
    xorInto(b, f4RoundG(1, a, lR));
    xorInto(a, f4RoundH(0, b, lL));
    xorInto(b, f4RoundG(0, a, lR));
  } else {
    xorInto(b, f4RoundG(0, a, lR));
    xorInto(a, f4RoundH(0, b, lL));
    xorInto(b, f4RoundG(1, a, lR));
    xorInto(a, f4RoundH(1, b, lL));
  }
  const out = new Uint8Array(bytes.length);
  out.set(a, 0);
  out.set(b, lL);
  return out;
}

function readCompactSize(bytes, offset) {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  if (first < 0xfd) return { value: first, next: offset + 1 };
  if (first === 0xfd) {
    if (offset + 3 > bytes.length) return null;
    const value = bytes[offset + 1] | (bytes[offset + 2] << 8);
    return value < 0xfd ? null : { value, next: offset + 3 };
  }
  if (first === 0xfe) {
    if (offset + 5 > bytes.length) return null;
    const value = (bytes[offset + 1] | (bytes[offset + 2] << 8) | (bytes[offset + 3] << 16) | (bytes[offset + 4] << 24)) >>> 0;
    return value < 0x10000 ? null : { value, next: offset + 5 };
  }
  return null;
}

function writeCompactSize(value) {
  if (value < 0xfd) return [value];
  if (value <= 0xffff) return [0xfd, value & 0xff, (value >> 8) & 0xff];
  throw new RangeError('CompactSize too large for Unified Address');
}

function decodeUnifiedBody(hrp, bytes) {
  const raw = f4Jumble(bytes, true);
  if (!raw || raw.length < 48) return null;
  // Last 16 bytes must be the ASCII HRP padded with zero bytes.
  const padStart = raw.length - 16;
  const hrpBytes = new TextEncoder().encode(hrp);
  if (hrpBytes.length > 16) return null;
  for (let i = 0; i < 16; i += 1) {
    const expected = i < hrpBytes.length ? hrpBytes[i] : 0;
    if (raw[padStart + i] !== expected) return null;
  }

  const receivers = [];
  let offset = 0;
  let prevType = -1;
  while (offset < padStart) {
    const tc = readCompactSize(raw, offset);
    if (!tc || tc.value <= prevType || tc.value > 0x02000000) return null;
    // ZIP-316 Revision 0 forbids unknown MUST-understand metadata items (0xE0..0xFC).
    if (tc.value >= 0xe0 && tc.value <= 0xfc) return null;
    const len = readCompactSize(raw, tc.next);
    if (!len || len.next + len.value > padStart) return null;
    const known = RECEIVER_KINDS.get(tc.value);
    if (known && len.value !== known.len) return null;
    receivers.push(known ? known.name : `type_${tc.value}`);
    prevType = tc.value;
    offset = len.next + len.value;
  }
  if (offset !== padStart || receivers.length === 0) return null;
  if (receivers.includes('p2pkh') && receivers.includes('p2sh')) return null;
  if (!receivers.includes('orchard') && !receivers.includes('sapling')) return null;
  return receivers;
}

// Encodes a canonical ZIP-316 Unified Address from [{ typecode, bytes }]. Useful for tests.
export function encodeUnifiedAddress(hrp, items) {
  const sorted = [...items].sort((a, b) => a.typecode - b.typecode);
  const body = [];
  for (const { typecode, bytes } of sorted) {
    body.push(...writeCompactSize(typecode), ...writeCompactSize(bytes.length), ...bytes);
  }
  const padding = new Uint8Array(16);
  padding.set(new TextEncoder().encode(hrp));
  const raw = new Uint8Array(body.length + 16);
  raw.set(body, 0);
  raw.set(padding, body.length);
  const jumbled = f4Jumble(raw, false);
  if (!jumbled) throw new RangeError('Unified Address payload too short or too long');
  return encodeBech32(hrp, convertBits(jumbled, 8, 5, true), BECH32M_CONST);
}

// Full offline ZIP-316 / Bech32m / NU8 inspection of a Zcash address.
// Checks Bech32/Bech32m checksums, F4Jumble^-1, HRP padding, and receiver pools.
export function inspectAddress(address, network) {
  if (!(network in SHIELDED_ADDRESS)) throw new TypeError(`Unknown network: ${network}`);
  const empty = {
    status: 'empty',
    kind: null,
    network: null,
    checksumOk: false,
    receivers: [],
    hasOrchard: false,
    hasSapling: false,
    hasTransparent: false,
  };
  const trimmed = typeof address === 'string' ? address.trim() : '';
  if (!trimmed) return empty;

  const lower = trimmed.toLowerCase();
  // Transparent addresses (P2PKH / P2SH) and ZIP-320 TEX transparent-only addresses.
  if (TRANSPARENT_ADDRESS.test(trimmed)) {
    const net = /^(?:t1|t3)/.test(trimmed) ? 'main' : 'test';
    return { ...empty, status: 'transparent', kind: 'transparent', network: net, hasTransparent: true };
  }
  if (/^(?:tex|textest)1/.test(lower)) {
    const expectedHrp = lower.startsWith('textest1') ? 'textest' : 'tex';
    const net = expectedHrp === 'textest' ? 'test' : 'main';
    const decoded = decodeBech32(trimmed, BECH32M_CONST);
    if (!decoded || decoded.hrp !== expectedHrp) {
      return { ...empty, status: 'bad_checksum', kind: 'tex', network: net };
    }
    const bytes = convertBits(decoded.words, 5, 8, false);
    if (!bytes || bytes.length !== 20) {
      return { ...empty, status: 'invalid', kind: 'tex', network: net, checksumOk: true };
    }
    return { ...empty, status: 'transparent', kind: 'tex', network: net, checksumOk: true, receivers: ['p2pkh'], hasTransparent: true };
  }

  // Unified Addresses (ZIP-316, Bech32m + F4Jumble^-1).
  if (/^(?:u|utest)1/.test(lower)) {
    const expectedHrp = lower.startsWith('utest1') ? 'utest' : 'u';
    const addrNet = expectedHrp === 'utest' ? 'test' : 'main';
    const decoded = decodeBech32(trimmed, BECH32M_CONST);
    if (!decoded || decoded.hrp !== expectedHrp) {
      return { ...empty, status: 'bad_checksum', kind: 'unified', network: addrNet };
    }
    const bytes = convertBits(decoded.words, 5, 8, false);
    const receivers = bytes && decodeUnifiedBody(decoded.hrp, bytes);
    if (!receivers) return { ...empty, status: 'invalid', kind: 'unified', network: addrNet, checksumOk: true };
    const hasOrchard = receivers.includes('orchard');
    const hasSapling = receivers.includes('sapling');
    const hasTransparent = receivers.includes('p2pkh') || receivers.includes('p2sh');
    const status = addrNet !== network ? 'wrong_network' : hasOrchard ? 'ok' : 'sapling_only';
    return { status, kind: 'unified', network: addrNet, checksumOk: true, receivers, hasOrchard, hasSapling, hasTransparent };
  }

  // Legacy Sapling addresses (Bech32, 43-byte receiver).
  if (/^(?:zs|ztestsapling)1/.test(lower)) {
    const expectedHrp = lower.startsWith('ztestsapling1') ? 'ztestsapling' : 'zs';
    const addrNet = expectedHrp === 'ztestsapling' ? 'test' : 'main';
    const decoded = decodeBech32(trimmed, BECH32_CONST);
    if (!decoded || decoded.hrp !== expectedHrp) {
      return { ...empty, status: 'bad_checksum', kind: 'sapling', network: addrNet };
    }
    const bytes = convertBits(decoded.words, 5, 8, false);
    if (!bytes || bytes.length !== 43) return { ...empty, status: 'invalid', kind: 'sapling', network: addrNet, checksumOk: true };
    const status = addrNet !== network ? 'wrong_network' : 'sapling_only';
    return { ...empty, status, kind: 'sapling', network: addrNet, checksumOk: true, receivers: ['sapling'], hasSapling: true };
  }

  return { ...empty, status: 'invalid' };
}

export function isShieldedAddress(address, network) {
  const pattern = SHIELDED_ADDRESS[network];
  if (!pattern) throw new TypeError(`Unknown network: ${network}`);
  return typeof address === 'string' && pattern.test(address);
}

// The strict check, with the checksum and the receivers inside: for addresses that money
// is sent to. One wrong letter is enough to refuse it.
export const isPayableAddress = (address, network) =>
  ['ok', 'sapling_only'].includes(inspectAddress(address, network).status);

// Classifies a pasted address before any request leaves the browser.
export function classifyAddress(address, network) {
  if (!(network in SHIELDED_ADDRESS)) throw new TypeError(`Unknown network: ${network}`);
  const trimmed = typeof address === 'string' ? address.trim() : '';
  if (!trimmed) return 'empty';
  if (isShieldedAddress(trimmed, network)) return 'ok';
  if (TRANSPARENT_ADDRESS.test(trimmed)) return 'transparent';
  const other = network === 'main' ? 'test' : 'main';
  if (isShieldedAddress(trimmed, other)) return 'wrong_network';
  return 'invalid';
}

export function formatZec(zatoshis) {
  if (typeof zatoshis !== 'bigint' || zatoshis < 0n || zatoshis > MAX_ZATOSHIS) {
    throw new RangeError('Amount must be a BigInt number of zatoshis within the ZEC supply');
  }
  const whole = zatoshis / ZATOSHIS_PER_ZEC;
  const fraction = (zatoshis % ZATOSHIS_PER_ZEC).toString().padStart(8, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}

export function parseZec(text) {
  const match = /^(\d{1,8})(?:\.(\d{1,8}))?$/.exec(String(text));
  if (!match) throw new RangeError(`Not a ZEC amount: ${text}`);
  const zatoshis = BigInt(match[1]) * ZATOSHIS_PER_ZEC + BigInt((match[2] ?? '').padEnd(8, '0'));
  if (zatoshis > MAX_ZATOSHIS) throw new RangeError(`Not a ZEC amount: ${text}`);
  return zatoshis;
}

export function buildPaymentUri({ address, zatoshis, memo, network }) {
  if (!isShieldedAddress(address, network)) {
    throw new TypeError('Payment address must be a shielded address on the selected network');
  }
  if (zatoshis <= 0n) throw new RangeError('Amount must be positive');
  const memoBytes = new TextEncoder().encode(memo);
  if (memoBytes.length > MAX_MEMO_BYTES) throw new RangeError('Memo is longer than 512 bytes');
  return `zcash:${address}?amount=${formatZec(zatoshis)}&memo=${toBase64Url(memoBytes)}`;
}

// Reads the links this app makes: one payment with an amount and a text memo.
// Anything else is refused, so a wallet script cannot half-understand a link.
export function parsePaymentUri(uri, network) {
  const match = /^zcash:([a-z0-9]+)\?([^#]+)$/.exec(uri);
  if (!match || !isShieldedAddress(match[1], network)) {
    throw new TypeError('Not a payment link for a shielded address on this network');
  }
  const params = new URLSearchParams(match[2]);
  const names = [...params.keys()].sort().join();
  if (names !== 'amount,memo') throw new TypeError('Expected exactly one amount and one memo');
  return {
    address: match[1],
    zatoshis: parseZec(params.get('amount')),
    memo: new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(params.get('memo'))),
  };
}
