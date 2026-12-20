// Eight short invented texts with rare names, addresses and numbers, in Russian, Kazakh and
// English. What must be hidden and which contract words must stay was written and committed
// before the first run. Four texts ("work") were used for the changes: before 24 of 25 values
// hidden and 12 of 13 contract words kept, after 25 of 25 and 13 of 13. The other four ("held")
// were run once at the end: 28 of 28 and 14 of 14, the same as with the old rules. That run showed
// "Костанайская обл." hidden as a name; the fix came after it, so the held texts are no longer unseen.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { redact } from '../src/shared/redact.js';

const folder = new URL('./fixtures/redaction-second-look/', import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), 'utf8');
const texts = readdirSync(folder)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(read(name)))
  .map((expected) => ({ ...expected, text: read(expected.file) }));

test('eight texts, four to work on and four kept aside, in three languages', () => {
  assert.equal(texts.length, 8);
  assert.equal(texts.filter((item) => item.set === 'work').length, 4);
  assert.equal(texts.filter((item) => item.set === 'held').length, 4);
  for (const lang of ['ru', 'kk', 'en']) assert.ok(texts.some((item) => item.lang === lang), lang);
  for (const { text } of texts) for (const mail of text.match(/\S+@\S+/g) ?? []) assert.match(mail, /@example\.com,?$/);
});

for (const { file, pii, keep, text } of texts) {
  test(`${file}: every value hidden, every contract word kept`, () => {
    const { text: hidden } = redact(text);
    assert.deepEqual(pii.filter((value) => hidden.includes(value)), []);
    assert.deepEqual(keep.filter((words) => !hidden.includes(words)), []);
  });
}

test('the role in front of a name stays, and so does the same role later in the text', () => {
  const { text } = redact('Принимает на работу Работника Ыбыраеву Аяулым Ғалымжанқызы. Автомобиль Работника: Toyota Camry.');
  assert.ok(text.includes('Работника [ИМЯ_1].'), text);
  assert.ok(text.includes('Автомобиль Работника: Toyota Camry'), text);
  assert.equal(redact('Работник Петров Сергеевич обязуется.').text, 'Работник [ИМЯ_1] обязуется.');
});

test('a first name that holds "улы" is no patronymic, a real one still is', () => {
  assert.equal(redact('Работник Ыбыраева Аяулым обязуется.').entries.at(0)?.value, 'Ыбыраева Аяулым');
  assert.equal(redact('Жалға беруші Жолымбетов Ақберен Сыздықұлы келіседі.').entries.at(0)?.value, 'Жолымбетов Ақберен Сыздықұлы');
  assert.equal(redact('Арендатор Сейтова Аяулым Нұрланқызы обязуется.').entries.at(0)?.value, 'Сейтова Аяулым Нұрланқызы');
});

test('"Адрес Поручителя:" labels an address, "Поручитель:" still a name', () => {
  const { text } = redact('Адрес Поручителя: Костанайская обл., с. Затобольск, ул. Лермонтова, 3.');
  assert.ok(text.startsWith('Адрес Поручителя: Костанайская обл.'), text);
  assert.ok(!text.includes('Лермонтова, 3'), text);
  assert.equal(redact('Поручитель: Шпанагель Евлампия.').text, 'Поручитель: [ИМЯ_1].');
  assert.equal(redact('Подпись Поручителя: Шпанагель Е.А.').text, 'Подпись Поручителя: [ИМЯ_1]');
});

test('names stay fast to find on 60 000 characters', () => {
  for (const sample of ['Работник Петров Сергеевич Аяулым ', 'Адрес Поручителя: Костанайская обл. ', 'улыулыулы ']) {
    const text = sample.repeat(Math.ceil(60000 / sample.length)).slice(0, 60000);
    const started = performance.now();
    redact(text);
    assert.ok(performance.now() - started < 3000, `${Math.round(performance.now() - started)} ms`);
  }
});

test('the longest roles stay in front of a name too', () => {
  for (const role of ['Арендодатель', 'Работодатель', 'Займодатель', 'Ссудодатель', 'Поручитель', 'Арендатор']) {
    const { text } = redact(`${role} Айғаным Серікқызы подписала договор.`);
    assert.equal(text, `${role} [ИМЯ_1] подписала договор.`);
  }
});

test('a Kazakh flat or house number with a case ending is hidden with the street', () => {
  assert.equal(redact('Жалға алушы Ақтөбе қаласы, Батыс-2 ш.а., 14-үй, 7-пәтерде тұрады.').text, 'Жалға алушы Ақтөбе қаласы, [АДРЕС_1] тұрады.');
  assert.equal(redact('Пәтер Астана қ., Қабанбай батыр даңғылы, 48/2, 109-пәтерде орналасқан.').text, 'Пәтер Астана қ., [АДРЕС_1] орналасқан.');
  assert.equal(redact('Жалға алушы Абай көшесі, 10-үйде тұрады.').text, 'Жалға алушы [АДРЕС_1] тұрады.');
  // Words of the contract with the same endings stay.
  assert.equal(redact('Пәтерде 3 бөлме бар.').text, 'Пәтерде 3 бөлме бар.');
  assert.equal(redact('Шарттың 5-тармағында көрсетілген.').text, 'Шарттың 5-тармағында көрсетілген.');
});

test('a flat written before the house number is hidden with the street, a lone "Suite 200" is not', () => {
  assert.equal(redact('The Borrower lives at Unit 9C, 3 Saryarka Avenue, Astana.').text, 'The Borrower lives at [АДРЕС_1], Astana.');
  assert.equal(redact('Tenant lives at Apt 4, 12 Oak Street, Almaty.').text, 'Tenant lives at [АДРЕС_1], Almaty.');
  assert.equal(redact('Suite 200 of the business centre is shared.').text, 'Suite 200 of the business centre is shared.');
  assert.equal(redact('The Unit 3 price is fixed.').text, 'The Unit 3 price is fixed.');
});

test('a plate without a label and a name typed without capitals are hidden, amounts and duties stay', () => {
  for (const [text, gone] of [
    ['Машина 777 AAA 02 стоит во дворе.', '777 AAA 02'],
    ['Передаётся Toyota Camry 777AAA02 белого цвета.', '777AAA02'],
    ['Клиент: азамат ахметов, телефон ниже.', 'азамат ахметов'],
    ['Арендатор: иванов сергей петрович', 'иванов сергей петрович'],
  ]) {
    assert.ok(!redact(text).text.includes(gone), redact(text).text);
  }
  for (const text of [
    'Сумма 100KZT20 и 250USD10 в договоре.',
    'Цена 500 KZT 20 числа каждого месяца.',
    'Договор № 123ABC45 от 5 мая.',
    'Арендатор: обязуется платить вовремя.',
    'Исполнитель: оплата через 5 дней после приёмки.',
  ]) {
    assert.equal(redact(text).text, text);
  }
});
