import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildMemo, createOrderKey, fromBase64Url, parseMemo } from '../src/shared/envelope.js';
import {
  buildPaymentUri,
  classifyAddress,
  encodeUnifiedAddress,
  formatZec,
  inspectAddress,
  isPayableAddress,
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

const REAL_TESTNET_UA =
  'utest1ht8rwfa5jrac5j3yth40n64wlfhm45xnyxhnfgtxv2a6cz2yd3k0cpsupj83qael3zhm7avqtjcrrxkcm378p6xfd5jqav2hzs9d67sc';

// Encodes a canonical Bech32/Bech32m address (for Sapling / ZIP-320 TEX test vectors).
function encodeTestBech32(hrp, rawBytes, isBech32m) {
  const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  const polymod = (values) => {
    let chk = 1;
    for (const v of values) {
      const top = chk >>> 25;
      chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
      for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk = (chk ^ gen[i]) >>> 0;
    }
    return chk;
  };
  const hrpExp = [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));
  const words = [];
  let acc = 0;
  let bits = 0;
  for (const byte of rawBytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >>> bits) & 31);
    }
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31);
  const mod = polymod([...hrpExp, ...words, 0, 0, 0, 0, 0, 0]) ^ (isBech32m ? 0x2bc830a3 : 1);
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...words, ...checksum].map((w) => alphabet[w]).join('')}`;
}

test('inspectAddress decodes a real testnet ZIP-316 Unified Address and catches 1-char typos', () => {
  const ok = inspectAddress(REAL_TESTNET_UA, 'test');
  assert.deepEqual(ok, {
    status: 'ok',
    kind: 'unified',
    network: 'test',
    checksumOk: true,
    receivers: ['orchard'],
    hasOrchard: true,
    hasSapling: false,
    hasTransparent: false,
  });
  assert.equal(inspectAddress(REAL_TESTNET_UA.toUpperCase(), 'test').status, 'ok');
  assert.equal(inspectAddress(REAL_TESTNET_UA, 'main').status, 'wrong_network');

  // Flipping any single character breaks Bech32m checksum.
  const flipped = `${REAL_TESTNET_UA.slice(0, 20)}${REAL_TESTNET_UA[20] === 'q' ? 'p' : 'q'}${REAL_TESTNET_UA.slice(21)}`;
  assert.equal(inspectAddress(flipped, 'test').status, 'bad_checksum');
  assert.equal(inspectAddress(REAL_TESTNET_UA.slice(0, -1), 'test').status, 'bad_checksum');
  // Mixed case is forbidden by BIP-350.
  assert.equal(inspectAddress(`U${REAL_TESTNET_UA.slice(1)}`, 'test').status, 'bad_checksum');
  // A second '1' separator inside the payload must not fool the HRP check.
  assert.equal(inspectAddress(`utest1${REAL_TESTNET_UA}`, 'test').status, 'bad_checksum');
});

test('inspectAddress decodes multi-receiver UAs (including multi-block F4Jumble) and rejects invalid TLV', () => {
  const p2pkh = new Uint8Array(20).fill(0x11);
  const p2sh = new Uint8Array(20).fill(0x22);
  const sapling = new Uint8Array(43).fill(0x33);
  const orchard = new Uint8Array(43).fill(0x44);

  const mainMulti = encodeUnifiedAddress('u', [
    { typecode: 0x00, bytes: p2pkh },
    { typecode: 0x02, bytes: sapling },
    { typecode: 0x03, bytes: orchard },
  ]);
  const mainInfo = inspectAddress(mainMulti, 'main');
  assert.equal(mainInfo.status, 'ok');
  assert.deepEqual(mainInfo.receivers, ['p2pkh', 'sapling', 'orchard']);
  assert.equal(mainInfo.hasOrchard, true);
  assert.equal(mainInfo.hasSapling, true);
  assert.equal(mainInfo.hasTransparent, true);
  assert.equal(inspectAddress(mainMulti, 'test').status, 'wrong_network');

  // >128-byte payload exercises multi-block F4Jumble G-round (lR > 64) and optional metadata (>= 0xFD).
  const extended = encodeUnifiedAddress('utest', [
    { typecode: 0x00, bytes: p2pkh },
    { typecode: 0x02, bytes: sapling },
    { typecode: 0x03, bytes: orchard },
    { typecode: 0xff, bytes: new Uint8Array(12).fill(0x55) },
  ]);
  const extInfo = inspectAddress(extended, 'test');
  assert.equal(extInfo.status, 'ok');
  assert.equal(extInfo.hasOrchard, true);

  // Sapling-only Unified Address.
  const saplingUa = encodeUnifiedAddress('utest', [{ typecode: 0x02, bytes: sapling }]);
  const saplingInfo = inspectAddress(saplingUa, 'test');
  assert.equal(saplingInfo.status, 'sapling_only');
  assert.equal(saplingInfo.checksumOk, true);
  assert.deepEqual(saplingInfo.receivers, ['sapling']);

  // Structurally invalid UAs that pass Bech32m checksum must be rejected by TLV checks.
  const bothTransparent = encodeUnifiedAddress('utest', [
    { typecode: 0x00, bytes: p2pkh },
    { typecode: 0x01, bytes: p2sh },
    { typecode: 0x03, bytes: orchard },
  ]);
  assert.equal(inspectAddress(bothTransparent, 'test').status, 'invalid');

  const mustUnderstand = encodeUnifiedAddress('utest', [
    { typecode: 0x03, bytes: orchard },
    { typecode: 0xe0, bytes: new Uint8Array(4) },
  ]);
  assert.equal(inspectAddress(mustUnderstand, 'test').status, 'invalid');

  const wrongLenOrchard = encodeUnifiedAddress('utest', [{ typecode: 0x03, bytes: new Uint8Array(42) }]);
  assert.equal(inspectAddress(wrongLenOrchard, 'test').status, 'invalid');
});

test('inspectAddress validates legacy Sapling, ZIP-320 TEX, and rejects huge garbage fast', () => {
  const saplingLegacy = encodeTestBech32('ztestsapling', new Uint8Array(43).fill(7), false);
  const legacyInfo = inspectAddress(saplingLegacy, 'test');
  assert.equal(legacyInfo.status, 'sapling_only');
  assert.equal(legacyInfo.kind, 'sapling');
  assert.equal(legacyInfo.checksumOk, true);
  assert.equal(inspectAddress(saplingLegacy, 'main').status, 'wrong_network');
  assert.equal(inspectAddress(`${saplingLegacy.slice(0, -1)}${saplingLegacy.endsWith('q') ? 'p' : 'q'}`, 'test').status, 'bad_checksum');

  const texTest = encodeTestBech32('textest', new Uint8Array(20).fill(9), true);
  const texInfo = inspectAddress(texTest, 'test');
  assert.equal(texInfo.status, 'transparent');
  assert.equal(texInfo.kind, 'tex');
  assert.equal(texInfo.checksumOk, true);
  assert.equal(inspectAddress(`${texTest.slice(0, -1)}${texTest.endsWith('p') ? 'q' : 'p'}`, 'test').status, 'bad_checksum');

  const start = performance.now();
  assert.equal(inspectAddress(`utest1${'q'.repeat(50_000)}`, 'test').status, 'bad_checksum');
  assert.ok(performance.now() - start < 50, 'oversized address must be rejected in linear/constant time');
});

test('money goes only to an address whose checksum holds', () => {
  const address = encodeUnifiedAddress('utest', [{ typecode: 3, bytes: new Uint8Array(43).fill(7) }]);
  assert.equal(isPayableAddress(address, 'test'), true);
  assert.equal(isPayableAddress(address, 'main'), false);
  for (let at = 8; at < address.length; at += 9) {
    const typo = address.slice(0, at) + (address[at] === 'q' ? 'p' : 'q') + address.slice(at + 1);
    assert.equal(isPayableAddress(typo, 'test'), false, `letter ${at}`);
  }
});
