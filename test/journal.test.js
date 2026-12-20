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
  assert.equal(formatClock(Number.NaN), null);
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
