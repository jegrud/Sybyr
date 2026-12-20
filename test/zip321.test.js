import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildMemo, createOrderKey, fromBase64Url, parseMemo } from '../src/shared/envelope.js';
import {
  buildPaymentUri,
  classifyAddress,
  formatZec,
  isShieldedAddress,
  parsePaymentUri,
  parseZec,
} from '../src/shared/zip321.js';

// Shape-only sample, not a real wallet.
const TEST_ADDRESS = `utest1${'q'.repeat(100)}`;

test('the order key survives the trip through the payment link', () => {
  const orderKey = createOrderKey();
  const uri = buildPaymentUri({
    address: TEST_ADDRESS,
    zatoshis: 156_000n,
    memo: buildMemo(orderKey),
    network: 'test',
  });
  const [target, query] = uri.split('?');
  const params = new URLSearchParams(query);
  assert.equal(target, `zcash:${TEST_ADDRESS}`);
  assert.equal(params.get('amount'), '0.00156');
  const memo = new TextDecoder().decode(fromBase64Url(params.get('memo')));
  assert.deepEqual(parseMemo(memo), orderKey);
});

test('amounts are exact and round-trip', () => {
  const cases = [
    [1n, '0.00000001'],
    [156_000n, '0.00156'],
    [100_000_000n, '1'],
    [123_456_789n, '1.23456789'],
    [2_100_000_000_000_000n, '21000000'],
  ];
  for (const [zatoshis, text] of cases) {
    assert.equal(formatZec(zatoshis), text);
    assert.equal(parseZec(text), zatoshis);
  }
});

test('malformed amounts are refused', () => {
  for (const text of ['', '1.', '.5', '-1', '1e3', '1.123456789', '0,5', '21000000.00000001']) {
    assert.throws(() => parseZec(text), RangeError, text);
  }
  assert.throws(() => formatZec(0.1), RangeError);
  assert.throws(() => formatZec(-1n), RangeError);
});

test('only shielded addresses of the selected network are accepted', () => {
  assert.ok(isShieldedAddress(TEST_ADDRESS, 'test'));
  assert.ok(!isShieldedAddress(TEST_ADDRESS, 'main'));
  assert.ok(!isShieldedAddress(`u1${'q'.repeat(100)}`, 'test'));
  assert.ok(!isShieldedAddress('tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU', 'test'));
  assert.ok(!isShieldedAddress(`${TEST_ADDRESS}?amount=9`, 'test'));
});

test('a zero amount and an oversized memo are refused', () => {
  const request = { address: TEST_ADDRESS, zatoshis: 1n, memo: 'x', network: 'test' };
  assert.throws(() => buildPaymentUri({ ...request, zatoshis: 0n }), RangeError);
  assert.throws(() => buildPaymentUri({ ...request, memo: 'ж'.repeat(257) }), RangeError);
});

test('our own links are read back, unexpected ones are refused', () => {
  const request = { address: TEST_ADDRESS, zatoshis: 100_000n, memo: buildMemo(createOrderKey()) };
  const uri = buildPaymentUri({ ...request, network: 'test' });
  assert.deepEqual(parsePaymentUri(uri, 'test'), request);
  for (const bad of [
    uri.replace('zcash:', 'bitcoin:'),
    `${uri}&amount=5`,
    `${uri}&address.1=${TEST_ADDRESS}&amount.1=1`,
    uri.replace(/&memo=.*/, ''),
    `zcash:tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU?amount=1&memo=AA`,
  ]) {
    assert.throws(() => parsePaymentUri(bad, 'test'), TypeError, bad);
  }
  assert.throws(() => parsePaymentUri(uri, 'main'), TypeError);
});

test('classifyAddress distinguishes shielded, transparent, wrong-network and invalid addresses', () => {
  const mainAddr = `u1${'q'.repeat(100)}`;
  assert.equal(classifyAddress('', 'test'), 'empty');
  assert.equal(classifyAddress('   ', 'test'), 'empty');
  assert.equal(classifyAddress(TEST_ADDRESS, 'test'), 'ok');
  assert.equal(classifyAddress(mainAddr, 'main'), 'ok');
  assert.equal(classifyAddress(mainAddr, 'test'), 'wrong_network');
  assert.equal(classifyAddress(TEST_ADDRESS, 'main'), 'wrong_network');
  assert.equal(classifyAddress('tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU', 'test'), 'transparent');
  assert.equal(classifyAddress('t1a1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 'main'), 'transparent');
  assert.equal(classifyAddress('not-an-address', 'test'), 'invalid');
});
