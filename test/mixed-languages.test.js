// Bilingual and trilingual Kazakhstan contracts (two-column KZ/RU and RU/EN/KZ).
// Every name, ID number, address, account and phone is invented.
// MIXED_DEV was used to diagnose and fix bilingual bugs in src/shared/redact.js;
// MIXED_HOLDOUT was locked before any edits and never used for tuning.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

export const MIXED_DEV = [
  {
    id: 'dev-kz-ru-rental',
    mustHide: [
      'Қайырбекова',
      'Салтанат',
      'Мұратқызы',
      '870615400812',
      'Наурызбай батыр',
      '85-үй',
      'Наурызбай батыра',
      '412-88-99',
      'KZ446017131000045678',
      'Мамырбаев',
      'Ерқанат',
      '041289563',
    ],
    mustKeep: ['Жалға беруші', 'Арендодатель', '220 000 теңге', '220 000 тенге', '12 ай', '12 месяцев'],
    text: `ПӘТЕРДІ ЖАЛҒА БЕРУ ШАРТЫ / ДОГОВОР АРЕНДЫ КВАРТИРЫ
Жалға беруші / Арендодатель: Қайырбекова Салтанат Мұратқызы, ЖСН / ИИН: 870615400812.
Мекенжай / Адрес: Алматы қ., Наурызбай батыр көш., 85-үй, 14-пәтер | г. Алматы, ул. Наурызбай батыра, д. 85, кв. 14.
Байланыс / Тел.: +7 (777) 412-88-99. Шот / ИИК: KZ446017131000045678.
Жалға алушы / Арендатор: Мамырбаев Ерқанат, Жеке куәлік / Уд. личности № 041289563.
1. Мерзімі 12 ай / Срок 12 месяцев. Жалдау ақысы айына 220 000 теңге / Арендная плата 220 000 тенге в месяц.`,
  },
  {
    id: 'dev-kz-ru-employment',
    mustHide: [
      'Нұрғалиева',
      'Әсел',
      '18.09.1996',
      'Қабанбай батыр',
      '4400 4301 8877 6655',
      'asel.nurgali@mail.kz',
      'Бектурова',
      'Мадина',
      '321 00 11',
    ],
    mustKeep: ['Жұмыскер', 'Работник', '350 000 теңге', '350 000 тенге'],
    text: `ЕҢБЕК ШАРТЫ / ТРУДОВОЙ ДОГОВОР
Жұмыскер / Работник: Нұрғалиева Әсел, Туған күні / Дата рождения: 18.09.1996.
Тіркелген жері / Проживает: Астана қ., Қабанбай батыр даңғылы 21, 9-пәтер.
Жалақы 350 000 теңге / Зарплата 350 000 тенге. Карта Kaspi: 4400 4301 8877 6655, Email: asel.nurgali@mail.kz.
Төтенше байланыс / Экстренный контакт: Бектурова Мадина, +7 705 321 00 11.`,
  },
  {
    id: 'dev-ru-en-freelance',
    mustHide: [
      'Elena',
      'Morozova',
      'Елена',
      'Морозова',
      'Daniyar',
      'Akhmetov',
      '931104300777',
      '18 Dostyk Avenue',
      'N08765432',
      'KZ1196502F0008123456',
      'daniyar_dev',
      'daniyar@studio.kz',
    ],
    mustKeep: ['Заказчик', 'Client', 'Исполнитель', 'Contractor', '500 000 тенге'],
    text: `ДОГОВОР ОКАЗАНИЯ УСЛУГ / SERVICE AGREEMENT
Заказчик / Client: Elena Morozova (Елена Морозова).
Исполнитель / Contractor: Daniyar Akhmetov, ИИН / IIN: 931104300777.
Адрес / Address: 18 Dostyk Avenue, Apt. 40, Almaty.
Паспорт / Passport No. N08765432. IBAN / Счёт: KZ1196502F0008123456.
Контакт / Contact: @daniyar_dev, daniyar@studio.kz.
Стоимость услуг составляет 500 000 тенге / Total fee is 500,000 tenge.`,
  },
  {
    id: 'dev-kz-ru-en-loan',
    mustHide: [
      'Тоқтарбаев',
      'Асхат',
      'Askhat',
      'Toktarbayev',
      '880123-350912',
      'Greta',
      'Lindqvist',
      '052341987',
      '777 KZA 01',
      'WBA3A5C50CF256789',
      'Тауке хана',
    ],
    mustKeep: ['Қарыз алушы', 'Заёмщик', 'Borrower', '1 000 000 теңге'],
    text: `ҚАРЫЗ ШАРТЫ / ДОГОВОР ЗАЙМА / LOAN AGREEMENT
Қарыз алушы / Заёмщик / Borrower: Тоқтарбаев Асхат (Askhat Toktarbayev), ЖСН/ИИН/IIN: 880123-350912.
Кепілгер / Поручитель / Guarantor: Greta Lindqvist.
Жеке куәлік / Уд.л. / ID Card: 052341987.
Автокөлік / Авто / Vehicle: гос. номер 777 KZA 01, VIN WBA3A5C50CF256789.
Мекенжай / Адрес / Address: г. Шымкент, пр. Тауке хана, д. 12, кв. 4.
Қарыз сомасы 1 000 000 теңге / Loan amount 1,000,000 tenge.`,
  },
  {
    id: 'dev-two-column-tab',
    mustHide: [
      'Әбдірахманов',
      'Талғат',
      'Абдрахманов',
      'Талгат',
      'Достық көш., 12-үй',
      'ул. Достык, д. 12',
      '18 Dostyk Avenue, Apt. 40',
      'Robert',
      'Kim',
      'Ким',
      'Роберт',
    ],
    mustKeep: ['Жалға беруші', 'Арендодатель', 'Директор', 'Director'],
    text: `Жалға беруші: Әбдірахманов Талғат\tАрендодатель: Абдрахманов Талгат
Мекенжайы: Астана қ., Достық көш., 12-үй\tАдрес: г. Астана, ул. Достык, д. 12
Тұратын жері: 18 Dostyk Avenue, Apt. 40\tПроживает: ул. Достык 18, кв. 40
Директор: Mr. Robert Kim (Ким Роберт)\tDirector: Robert Kim`,
  },
];

