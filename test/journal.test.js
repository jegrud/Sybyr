import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildJournalEvents, formatBlock, formatClock, validTxids } from '../src/shared/journal.js';

test('formatBlock formats positive integer heights and rejects null or invalid values', () => {
  assert.equal(formatBlock(4_764_268), '4\u00a0764\u00a0268');
  assert.equal(formatBlock(500), '500');
  assert.equal(formatBlock(null), null);
  assert.equal(formatBlock(undefined), null);
  assert.equal(formatBlock(0), null);
  assert.equal(formatBlock(-5), null);
  assert.equal(formatBlock(12.5), null);
  assert.equal(formatBlock('4764268'), null);
});

test('formatClock formats finite positive timestamps as HH:MM:SS and rejects missing values', () => {
  const sample = new Date(2026, 11, 20, 14, 2, 7).getTime();
  assert.equal(formatClock(sample), '14:02:07');
  assert.equal(formatClock(null), null);
  assert.equal(formatClock(undefined), null);
  assert.equal(formatClock(0), null);
  assert.equal(formatClock(-1000), null);
  assert.equal(formatClock(Number.NaN), null);
  assert.equal(formatClock(Number.POSITIVE_INFINITY), null);
  assert.equal(formatClock(1e20), null);
  assert.equal(formatClock(8.64e15 + 1), null);
});

test('buildJournalEvents survives backwards clocks, missing/corrupt times, and block reorgs', () => {
  const t1 = new Date(2026, 11, 20, 14, 10, 0).getTime();
  const t2 = new Date(2026, 11, 20, 14, 5, 0).getTime(); // Clock jumped backwards 5 min.
  const t3 = new Date(2026, 11, 20, 14, 2, 0).getTime();

  // Order without times or malformed times produces no fake milestones.
  assert.deepEqual(buildJournalEvents({ times: null, block: 4_764_300 }), []);
  assert.deepEqual(buildJournalEvents({ times: 'bad', block: 4_764_300 }), []);
  assert.deepEqual(buildJournalEvents({ times: { created: 1e20, paid: -5 } }), []);

  // Backwards timestamps keep causal milestone order and valid formatted clocks.
  const skewed = buildJournalEvents({
    times: { created: t1, seen: t2, paid: t3 },
    block: 4_764_298,
    network: 'test',
  });
  assert.deepEqual(skewed.map((e) => e.kind), ['created', 'seen', 'paid']);
  assert.equal(formatClock(skewed[0].time), '14:10:00');
  assert.equal(formatClock(skewed[1].time), '14:05:00');
  assert.equal(formatClock(skewed[2].time), '14:02:00');
  assert.equal(skewed[2].block, 4_764_298);
});

test('buildJournalEvents never invents missing milestones or invalid txids or mainnet links', () => {
  assert.deepEqual(buildJournalEvents({}), []);

  const t1 = new Date(2026, 11, 20, 14, 2, 7).getTime();
  const t2 = new Date(2026, 11, 20, 14, 2, 31).getTime();
  const t3 = new Date(2026, 11, 20, 14, 3, 20).getTime();
  const t4 = new Date(2026, 11, 20, 14, 3, 38).getTime();
  const tx = 'a'.repeat(64);

  // Only created + seen so far: no paid, no answered, no block.
  const partial = buildJournalEvents({ times: { created: t1, seen: t2 }, block: null, txids: [tx], network: 'test' });
  assert.deepEqual(partial.map((e) => e.kind), ['created', 'seen']);

  // Full order on testnet: includes block and valid txid only.
  const full = buildJournalEvents({
    times: { created: t1, seen: t2, paid: t3, answered: t4 },
    block: 4_764_268,
    txids: [tx, 'not-a-txid'],
    network: 'test',
  });
  assert.deepEqual(full.map((e) => e.kind), ['created', 'seen', 'paid', 'answered']);
  assert.equal(full[2].block, 4_764_268);
  assert.deepEqual(full[2].txids, [tx]);

  // On mainnet, testnet explorer links are omitted.
  const main = buildJournalEvents({
    times: { created: t1, paid: t3 },
    block: 3_000_000,
    txids: [tx],
    network: 'main',
  });
  assert.deepEqual(main[1].txids, []);

  // Falls back to sealedAt only when server times.created has not arrived yet.
  const localOnly = buildJournalEvents({ sealedAt: t1 });
  assert.deepEqual(localOnly, [{ kind: 'created', time: t1, block: null, txids: [] }]);
  assert.deepEqual(validTxids([tx, 'bad', 42]), [tx]);
});
