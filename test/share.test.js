import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { toBase64Url } from '../src/shared/envelope.js';
import {
  buildShareUrl,
  decodeShareFragment,
  encodeShareFragment,
  MAX_ENCODED_CHARS,
  MAX_SHARE_URL_CHARS,
  SHARE_PREFIX,
} from '../src/shared/share.js';

const SAMPLE_REVIEW = JSON.parse(readFileSync(new URL('../samples/review-ru.json', import.meta.url), 'utf8'));

test('real 7-finding rental review compresses well under Telegram 4096-char limit and round-trips cleanly', async () => {
  const fragment = await encodeShareFragment({
    review: SAMPLE_REVIEW,
    selectedIndexes: SAMPLE_REVIEW.findings.map((_, i) => i),
    formatText: (s) => s,
    language: 'ru',
    namesHidden: true,
  });
  assert.ok(fragment.startsWith(`${SHARE_PREFIX}z.`));
  const url = buildShareUrl('https://sybyr.onrender.com/?example=ru#old', fragment);
  assert.ok(url.startsWith('https://sybyr.onrender.com/#share=z.'), 'strips query and old hash');
  assert.ok(url.length < MAX_SHARE_URL_CHARS, `expected < ${MAX_SHARE_URL_CHARS}, got ${url.length}`);

  const decoded = await decodeShareFragment(fragment);
  assert.ok(decoded);
  assert.equal(decoded.language, 'ru');
  assert.equal(decoded.namesHidden, true);
  assert.equal(decoded.review.documentType, SAMPLE_REVIEW.documentType);
  assert.equal(decoded.review.findings.length, SAMPLE_REVIEW.findings.length);
  assert.deepEqual(decoded.review.missing, SAMPLE_REVIEW.missing);
});

test('selective disclosure includes only chosen findings, keeps names hidden by default, and omits order secrets', async () => {
  const reviewWithExtra = {
    ...SAMPLE_REVIEW,
    key: 'SECRET-ORDER-KEY-NEVER-SHARE',
    orderId: 'secret-id',
    memo: 'SYBYR1 SECRET',
    findings: [
      { severity: 'high', quote: 'Арендатор [ИМЯ_1] платит штраф', problem: 'Риск для [ИМЯ_1].', suggestion: 'Убрать.' },
      { severity: 'low', quote: 'Мелкий пункт', problem: 'Незначительно.', suggestion: 'Уточнить.' },
    ],
  };

  // Default: only finding 0 selected, names stay redacted.
  const redactedFrag = await encodeShareFragment({
    review: reviewWithExtra,
    selectedIndexes: [0],
    formatText: (s) => s.replace('[ИМЯ_1]', '[ИМЯ 1]'),
    language: 'ru',
    namesHidden: true,
    compress: false,
  });
  assert.ok(redactedFrag.startsWith(`${SHARE_PREFIX}u.`));
  assert.ok(!redactedFrag.includes('SECRET'));

  const decodedRedacted = await decodeShareFragment(redactedFrag);
  assert.equal(decodedRedacted.review.findings.length, 1);
  assert.equal(decodedRedacted.totalFindings, 2);
  assert.equal(decodedRedacted.review.findings[0].quote, 'Арендатор [ИМЯ 1] платит штраф');
  assert.equal(decodedRedacted.namesHidden, true);

  // With names explicitly opted in.
  const namedFrag = await encodeShareFragment({
    review: reviewWithExtra,
    selectedIndexes: [0],
    formatText: (s) => s.replace('[ИМЯ_1]', 'Сериков Алмас'),
    language: 'ru',
    namesHidden: false,
  });
  const decodedNamed = await decodeShareFragment(namedFrag);
  assert.equal(decodedNamed.namesHidden, false);
  assert.ok(decodedNamed.review.findings[0].quote.includes('Сериков Алмас'));
  assert.equal(JSON.stringify(decodedNamed).includes('SECRET'), false);
});

test('decompression bomb expanding past 32 KB is aborted and rejected', async () => {
  // 200 KB of repeated zeros compresses to < 250 bytes in deflate-raw.
  const bombBytes = new TextEncoder().encode(`{"v":1,"t":"A","m":"${'x'.repeat(200_000)}","f":[]}`);
  const stream = new Blob([bombBytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  assert.ok(compressed.byteLength < 600, 'compressed bomb is tiny');

  const hash = `${SHARE_PREFIX}z.${toBase64Url(compressed)}`;
  assert.equal(await decodeShareFragment(hash), null, 'must reject decompression bomb');
});

test('oversized, corrupt, and schema-invalid untrusted fragments return null', async () => {
  const wrap = (obj) => `${SHARE_PREFIX}u.${toBase64Url(new TextEncoder().encode(JSON.stringify(obj)))}`;

  assert.equal(await decodeShareFragment(''), null);
  assert.equal(await decodeShareFragment('#other=123'), null);
  assert.equal(await decodeShareFragment(`${SHARE_PREFIX}u.${'A'.repeat(MAX_ENCODED_CHARS + 1)}`), null);
  assert.equal(await decodeShareFragment(`${SHARE_PREFIX}x.abc`), null);
  assert.equal(await decodeShareFragment(`${SHARE_PREFIX}z.not_valid_deflate`), null);
  assert.equal(await decodeShareFragment(`${SHARE_PREFIX}u.${toBase64Url(new TextEncoder().encode('{bad json'))}`), null);
  assert.equal(await decodeShareFragment(wrap([])), null);
  assert.equal(await decodeShareFragment(wrap({ v: 2, t: 'A', m: 'B', f: [] })), null);
  assert.equal(await decodeShareFragment(wrap({ v: 1, t: '', m: 'B', f: [] })), null);
  assert.equal(
    await decodeShareFragment(wrap({ v: 1, t: 'A', m: 'B', f: [{ s: 'critical', q: 'q', p: 'p', a: 'a' }] })),
    null,
  );
  assert.equal(
    await decodeShareFragment(wrap({ v: 1, t: 'A', m: 'B', f: Array(13).fill({ s: 'low', q: 'q', p: 'p', a: 'a' }) })),
    null,
  );
  assert.equal(
    await decodeShareFragment(wrap({ v: 1, t: 'A', m: 'x'.repeat(2000), f: [] })),
    null,
  );
  assert.equal(
    await decodeShareFragment(wrap({ v: 1, t: 'A', m: 'B', f: [{ s: 'low', q: 'q', p: 'p', a: 'a' }], n: 0 })),
    null,
  );
  assert.equal(
    await decodeShareFragment(wrap({ v: 1, t: 'A', m: 'B', f: [], n: 13 })),
    null,
  );
});
