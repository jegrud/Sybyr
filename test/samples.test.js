import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

const sample = (name) => readFileSync(new URL(`../samples/${name}`, import.meta.url), 'utf8');

// The Kazakh example has the same people, numbers and 7 traps as rental-ru.txt.
test('the Kazakh example loses its 8 personal values and keeps its terms', () => {
  const source = sample('rental-kk.txt');
  const { text, entries } = redact(source);
  assert.deepEqual(entries.map((entry) => entry.value), [
    'Иванов Сергей Петрович', '900101300123', 'Сериков Алмас Болатұлы', '020202500456', '+7 701 123 45 67',
    'Абай көшесі, 10-үй, 25-пәтер', 'Иванов С.П.', 'Сериков А.Б.',
  ]);
  for (const term of [
    '«Жалға беруші»', '«Жалға алушы»', '250 000 теңге', '500 000 теңге', 'ешқандай жағдайда қайтарылмайды',
    '1 күн бұрын', '5% мөлшерінде', 'күрделі жөндеуді', 'ескертусіз кіруге', '3 күн бұрын', 'қалған мерзімнің барлығы',
  ]) {
    assert.ok(text.includes(term), `lost: ${term}`);
  }
  assert.equal(restore(text, entries), source);
});

test('the Kazakh and Russian examples carry the same numbers', () => {
  const numbers = (text) => text.match(/\d[\d ]*\d|\d/g).map((n) => n.replace(/ /g, ''));
  assert.deepEqual(numbers(sample('rental-kk.txt')).sort(), numbers(sample('rental-ru.txt')).sort());
});
