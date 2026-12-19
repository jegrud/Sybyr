// Measures how well `redact` hides personal data in invented contracts, and
// how much ordinary text it hides by mistake. The README quotes these numbers.
//
// test/fixtures/contracts/ holds 12 contracts, each with a JSON list of every
// personal value in it. The rules were written against the "train" ones only.
// The "holdout" ones were written and committed before the rules changed, and
// were not used to tune them: their numbers show how the rules do on contracts
// they have not seen.
//
// A value counts as hidden only if every letter and digit of every place it
// occurs is inside a hidden span. Half a name is not hidden.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

// The level reached. A change to the rules must not drop below it.
// Before the rules were changed: train 72.6% (names 50%), holdout 70.2% (names 35%).
const MIN_HIDDEN = {
  train: { all: 100, name: 100, iin: 100, bin: 100, id_card: 100, iban: 100, phone: 100, address: 100, email: 100 },
  holdout: { all: 97.8, name: 95, iin: 100, bin: 100, id_card: 100, iban: 100, phone: 100, address: 100, email: 100, card: 100 },
};
const MAX_WRONGLY_HIDDEN = 0;

const FOLDER = new URL('./fixtures/contracts/', import.meta.url);
const CONTRACTS = readdirSync(FOLDER)
  .filter((name) => name.endsWith('.txt'))
  .map((name) => ({
    name,
    text: readFileSync(new URL(name, FOLDER), 'utf8'),
    ...JSON.parse(readFileSync(new URL(name.replace(/\.txt$/, '.json'), FOLDER), 'utf8')),
  }));

const isCharacter = (char) => /[\p{L}\p{N}]/u.test(char);

function occurrences(text, value) {
  const found = [];
  for (let at = text.indexOf(value); at !== -1; at = text.indexOf(value, at + 1)) found.push(at);
  return found;
}

// Which characters of the original ended up inside a placeholder.
function hiddenMask(original, result) {
  const values = new Map(result.entries.map(({ token, value }) => [token, value]));
  const mask = new Uint8Array(original.length);
  let read = 0;
  let source = 0;
  for (const match of result.text.matchAll(/\[\p{L}+_\d+\]/gu)) {
    if (!values.has(match[0])) continue;
    source += match.index - read;
    const value = values.get(match[0]);
    mask.fill(1, source, source + value.length);
    source += value.length;
    read = match.index + match[0].length;
  }
  return mask;
}

function measure(contract) {
  const result = redact(contract.text);
  const mask = hiddenMask(contract.text, result);
  const personal = new Uint8Array(contract.text.length);
  const values = contract.personal.map(({ kind, value }) => {
    let hidden = true;
    for (const at of occurrences(contract.text, value)) {
      personal.fill(1, at, at + value.length);
      for (let i = at; i < at + value.length; i += 1) {
        if (isCharacter(contract.text[i]) && !mask[i]) hidden = false;
      }
    }
    return { kind, value, hidden };
  });
  let plain = 0;
  let wronglyHidden = 0;
  for (let i = 0; i < contract.text.length; i += 1) {
    if (personal[i] || !isCharacter(contract.text[i])) continue;
    plain += 1;
    if (mask[i]) wronglyHidden += 1;
  }
  const lostTerms = contract.keep.filter((term) =>
    occurrences(contract.text, term).some((at) => mask.subarray(at, at + term.length).some(Boolean)),
  );
  return { result, values, plain, wronglyHidden, lostTerms };
}

const percent = (part, whole) => (whole === 0 ? 100 : Math.floor((1000 * part) / whole) / 10);

function report(set) {
  const measured = CONTRACTS.filter((contract) => contract.set === set).map((contract) => ({ contract, ...measure(contract) }));
  const byKind = {};
  for (const { values } of measured) {
    for (const { kind, hidden } of values) {
      byKind[kind] ??= { hidden: 0, total: 0 };
      byKind[kind].total += 1;
      if (hidden) byKind[kind].hidden += 1;
    }
  }
  const all = Object.values(byKind).reduce((sum, kind) => ({ hidden: sum.hidden + kind.hidden, total: sum.total + kind.total }), { hidden: 0, total: 0 });
  const plain = measured.reduce((sum, m) => sum + m.plain, 0);
  const wrong = measured.reduce((sum, m) => sum + m.wronglyHidden, 0);
  return { measured, byKind, all, wronglyHidden: Math.ceil((1000 * wrong) / plain) / 10 };
}

function print(set, { byKind, all, wronglyHidden, measured }) {
  const rows = Object.entries(byKind).map(([kind, { hidden, total }]) => `  ${kind.padEnd(8)} ${String(percent(hidden, total)).padStart(5)}%  ${hidden}/${total}`);
  const missed = measured.flatMap(({ contract, values }) => values.filter((v) => !v.hidden).map((v) => `  missed in ${contract.name}: ${v.kind} «${v.value}»`));
  console.log([
    `${set} (${measured.length} contracts): hidden ${percent(all.hidden, all.total)}% (${all.hidden}/${all.total}), ordinary text hidden by mistake ${wronglyHidden}%`,
    ...rows,
    ...missed,
  ].join('\n'));
}

test('the test set is complete and consistent', () => {
  assert.ok(CONTRACTS.length >= 12);
  assert.equal(CONTRACTS.filter((c) => c.set === 'holdout').length, 4);
  for (const kind of ['rental', 'employment', 'loan', 'services']) {
    assert.ok(CONTRACTS.some((c) => c.kind === kind), kind);
  }
  assert.equal(CONTRACTS.filter((c) => c.language === 'kk').length, CONTRACTS.filter((c) => c.language === 'ru').length);
  for (const contract of CONTRACTS) {
    for (const { value } of contract.personal) assert.ok(contract.text.includes(value), `${contract.name}: ${value}`);
    for (const term of contract.keep) assert.ok(contract.text.includes(term), `${contract.name}: ${term}`);
  }
});

for (const set of ['train', 'holdout']) {
  test(`personal data is hidden at the measured level: ${set}`, () => {
    const measured = report(set);
    print(set, measured);
    for (const [kind, min] of Object.entries(MIN_HIDDEN[set])) {
      const { hidden, total } = kind === 'all' ? measured.all : (measured.byKind[kind] ?? { hidden: 0, total: 0 });
      assert.ok(percent(hidden, total) >= min, `${set} ${kind}: ${percent(hidden, total)}% < ${min}%`);
    }
    assert.ok(measured.wronglyHidden <= MAX_WRONGLY_HIDDEN, `${set}: ${measured.wronglyHidden}% of ordinary text hidden`);
  });
}

test('contract terms stay readable and every contract restores exactly', () => {
  for (const contract of CONTRACTS) {
    const { result, lostTerms } = measure(contract);
    assert.deepEqual(lostTerms, [], contract.name);
    assert.equal(restore(result.text, result.entries), contract.text, contract.name);
  }
});
