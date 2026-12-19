// ZIP-321 payment requests: https://zips.z.cash/zip-0321
// Amounts are integer zatoshis (BigInt) everywhere, so no float rounding.

import { toBase64Url } from './envelope.js';

export const ZATOSHIS_PER_ZEC = 100_000_000n;
const MAX_ZATOSHIS = 21_000_000n * ZATOSHIS_PER_ZEC;
const MAX_MEMO_BYTES = 512;

// Only shielded receivers can carry a memo, and our memo is the order key.
const SHIELDED_ADDRESS = {
  main: /^(?:u1|zs1)[02-9ac-hj-np-z]{38,}$/,
  test: /^(?:utest1|ztestsapling1)[02-9ac-hj-np-z]{38,}$/,
};

export function isShieldedAddress(address, network) {
  const pattern = SHIELDED_ADDRESS[network];
  if (!pattern) throw new TypeError(`Unknown network: ${network}`);
  return typeof address === 'string' && pattern.test(address);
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
