// Phrases from the second review (December 19, 2026) whose personal data stays
// readable after redact(). Each one is a test of its own, so the count of
// failures is the count of phrases still leaking. Every person, number and
// address is invented. Fix the rules, not this file.
//
// The review ran 30 phrases; the 20 that were hidden in full are not here.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

const LEAKING = [
  // Russian
  ['Проживающий: г. Шымкент, мкр Нурсат, дом 15, кв 48', ['кв 48']],
  ['Свидетельство о рождении ребёнка № I-АЛ 0457812', ['0457812']],
  ['Арендатор, Иванова-Петрова Анна-Мария, обязуется', ['Иванова-Петрова', 'Анна-Мария']],
  ['Адрес регистрации: Алматинская обл., Карасайский р-н, с. Каскелен, ул. Абылай хана 12', ['Каскелен']],
  ['Деньги перечислить на карту Kaspi 4400430112345678 на имя Сауле М.', ['Сауле']],
  // Kazakh
  ['Тұратын жері: Ақтөбе облысы, Хромтау ауданы, Абай ауылы, 7-үй', ['Хромтау', '7-үй']],
  // English
  ['Date of birth: 3rd of May 1998', ['May 1998']],
  ['Emergency contact — Greta Lindqvist, greta.l@proton.me', ['Greta', 'Lindqvist']],
  ["Driver's licence number: AB1234567", ['AB1234567']],
  ['IBAN: GB29 NWBK 6016 1331 9268 19', ['GB29', '9268']],
];

for (const [phrase, values] of LEAKING) {
  test(`hidden: ${phrase}`, () => {
    const { text, entries } = redact(phrase);
    for (const value of values) assert.ok(!text.includes(value), `${value} is readable in: ${text}`);
    assert.equal(restore(text, entries), phrase);
  });
}
