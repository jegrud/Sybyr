import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { compareVersions, diffWords, MAX_DIFF_CHARS } from '../src/shared/diff.js';

const RENTAL_RU = readFileSync(new URL('../samples/rental-ru.txt', import.meta.url), 'utf8').trim();

test('renumbering clauses and reflowing PDF line breaks produces zero false diffs and preserves all traps', () => {
  const v1 = [
    'ДОГОВОР АРЕНДЫ',
    '1.1. Арендатор оплачивает аренду',
    'до 5 числа каждого месяца.',
    '1.2. Депозит возвращается в течение 7 рабочих дней после выезда.',
    '2.1. Передача квартиры оформляется актом.',
  ].join('\n');

  const v2 = [
    'ДОГОВОР АРЕНДЫ',
    '3.4. Арендатор оплачивает аренду до 5 числа каждого месяца.',
    '4.1) Депозит возвращается в течение 7 рабочих дней после выезда.',
    'Пункт 5. Передача квартиры оформляется актом.',
  ].join('\n');

  const res = compareVersions(v1, v2);
  assert.equal(res.identical, true);
  assert.equal(res.clauses.changed.length, 0);
  assert.equal(res.clauses.added.length, 0);
  assert.equal(res.clauses.removed.length, 0);

  // Heavy arbitrary mid-sentence PDF line wraps on the full sample contract keep every trap and report identical.
  const wrapped = RENTAL_RU.replace(/ (?=\S{6,})/g, (m, i) => (i % 7 === 0 ? '\n' : m));
  const wrapRes = compareVersions(RENTAL_RU, wrapped);
  assert.equal(wrapRes.identical, true);
  assert.equal(wrapRes.traps.gone.length, 0);
  assert.equal(wrapRes.traps.stayed.length, 7);
});

test('detects removed, stayed, and newly snuck-in traps, attaches replacement text, and catches sneaky edits', () => {
  const revised = RENTAL_RU
    .replace(
      'Депозит не возвращается ни при каких обстоятельствах.',
      'Депозит возвращается в течение 5 рабочих дней за вычетом подтверждённого ущерба.',
    )
    .replace(
      'Арендодатель вправе изменить размер арендной платы в любое время, уведомив Арендатора за 1 день.',
      'Арендная плата может изменяться только по письменному соглашению обеих сторон.',
    )
    + '\n5.2. Арендодатель вправе удерживать паспорт и удостоверение личности Арендатора до полного расчёта.';

  const res = compareVersions(RENTAL_RU, revised);
  assert.equal(res.identical, false);

  const goneIds = res.traps.gone.map((x) => x.id);
  const appearedIds = res.traps.appeared.map((x) => x.id);
  const stayedIds = res.traps.stayed.map((x) => x.id);

  assert.ok(goneIds.includes('non_refundable'), `expected non_refundable gone, got ${goneIds}`);
  assert.ok(goneIds.includes('unilateral_price'), `expected unilateral_price gone, got ${goneIds}`);
  assert.ok(appearedIds.includes('withhold_documents'), `expected withhold_documents appeared, got ${appearedIds}`);
  assert.ok(stayedIds.includes('entry_without_notice'), 'unfixed trap must stay listed');

  // Every "no longer flagged" trap carries the replacement clause standing in its place now.
  const depositGone = res.traps.gone.find((x) => x.id === 'non_refundable');
  assert.ok(depositGone.replacement?.includes('возвращается в течение 5 рабочих дней'));
  assert.ok(res.clauses.changed.length >= 2, 'fixed clauses shown as changed');
  assert.ok(res.clauses.added.some((line) => line.includes('удерживать паспорт')), 'snuck-in clause shown as added');

  // Worsening termination notice ("за 3 дня" -> "за 1 день") MUST surface in appeared (new or changed), not gone!
  const worseNotice = compareVersions(RENTAL_RU, RENTAL_RU.replace('за 3 дня', 'за 1 день'));
  assert.equal(worseNotice.traps.gone.length, 0);
  assert.equal(worseNotice.traps.appeared.length, 1);
  assert.equal(worseNotice.traps.appeared[0].id, 'short_termination');
  assert.equal(worseNotice.traps.stayed.length, 6);

  // Homoglyph attack (Latin 'e' inside Cyrillic 'Дeпозит') keeps the trap flagged AND warns about mixed alphabets!
  const spoofed = compareVersions(RENTAL_RU, RENTAL_RU.replace('Депозит', 'Дeпозит'));
  assert.equal(spoofed.traps.gone.length, 0);
  assert.equal(spoofed.traps.stayed.length, 7);
  assert.ok(spoofed.mixedAlphabet.includes('Дeпозит'));
  assert.equal(spoofed.identical, false);

  // Word-level diff highlights removed and added words accurately.
  const parts = diffWords('депозит не возвращается', 'депозит возвращается в срок');
  assert.ok(parts.some((p) => p.kind === 'removed' && p.text.includes('не')));
  assert.ok(parts.some((p) => p.kind === 'added' && p.text.includes('в срок')));
});

