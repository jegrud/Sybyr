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

// ---- Asking servers, with no network: a fake ask stands in for the gRPC call. ----

import { Answer, check, DEFAULT_SERVERS, serversFrom } from '../scripts/verify-chain.js';

const TXID = 'd016f66521ca280d4136919decc2b33897cbc6c632c5fd2dfd17aef16d99a5d6';
const fine = async () => ({ data: OURS, height: 4_762_133 });
const down = async () => {
  throw new Error('getaddrinfo ENOTFOUND');
};

test('a server that fails now and then is asked again', async () => {
  let calls = 0;
  const flaky = async (...args) => (++calls < 3 ? down() : fine(...args));
  const result = await check(TXID, { servers: ['https://one.example:443'], ask: flaky, pause: 0 });
  assert.equal(calls, 3);
  assert.deepEqual([result.shielded, result.height, result.server], [true, 4_762_133, 'one.example']);
});

test('when the first server is down, the next one answers', async () => {
  const asked = [];
  const ask = async (server, ...rest) => {
    asked.push(new URL(server).hostname);
    return server.includes('one') ? down() : fine(server, ...rest);
  };
  const result = await check(TXID, { servers: ['https://one.example:443', 'https://two.example:443'], ask, pause: 0 });
  assert.deepEqual(asked, ['one.example', 'one.example', 'one.example', 'two.example']);
  assert.equal(result.server, 'two.example');
});

test('nobody reachable is said plainly and is not a verdict on the payment', async () => {
  const result = await check(TXID, { servers: ['https://one.example:443'], ask: down, pause: 0, tries: 2 });
  assert.equal(result.unreachable, true);
  assert.match(result.problem, /one\.example could not be reached in 2 tries \(getaddrinfo ENOTFOUND\)/);
});

test('a clear no from a server is not asked again, and is not called unreachable', async () => {
  let calls = 0;
  const no = async () => {
    calls += 1;
    throw new Answer('The server does not know it (status 5)');
  };
  const result = await check(TXID, { servers: ['https://one.example:443'], ask: no, pause: 0 });
  assert.equal(calls, 1);
  assert.equal(result.unreachable, false);
  assert.match(result.problem, /answered: The server does not know it/);
});

test('a server of your own choice is asked first, and only ours otherwise', () => {
  assert.deepEqual(serversFrom({}), DEFAULT_SERVERS);
  assert.deepEqual(serversFrom({ LIGHTWALLETD: ' https://mine.example:9067 ' }), ['https://mine.example:9067', ...DEFAULT_SERVERS]);
});
