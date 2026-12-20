import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countKinds, ends, extractAccessKey, inspectAccessKey, tryTampered, tryToOpen } from '../src/shared/evidence.js';
import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  seal,
  toBase64Url,
} from '../src/shared/envelope.js';
import { buildReceiptJson } from '../src/shared/report.js';
import { buildPaymentUri, encodeUnifiedAddress } from '../src/shared/zip321.js';

test('hidden values are counted by kind and never named', () => {
  const entries = [
    { kind: 'ИМЯ', value: 'Сериков' }, { kind: 'ИИН', value: '020202500456' }, { kind: 'ИМЯ', value: 'Иванов' },
  ];
  assert.deepEqual(countKinds(entries), [['ИМЯ', 2], ['ИИН', 1]]);
  assert.deepEqual(countKinds([]), []);
});

test('long ciphertext is shown by its ends, a short one whole', () => {
  assert.equal(ends('abc'), 'abc');
  const text = `${'a'.repeat(500)}${'b'.repeat(500)}`;
  assert.equal(ends(text), `${'a'.repeat(48)} … ${'b'.repeat(48)}`);
});

test('what was sent opens with its own key and with no other', async () => {
  const key = createOrderKey();
  const sent = { document: toBase64Url(await seal(key, 'document', '\n\nДОГОВОР АРЕНДЫ\nвторая строка')) };
  assert.deepEqual(await tryToOpen(sent, toBase64Url(key)), { wrong: null, firstLine: 'ДОГОВОР АРЕНДЫ' });
  const other = toBase64Url(createOrderKey());
  assert.deepEqual(await tryToOpen(sent, other), { wrong: null, firstLine: null });
});

test('flipping even one bit of the sent ciphertext fails with the real key', async () => {
  const key = createOrderKey();
  const sent = { document: toBase64Url(await seal(key, 'document', 'ДОГОВОР АРЕНДЫ')) };
  assert.equal(await tryTampered(sent, toBase64Url(key)), null);
  assert.equal(await tryTampered({ document: '' }, toBase64Url(key)), null);
});

test('extractAccessKey and inspectAccessKey parse SYBYR1 memos, wallet notes and ZIP-321 URIs offline', async () => {
  const key = createOrderKey();
  const memo = buildMemo(key);
  const expectedId = await deriveOrderId(key);
  const expectedErase = await fingerprint(await deriveErasePassword(key));

  const fromMemo = await inspectAccessKey(`  ${memo}\nReply-To: utest1...  `);
  assert.equal(fromMemo.source, 'memo');
  assert.equal(fromMemo.memoBytes, 50);
  assert.equal(fromMemo.orderId, expectedId);
  assert.equal(fromMemo.eraseHash, expectedErase);

  const realUa = encodeUnifiedAddress('utest', [{ typecode: 0x03, bytes: new Uint8Array(43).fill(0x19) }]);
  const validUri = buildPaymentUri({
    address: realUa,
    zatoshis: 160_000n,
    memo,
    network: 'test',
  });
  const fromValidUri = await inspectAccessKey(validUri);
  assert.equal(fromValidUri.uri.addressInfo.status, 'ok');
  assert.deepEqual(fromValidUri.uri.addressInfo.receivers, ['orchard']);

  const uri = buildPaymentUri({
    address: `utest1${'q'.repeat(100)}`,
    zatoshis: 160_000n,
    memo,
    network: 'test',
  });
  const fromUri = await inspectAccessKey(uri);
  assert.equal(fromUri.source, 'uri');
  assert.equal(fromUri.orderId, expectedId);
  assert.equal(fromUri.eraseHash, expectedErase);
  assert.equal(fromUri.uri.network, 'test');
  assert.equal(fromUri.uri.zatoshis, 160_000n);
  assert.equal(fromUri.uri.addressInfo.status, 'bad_checksum');

  const fromNote = extractAccessKey(`Wallet receipt:\n${memo}\nPaid`);
  assert.deepEqual(fromNote.key, key);

  for (const bad of ['', 'hello', 'SYBYR1 short', 'zcash:utest1qq?amount=1']) {
    assert.equal(extractAccessKey(bad), null, bad);
    assert.equal(await inspectAccessKey(bad), null, bad);
  }
});

test('buildReceiptJson produces structured proof metadata and omits keys, memos, addresses and raw PII', () => {
  const receipt = buildReceiptJson({
    order: {
      id: 'order123',
      key: 'SUPER_SECRET_ORDER_KEY_BASE64',
      address: 'utest1secretshopaddress',
      network: 'test',
      demoPaid: true,
      block: 4764328,
      txids: ['a'.repeat(64), 'bad-txid'],
      sealedAt: 1_766_000_000_000,
      times: { created: 1_766_000_001_000, paid: 1_766_000_050_000 },
      entries: [
        { kind: 'ИМЯ', token: '[ИМЯ_1]', value: 'Иванов Иван' },
        { kind: 'ИИН', token: '[ИИН_1]', value: '990101300123' },
      ],
    },
    review: {
      model: 'claude-sonnet',
      costCents: 2.5,
      summary: 'Секретный текст договора',
      findings: [],
    },
    info: { network: 'test', tenge: 500, priceCents: 108 },
  });
  const text = JSON.stringify(receipt);
  assert.equal(receipt.schema, 'sybyr.receipt.v1');
  assert.deepEqual(receipt.txids, ['a'.repeat(64)]);
  assert.deepEqual(receipt.redaction, { hiddenCount: 2, hiddenKinds: { ИМЯ: 1, ИИН: 1 } });
  assert.equal(receipt.guarantees[1].verifiedBy, 'demo_server');
  for (const secret of ['SUPER_SECRET_ORDER_KEY_BASE64', 'utest1secretshopaddress', 'Иванов', '990101300123', 'Секретный текст']) {
    assert.equal(text.includes(secret), false, `must not leak ${secret}`);
  }
});