test('handles 60,000-char contracts under 1s, catches edits past 1,500 clauses, and flags >120 KB truncation honestly', () => {
  const unit = RENTAL_RU;
  const oldBig = Array.from({ length: Math.ceil(60_000 / unit.length) }, (_, i) => `Раздел ${i + 1}.\n${unit}`)
    .join('\n\n')
    .slice(0, 60_000);
  const newBig = oldBig
    .replace('пеня 5% от месячной платы', 'пеня 0.1% от месячной платы')
    .replace('за 3 дня', 'за 30 дней')
    + '\n99. Добавленный пункт о проверке счётчиков раз в месяц.';

  const started = performance.now();
  const res = compareVersions(oldBig, newBig);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 1_000, `60 KB diff took ${Math.round(elapsed)} ms (must be < 1000 ms)`);
  assert.equal(res.identical, false);
  assert.equal(res.truncated, false);
  assert.ok(res.clauses.changed.length >= 2);

  // Over 1,500 clauses with a new trap appended at clause 1,701 must NOT be silently dropped.
  const many = Array.from({ length: 1_700 }, (_, i) => `${i + 1}. Пункт номер ${i + 1} об оплате услуг сторон.`).join('\n');
  const tail = compareVersions(many, `${many}\n1701. Депозит не возвращается ни при каких обстоятельствах.`);
  assert.equal(tail.identical, false);
  assert.equal(tail.clauses.added.length, 1);
  assert.equal(tail.traps.appeared.length, 1);

  // Inputs beyond MAX_DIFF_CHARS are marked truncated and NEVER claim identical!
  const huge = 'а. '.repeat(40_500);
  assert.ok(huge.length > MAX_DIFF_CHARS);
  const beyond = compareVersions(huge, `${huge} Депозит не возвращается.`);
  assert.equal(beyond.truncated, true);
  assert.equal(beyond.comparedChars, MAX_DIFF_CHARS);
  assert.equal(beyond.identical, false);
});

test('a number that belongs to the sentence is a change, the number of a clause is not', () => {
  const different = [
    ['30 дней на возврат депозита', '90 дней на возврат депозита'],
    ['5 000 тенге штраф за опоздание', '9 000 тенге штраф за опоздание'],
    ['1.5 МРП за каждый день просрочки', '9.5 МРП за каждый день просрочки'],
    ['01.09.2026 начало срока аренды', '01.12.2026 начало срока аренды'],
    ['- 5 дней на выезд', '- 1 дней на выезд'],
    ['1.1. 10 дней на оплату', '1.1. 20 дней на оплату'],
    ['10 күн ішінде қайтарылады', '90 күн ішінде қайтарылады'],
    ['10 days to return the deposit', '90 days to return the deposit'],
  ];
  for (const [before, after] of different) {
    const res = compareVersions(before, after);
    assert.equal(res.identical, false, before);
    assert.ok(res.clauses.changed[0].parts.some(({ kind, text }) => kind === 'removed' && /\d/.test(text)), before);
  }
  const renumbered = [
    ['2.1. Плата вносится.', '3.4. Плата вносится.'],
    ['2.1 Плата вносится.', '2.2 Плата вносится.'],
    ['1) оплатить счёт', '2) оплатить счёт'],
    ['Раздел 2. Оплата', 'Раздел 3. Оплата'],
    ['2.1-тармақ. Төлем', '2.2-тармақ. Төлем'],
  ];
  for (const [before, after] of renumbered) assert.equal(compareVersions(before, after).identical, true, before);
});

