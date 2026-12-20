// Nine contracts by a teammate who had not read the rules. The lists of values and traps were
// fixed before the first run. That run found 107 of 115 values and 23 of 45 traps; the rules
// were repaired afterwards, so the numbers here only guard against getting worse again.
// All people are invented. Only the mail addresses were changed, to @example.com.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { redact } from '../src/shared/redact.js';
import { quickCheck } from '../src/shared/quick-check.js';

const folder = new URL('./fixtures/unseen-contracts/', import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), 'utf8');
const contracts = readdirSync(folder)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(read(name)))
  .map((expected) => ({ ...expected, text: read(expected.file) }));

const plain = (text) => text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').replace(/^[\d. ]+/, '').trim();
const lines = (list) => list.map((item) => plain(item.line ?? item));

test('every personal value of the nine contracts is hidden', () => {
  assert.equal(contracts.length, 9);
  assert.equal(contracts.flatMap((contract) => contract.pii).length, 115);
  for (const { file, pii, text } of contracts) {
    const { text: hidden } = redact(text);
    assert.deepEqual(pii.filter((value) => hidden.includes(value)), [], file);
  }
});

test('the free check finds at least 34 of the 45 traps and flags no fair clause', () => {
  let traps = 0;
  let found = 0;
  for (const contract of contracts) {
    const quotes = quickCheck(contract.text, { maxPerRule: 99 }).map((hit) => plain(hit.quote));
    const flagged = (line) => quotes.some((quote) => line.includes(quote) || quote.includes(line));
    const list = lines(contract.traps);
    traps += list.length;
    found += list.filter(flagged).length;
    assert.deepEqual(lines(contract.fair ?? contract.fairClauses ?? []).filter(flagged), [], contract.file);
  }
  assert.equal(traps, 45);
  assert.ok(found >= 34, `${found} of 45`);
});