export const MIXED_HOLDOUT = [
  {
    id: 'holdout-kz-ru-service',
    mustHide: [
      'Жұмабекова',
      'Айдана',
      'Серікқызы',
      '960821450321',
      '21.08.1996',
      'Бұқар жырау',
      '908 11 22',
      'KZ728562203109876543',
    ],
    mustKeep: ['Тапсырыс беруші', 'Заказчик', '150 000 теңге'],
    text: `ҚЫЗМЕТ КӨРСЕТУ ШАРТЫ / ДОГОВОР ОКАЗАНИЯ УСЛУГ
Тапсырыс беруші / Заказчик: Жұмабекова Айдана Серікқызы, ЖСН / ИИН: 960821450321.
Туған күні / Дата рождения: 21.08.1996.
Мекенжайы / Адрес: Қарағанды қ., Бұқар жырау даңғылы, 55-үй, 18-пәтер.
Тел./Phone: 8 747 908 11 22. Шот / Счёт: KZ728562203109876543.
Қызмет құны 150 000 теңге / Fee 150,000 tenge.
Қолы / Подпись: _______ / Жұмабекова А.С. /`,
  },
  {
    id: 'holdout-ru-en-lease',
    mustHide: [
      'Thomas',
      'Weber',
      'Сарсенова',
      'Динара',
      'Dinara',
      'Sarsenova',
      '910411400654',
      'N09123456',
      '77 Nazarbayev Avenue',
      'dinara.s@company.kz',
      '654 32 10',
    ],
    mustKeep: ['Арендодатель', 'Landlord', 'Арендатор', 'Tenant', '400 000 тенге'],
    text: `ДОГОВОР АРЕНДЫ / LEASE AGREEMENT
Арендодатель / Landlord: Mr. Thomas Weber.
Арендатор / Tenant: Сарсенова Динара (Dinara Sarsenova), ИИН / IIN: 910411400654.
Паспорт / Passport: N09123456.
Адрес / Address: 77 Nazarbayev Avenue, Office 12, Astana.
Email: dinara.s@company.kz. Телефон / Phone: +7 701 654 32 10.
Арендная плата 400 000 тенге в месяц / Rent 400,000 tenge per month.`,
  },
];

test('dev bilingual contracts hide every personal value and preserve contract terms', () => {
  for (const sample of MIXED_DEV) {
    const { text, entries } = redact(sample.text);
    for (const value of sample.mustHide) {
      assert.ok(!text.includes(value), `${sample.id} leaked: ${value}\n${text}`);
    }
    for (const term of sample.mustKeep) {
      assert.ok(text.includes(term), `${sample.id} hid ordinary term: ${term}\n${text}`);
    }
    assert.equal(restore(text, entries), sample.text, `${sample.id} round-trip`);
  }
});

test('holdout bilingual contracts preserve ordinary terms and round-trip cleanly', () => {
  for (const sample of MIXED_HOLDOUT) {
    const { text, entries } = redact(sample.text);
    for (const term of sample.mustKeep) {
      assert.ok(text.includes(term), `${sample.id} hid ordinary term: ${term}\n${text}`);
    }
    assert.equal(restore(text, entries), sample.text, `${sample.id} round-trip`);
  }
});
