import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { buildLetter, languageOf } from '../public/letter.js';

const finding = (n) => ({ quote: `«Пункт ${n}»`, suggestion: ` Изменить пункт ${n}. ` });

test('a letter quotes every chosen clause with its suggestion, in all three languages', () => {
  const words = { ru: ['Здравствуйте', 'Предлагаю'], kk: ['Сәлеметсіз бе', 'Ұсынысым'], en: ['Hello', 'I suggest'] };
  for (const [language, expected] of Object.entries(words)) {
    const letter = buildLetter([finding(1), finding(2)], language);
    for (const word of [...expected, 'Пункт 1', 'Пункт 2', 'Изменить пункт 2.', '\n\n2. ']) {
      assert.ok(letter.includes(word), `${language}: ${word}`);
    }
    assert.ok(!letter.includes('««') && !letter.includes('“«'), 'one pair of quotation marks');
    assert.ok(!/\{\w+\}|undefined|\n{3}/.test(letter));
  }
});

test('without a chosen clause there is no letter, and twelve fit in one', () => {
  assert.equal(buildLetter([], 'ru'), '');
  const letter = buildLetter(Array.from({ length: 12 }, (_, i) => finding(i + 1)), 'ru');
  assert.equal(letter.match(/Предлагаю/g).length, 12);
});

test('the letter starts in the language of the contract', () => {
  assert.equal(languageOf('Депозит не возвращается'), 'ru');
  assert.equal(languageOf('Депозит ешқандай жағдайда қайтарылмайды'), 'kk');
  assert.equal(languageOf('The deposit is never returned'), 'en');
});

// The page shows these files as finished reviews, so they must fit the examples.
test('every saved example review quotes its own contract', () => {
  for (const language of ['ru', 'kk', 'en']) {
    const read = (name) => readFileSync(new URL(`../samples/${name}`, import.meta.url), 'utf8');
    const review = JSON.parse(read(`review-${language}.json`));
    assert.ok(review.isContract && review.findings.length >= 7, language);
    assert.equal(languageOf(review.summary), language);
    assert.equal(languageOf(review.findings.map(({ quote }) => quote).join(' ')), language);
    assert.ok(!/900101300123|Сергей|Sergey/.test(JSON.stringify(review)), 'personal data');
  }
});