test('the same contract copied with any line width has no changes, and one real change stays one', () => {
  const wrap = (text, width) =>
    text.split('\n').map((line) => {
      let out = '';
      let used = 0;
      for (const word of line.split(' ')) {
        const breaks = used > 0 && used + word.length > width;
        out += breaks ? `\n${word}` : `${used > 0 ? ' ' : ''}${word}`;
        used = (breaks ? 0 : used) + word.length + 1;
      }
      return out;
    }).join('\n');
  for (const language of ['ru', 'kk', 'en']) {
    const source = readFileSync(new URL(`../samples/rental-${language}.txt`, import.meta.url), 'utf8');
    for (let width = 30; width <= 110; width += 5) {
      const same = compareVersions(source, wrap(source, width));
      assert.equal(same.identical, true, `${language}, width ${width}`);
    }
  }
  const worse = compareVersions(RENTAL_RU, wrap(RENTAL_RU.replace('500 000', '900 000'), 55));
  assert.deepEqual([worse.clauses.changed.length, worse.clauses.added.length, worse.clauses.removed.length], [1, 0, 0]);
  assert.equal(worse.clauses.changed[0].marker, '2.2.');
});

test('a word written entirely in lookalike letters does not hide a trap', () => {
  const disguised = 'ДЕПОЗИТ HE ВОЗВРАЩАЕТСЯ НИ ПРИ КАКИХ ОБСТОЯТЕЛЬСТВАХ.'; // "HE" is Latin.
  const res = compareVersions(disguised.replace('HE', 'НЕ'), disguised);
  assert.deepEqual(res.traps.stayed.map(({ id }) => id), ['non_refundable']);
  assert.equal(res.identical, false);
});

test('a rewritten clause is shown whole, an edited one word by word', () => {
  const before = '2.3. Арендодатель вправе изменить размер арендной платы в любое время.';
  const rewritten = compareVersions(before, '2.3. Арендодатель вправе удерживать паспорт Арендатора до конца срока.');
  assert.deepEqual(rewritten.clauses.changed[0].parts.map(({ kind }) => kind), ['removed', 'same', 'added']);
  assert.ok(rewritten.clauses.changed[0].parts[0].text.startsWith('Арендодатель вправе изменить'));
  const edited = compareVersions(before, before.replace('в любое время', 'раз в год'));
  assert.ok(edited.clauses.changed[0].parts[0].text.startsWith('Арендодатель вправе изменить размер'));
  assert.equal(edited.clauses.changed[0].parts[0].kind, 'same');
});

