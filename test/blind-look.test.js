// Six more invented contracts written on December 20, after every earlier rule change: two Russian,
// two Kazakh, two English (a microloan, a car on installments, a gym, a room, a paid internship,
// translation work). Their trap and fair lists were committed before the first run. Three ("work")
// were used for changes: before 9 of 12 traps, after 12 of 12, no false alarm either time. The other
// three ("held") were run once after those changes and gave 10 of 12 traps and 0 of 12 false
// alarms, the same as the rules before the changes. That is the unseen number. The two misses were
// fixed afterwards (training costs and a fine for leaving within two years in Kazakh, payment
// withheld after acceptance in English), so the held three are known contracts now: 12 of 12.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { quickCheck } from '../src/shared/quick-check.js';
import { redact } from '../src/shared/redact.js';

const folder = new URL('./fixtures/blind-look/', import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), 'utf8');
const contracts = readdirSync(folder)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(read(name)))
  .map((expected) => ({ ...expected, text: read(expected.file) }));

const plain = (text) => text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').replace(/^[\d. ]+/, '').trim();

function score(set) {
  let traps = 0;
  let found = 0;
  const falseAlarms = [];
  for (const contract of contracts.filter((item) => item.set === set)) {
    const quotes = quickCheck(contract.text, { maxPerRule: 99 }).map((hit) => plain(hit.quote));
    const flagged = (line) => quotes.some((quote) => line.includes(quote) || quote.includes(line));
    traps += contract.traps.length;
    found += contract.traps.map((item) => plain(item.line)).filter(flagged).length;
    falseAlarms.push(...contract.fair.map((item) => plain(item.line)).filter(flagged).map((line) => `${contract.file}: ${line}`));
  }
  return { traps, found, falseAlarms };
}

test('six invented contracts, four traps and four fair look-alikes each', () => {
  assert.equal(contracts.length, 6);
  for (const lang of ['ru', 'kk', 'en']) assert.equal(contracts.filter((item) => item.lang === lang).length, 2, lang);
  for (const set of ['work', 'held']) assert.equal(contracts.filter((item) => item.set === set).length, 3, set);
  for (const contract of contracts) {
    assert.equal(contract.traps.length, 4, contract.file);
    assert.equal(contract.fair.length, 4, contract.file);
    for (const item of [...contract.traps, ...contract.fair]) assert.ok(contract.text.includes(item.line), item.line);
  }
});

test('the three work contracts: 12 of 12 traps, no fair clause flagged', () => {
  const { traps, found, falseAlarms } = score('work');
  assert.equal(traps, 12);
  assert.equal(found, 12);
  assert.deepEqual(falseAlarms, []);
});

test('the three held contracts, measured once at 10 of 12 and repaired since: 12 of 12, no fair clause flagged', () => {
  const { traps, found, falseAlarms } = score('held');
  assert.equal(traps, 12);
  assert.equal(found, 12);
  assert.deepEqual(falseAlarms, []);
});

test('every listed personal value in the six contracts is hidden', () => {
  for (const contract of contracts) {
    const { text } = redact(contract.text);
    for (const value of contract.pii) assert.ok(!text.includes(value), `${contract.file}: ${value}`);
  }
});

const ids = (text) => quickCheck(text).map((hit) => hit.id);

test('a steep fee for a short loan extension is flagged, a free extension is not', () => {
  assert.ok(ids('За продление срока займа на 7 дней Заемщик платит комиссию 20% от суммы займа.').length > 0);
  assert.deepEqual(ids('Заемщик может продлить срок займа на 7 дней без комиссии.'), []);
});

test('money paid kept on termination is flagged in Kazakh, a refund of unused months is not', () => {
  assert.ok(ids('Шарт бұзылған жағдайда Сатып алушы төлеген сомалар қайтарылмайды.').length > 0);
  assert.deepEqual(ids('Шарт бұзылған жағдайда пайдаланылмаған айлар үшін төленген сома 10 күн ішінде қайтарылады.'), []);
});

test('a one-sided change of opening hours and classes is flagged, a change with notice and a way out is not', () => {
  assert.ok(ids('The Club may change its opening hours and list of classes at its sole discretion without notice.').length > 0);
  assert.deepEqual(ids('The Club may change its opening hours with 30 days written notice, and the Member may then cancel with a refund of unused months.'), []);
});

test('training costs and a fine for leaving early are flagged in Kazakh, a waiver is not', () => {
  assert.ok(ids('Тағылымдамашы оқыту шығындарын және 500 000 теңге айыппұлды төлейді, егер ол 2 жылдың ішінде жұмыстан шықса.').includes('exit_penalty'));
  assert.deepEqual(ids('Егер қызметкер 2 жылдың ішінде жұмыстан шықса, оқыту шығындары өтелмейді және айыппұл салынбайды.'), []);
  assert.deepEqual(ids('If the employee leaves within 2 years, no penalty applies and training costs are waived.'), []);
});

test('payment withheld after the work is accepted is flagged, corrections after acceptance are not', () => {
  assert.ok(ids('If the Client does not reject the translation within 2 days, it is deemed accepted, and the Client may still withhold payment.').includes('unpaid_rejection'));
  assert.ok(ids('Работа считается принятой, но Заказчик все равно вправе не оплачивать ее.').includes('unpaid_rejection'));
  assert.deepEqual(ids('The work is deemed accepted after 5 days, and the Client still pays within 10 days of acceptance.'), []);
  assert.deepEqual(ids('Once accepted, the Client may still request small corrections free of charge within 7 days.'), []);
});
