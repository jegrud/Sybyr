import assert from 'node:assert/strict';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

// Every person, number and address here is invented.
const CONTRACT = `ДОГОВОР АРЕНДЫ КВАРТИРЫ № 15
г. Алматы, 1 сентября 2026 года

Иванов Сергей Петрович, ИИН 900101300123, удостоверение № 045123456, именуемый «Арендодатель»,
и Сериков Алмас Болатұлы, ИИН 020202 500456, именуемый «Арендатор», заключили договор.

1. Арендодатель передаёт квартиру по адресу: ул. Абая, д. 10, кв. 25.
2. Плата составляет 250 000 тенге в месяц, депозит 500 000 тенге.
3. Оплата на счёт KZ12 3456 7890 1234 5678 или карту 4400 1234 5678 9010.
4. При просрочке начисляется пеня 5% в день.
5. Контакты: +7 (701) 123-45-67, 8 777 765 43 21, owner@example.kz.

Подписи: Иванов С.П. / А. Б. Сериков`;

const PRIVATE_VALUES = [
  'Иванов', 'Сергей', 'Петрович', 'Сериков', 'Алмас', 'Болатұлы',
  '900101300123', '020202', '500456', '045123456', 'Абая', 'кв. 25',
  'KZ12', '5678', '4400', '9010', '123-45-67', '765 43 21', 'owner@example.kz',
];

test('personal data is gone and the terms of the contract stay', () => {
  const { text } = redact(CONTRACT);
  for (const value of PRIVATE_VALUES) assert.ok(!text.includes(value), `leaked: ${value}`);
  for (const kept of [
    'ДОГОВОР АРЕНДЫ КВАРТИРЫ № 15', '1 сентября 2026 года', '«Арендодатель»', '«Арендатор»',
    '250 000 тенге', '500 000 тенге', 'пеня 5% в день',
  ]) {
    assert.ok(text.includes(kept), `lost: ${kept}`);
  }
});

test('restoring gives back the original, character for character', () => {
  const { text, entries } = redact(CONTRACT);
  assert.equal(restore(text, entries), CONTRACT);
});

test('a repeated value keeps one placeholder', () => {
  const { text, entries } = redact('ИИН 900101300123, повторно ИИН 900101300123');
  assert.equal(text, 'ИИН [ИИН_1], повторно ИИН [ИИН_1]');
  assert.equal(entries.length, 1);
});

test('names in other grammatical cases and Kazakh addresses are found', () => {
  const samples = [
    'с Ивановой Анной Сергеевной',
    'Ивану Петровичу Смирнову',
    'Ахметова Айгүл Серікқызы',
    'мекенжайы: Абай көшесі, 10-үй, 5-пәтер',
    'мкр. Самал 2, дом 33, кв. 7',
    'пр. Н. Назарбаева, д. 12А',
  ];
  for (const sample of samples) {
    const { text, entries } = redact(sample);
    assert.equal(entries.length, 1, `${sample} -> ${text}`);
    assert.ok(!/\d{1,2}(?!\])/.test(text.replace(/_\d+\]/g, ']')), `${sample} -> ${text}`);
  }
});

test('ordinary contract wording is left alone', () => {
  const plain =
    'Арендодатель вправе расторгнуть Договор. Срок: 12 месяцев, сумма 1 250 000 тенге. ' +
    'Закон Республики Казахстан от 16.04.1997 № 94. Пункт 3.2 применяется к Сторонам.';
  assert.deepEqual(redact(plain), { text: plain, entries: [] });
});

test('the customer can hide words the patterns miss', () => {
  const { text, entries } = redact('ТОО «Ромашка» и Алмас, он же АЛМАС.', {
    extraTerms: ['Ромашка', 'Алмас', ' ', ''],
  });
  assert.equal(text, 'ТОО «[СКРЫТО_1]» и [СКРЫТО_2], он же [СКРЫТО_3].');
  assert.equal(restore(text, entries), 'ТОО «Ромашка» и Алмас, он же АЛМАС.');
});

test('regular expression characters in custom words are harmless', () => {
  assert.equal(redact('цена a+b (c)', { extraTerms: ['a+b'] }).text, 'цена [СКРЫТО_1] (c)');
});

test('a placeholder already written in the document is not overwritten', () => {
  const source = 'Шаблон [ИИН_1], ИИН 900101300123';
  const { text, entries } = redact(source);
  assert.equal(text, 'Шаблон [ИИН_1], ИИН [ИИН_2]');
  assert.equal(restore(text, entries), source);
});

test('placeholders the AI invents are left as they are', () => {
  assert.equal(restore('см. [ИМЯ_9]', []), 'см. [ИМЯ_9]');
});

test('a long document is processed quickly', () => {
  const started = performance.now();
  redact(CONTRACT.repeat(200));
  assert.ok(performance.now() - started < 2_000);
});

test('a value the customer wants to show is left in place', () => {
  const source = 'ИИН 900101300123, тел. +7 701 123 45 67';
  const { text } = redact(source, { keep: ['900101300123'] });
  assert.equal(text, 'ИИН 900101300123, тел. [ТЕЛЕФОН_1]');
});