test('invisible marks, majority-Latin Cyrillic words, mixed-case lookalikes, Greek letters, long sentences, and synonym rewrites cannot fool diff', () => {
  // Zero-width space around Latin 'e' still catches trap AND reports mixedAlphabet.
  const zw = compareVersions(RENTAL_RU, RENTAL_RU.replace('Депозит', 'Д\u200Be\u200Bпозит'));
  assert.equal(zw.traps.gone.length, 0);
  assert.ok(zw.mixedAlphabet.includes('Дeпозит'));

  // Left-to-right mark (U+200E) inside a Cyrillic word cannot hide a trap.
  const lrm = compareVersions(RENTAL_RU, RENTAL_RU.replace('Депозит', 'Де\u200Eпозит'));
  assert.equal(lrm.traps.gone.length, 0);

  // Majority-Latin Cyrillic word ("oднocтopoннe") still folds to Cyrillic inside a Russian sentence.
  const majLat = compareVersions(
    '1.1. Арендная плата может изменяться односторонне.',
    '1.1. Арендная плата может изменяться oднocтopoннe.',
  );
  assert.equal(majLat.traps.gone.length, 0);
  assert.deepEqual(majLat.traps.stayed.map(({ id }) => id), ['unilateral_price']);

  // Mixed-case Latin "He" and Greek lookalike letters ("Дεпοзит") both keep the trap and warn.
  const mixedHe = compareVersions(
    '2.2. Депозит не возвращается ни при каких обстоятельствах.',
    '2.2. Депозит He возвращается ни при каких обстоятельствах.',
  );
  assert.equal(mixedHe.traps.gone.length, 0);
  assert.ok(mixedHe.mixedAlphabet.includes('He'));

  const greek = compareVersions(
    '2.2. Депозит не возвращается ни при каких обстоятельствах.',
    '2.2. Д\u03B5п\u03BFзит не возвращается ни при каких обстоятельствах.',
  );
  assert.equal(greek.traps.gone.length, 0);
  assert.ok(greek.mixedAlphabet.includes('Д\u03B5п\u03BFзит'));

  // Trap buried past character 500 in a single comma-separated sentence is caught.
  const longPad = 'Арендатор обязуется бережно относиться к имуществу, оплачивать коммунальные услуги и поддерживать порядок, '.repeat(6);
  const longTrap = `2.2. ${longPad}при этом депозит не возвращается ни при каких обстоятельствах.`;
  assert.ok(longTrap.length > 600);
  const longRes = compareVersions('2.2. Депозит возвращается в течение 5 дней.', longTrap);
  assert.ok(longRes.traps.appeared.some(({ id }) => id === 'non_refundable'));

  // Complete synonym rewrite at the same clause number shows the new clause instead of claiming "removed".
  const oldClause = '1.1. Оплата до 5 числа.\n2.2. Депозит не возвращается ни при каких обстоятельствах.';
  const rewritten = '1.1. Оплата до 5 числа.\n2.2. Гарантийное обеспечение регулируется отдельным актом собственника.';
  const synRes = compareVersions(oldClause, rewritten);
  assert.equal(synRes.traps.gone.length, 1);
  assert.equal(synRes.traps.gone[0].replacement, '2.2. Гарантийное обеспечение регулируется отдельным актом собственника.');

  // Leading decimal amounts/rates with capitalised units are never stripped as clause numbers.
  for (const [beforeAmt, afterAmt] of [
    ['12.50 Тенге за кВт.', '92.50 Тенге за кВт.'],
    ['15.5 Процентов годовых.', '95.5 Процентов годовых.'],
    ['1.5 Года гарантии.', '9.5 Года гарантии.'],
    ['2.5 Months notice.', '9.5 Months notice.'],
  ]) {
    assert.equal(compareVersions(beforeAmt, afterAmt).identical, false, beforeAmt);
  }
});

test('multiple matches of the same rule are tracked individually so worsened or removed clauses never hide', () => {
  const v1 = [
    '4.1. Арендодатель вправе расторгнуть договор, уведомив за 30 дней.',
    '4.2. При задержке оплаты Арендатор обязан освободить квартиру за 24 часа.',
  ].join('\n');

  // Case 1: 4.1 worsens from 30 days to 1 day while 4.2 stays -> 4.1 MUST appear in appeared, 4.2 in stayed.
  const v2Both = [
    '4.1. Арендодатель вправе расторгнуть договор, уведомив за 1 день.',
    '4.2. При задержке оплаты Арендатор обязан освободить квартиру за 24 часа.',
  ].join('\n');
  const resBoth = compareVersions(v1, v2Both);
  assert.equal(resBoth.traps.appeared.length, 1);
  assert.ok(resBoth.traps.appeared[0].quote.includes('1 день'));
  assert.equal(resBoth.traps.stayed.length, 1);
  assert.ok(resBoth.traps.stayed[0].quote.includes('24 часа'));
  assert.equal(resBoth.traps.gone.length, 0);

  // Case 2: 4.1 worsens to 1 day AND 4.2 is removed -> 4.1 in appeared, 4.2 in gone.
  const v2Swap = '4.1. Арендодатель вправе расторгнуть договор, уведомив за 1 день.';
  const resSwap = compareVersions(v1, v2Swap);
  assert.equal(resSwap.traps.appeared.length, 1);
  assert.ok(resSwap.traps.appeared[0].quote.includes('1 день'));
  assert.equal(resSwap.traps.gone.length, 1);
  assert.ok(resSwap.traps.gone[0].quote.includes('24 часа'));
  assert.equal(resSwap.traps.stayed.length, 0);
});
