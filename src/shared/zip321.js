// ZIP-321 payment requests: https://zips.z.cash/zip-0321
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

export function isShieldedAddress(address, network) {
  const pattern = SHIELDED_ADDRESS[network];
  if (!pattern) throw new TypeError(`Unknown network: ${network}`);
  return typeof address === 'string' && pattern.test(address);
}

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
