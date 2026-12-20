// The parts of scripts/verify-chain.js that read bytes. The headers are real ones from
// testnet, cut off after the numbers that matter. No network is used here.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readRawTransaction, readTransparentParts } from '../scripts/verify-chain.js';

const header = (hex) => Buffer.from(hex, 'hex');
const OURS = header('0600008098b684d89230e142000000009aaa4800000000000002ec45f89d');

test('a fully shielded payment is told from transactions with transparent parts', () => {
  assert.deepEqual(readTransparentParts(OURS), { version: 6, shielded: true });
  // A coinbase transaction and an ordinary one with a transparent input, blocks near 4765040.
  assert.equal(readTransparentParts(header('050000800a27a7269230e14200000000aab5480001b6dc0809aaeae541b3')).shielded, false);
  assert.equal(readTransparentParts(header('0700008020a387879230e14270b548000300007e8372feffffffff010062')).shielded, false);
  // Only an output is transparent.
  const paysOut = Buffer.from(OURS);
  paysOut[21] = 1;
  assert.equal(readTransparentParts(paysOut).shielded, false);
  assert.throws(() => readTransparentParts(header('0400008085202f89').subarray(0, 8)), /version 4/);
});

test('the answer of the server is read to the end or refused', () => {
  const answer = Buffer.concat([Buffer.from([0x0a, OURS.length]), OURS, Buffer.from([0x10, 0x95, 0xd4, 0xa2, 0x02])]);
  const { data, height } = readRawTransaction(answer);
  assert.deepEqual([data.equals(OURS), height], [true, 4_762_133]);
  assert.throws(() => readRawTransaction(answer.subarray(0, 12)), /Unreadable/);
  assert.throws(() => readRawTransaction(Buffer.from([0x10, 0xff])), /Unreadable/);
});
