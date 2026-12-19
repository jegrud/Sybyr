// Short phrases, each with the values that must disappear. The first list comes
// from a review of the project that found them all readable. The rules were
// written with these phrases in view, so they guard against going back and say
// nothing about unseen contracts: for that see redaction-quality.test.js.
// Every person, number and address is invented.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { redact, restore } from '../src/shared/redact.js';

const FROM_THE_REVIEW = [
  ['Арендатор: Зарема Тлеубердиева, проживает в г. Астана.', ['Зарема', 'Тлеубердиева']],
  ['ИИН арендатора: 980312-450123.', ['980312', '450123']],
  ['ИИН 980 312 450 123', ['980', '450']],
  ['ИИН 9 8 0 3 1 2 4 5 0 1 2 3', ['9 8', '2 3']],
  ['Дата рождения: 14.03.1999, место рождения: г. Караганда.', ['14.03.1999']],
  ['Проживает по адресу: г. Астана, Сарыарка 5-12.', ['Сарыарка', '5-12']],
  ['Расчётный счёт 40817810099910004312 в АО «Сбербанк».', ['40817810099910004312']],
  ['Телефон: 7 701 234 56 78, WhatsApp +998 90 123 45 67, Telegram @zarema_t.', ['701', '998', '123 45', 'zarema']],
  ['Тұрғылықты мекенжайы: Астана қ., Кенесары көш., 40-үй, 12-пәтер.', ['Кенесары', '40', '12']],
  ['Жалға алушының жеке куәлігі: 045678912, ІІМ берген.', ['045678912']],
  ['Жалға беруші Нұрсәуле Есімхан мен Жалға алушы…', ['Нұрсәуле', 'Есімхан']],
  ['Tenant: John Smith, residing at 15 Baker St, Almaty.', ['John', 'Smith', 'Baker']],
  ['Signed: Peter Brown / Erlan Seitkali', ['Peter', 'Brown', 'Erlan', 'Seitkali']],
  ['Удостоверение личности: 045678912', ['045678912']],
  ['Паспорт РФ серия 4512 № 345678', ['4512', '345678']],
  ['Туған күні: 1999 жылғы 14 наурыз', ['1999', '14 наурыз']],
  ['Жұмыскердің мекенжайы: Алматы қ., Самал-2 шағын ауданы, 58-үй', ['Самал', '58']],
  ['займщик ТЛЕУБЕРДИЕВА ЗАРЕМА', ['ТЛЕУБЕРДИЕВА', 'ЗАРЕМА']],
];

const MORE = [
  ['Заказчик: Бибисара Кожагулова, тел. 8(702)555-44-33',['Бибисара','Кожагулова','555']],
  ['Исполнитель — Кожамкулов Тайир, ИИН 01 02 03 500 678',['Кожамкулов','Тайир','500 678']],
  ['Поручитель Мұхтарбек Сейітжан міндеттенеді',['Мұхтарбек','Сейітжан']],
  ['Жұмыс беруші: Гүлбаршын Оспанқызы',['Гүлбаршын','Оспанқызы']],
  ['Подпись: _____________ / Кожагулова Б. /',['Кожагулова']],
  ['Подпись ________ Радмила Штольц',['Радмила','Штольц']],
  ['Ф.И.О.: Кунанбаев Ерсайын',['Кунанбаев','Ерсайын']],
  ['РАБОТНИК: КОЖАГУЛОВА БИБИСАРА',['КОЖАГУЛОВА','БИБИСАРА']],
  ['гражданка Кожагулова Бибисара, 12.05.1988 г.р.',['Кожагулова','Бибисара','12.05.1988']],
  ['родился 3 марта 1990 года в г. Семей',['3 марта 1990']],
  ['Адрес регистрации: 050000, г. Алматы, мкр. Аксай-4, 17, кв. 88',['Аксай','17','88']],
  ['Адрес: Алматинская обл., Карасайский р-н, с. Абай, Жамбыла 12',['Жамбыла 12','Карасайский']],
  ['Мекенжайы: Шымкент қаласы, Тауке хан даңғылы 45, 3-пәтер',['Тауке хан','45','3-пәтер']],
  ['счёт № 4081 7810 0999 1000 4312',['4312','0999']],
  ['Мой номер +44 20 7946 0958 и +49 30 901820',['7946','901820']],
  ['Instagram: @bibi.kz',['bibi']],
  ['куәлік нөмірі 034567812 берілген',['034567812']],
  ['уд. л. № 034567812 выдано МВД РК',['034567812']],
  ['автомобиль Toyota Camry, гос. номер 123 ABC 02, VIN JTNB11HK103456789',['123 ABC 02','JTNB11HK103456789']],
  ['Landlord: Margaret Hill, phone (727) 250-11-22',['Margaret','Hill','250-11-22']],
  ['This agreement is made by Oliver Stone and Aigerim Bolat.',['Oliver','Stone','Aigerim','Bolat']],
  ['Borrower, born 14 March 1999, passport AB1234567',['14 March 1999']],
  ['Директор Штольц Андрей Иванович',['Штольц','Андрей']],
  ['Паспорт серии 45 12 номер 345678',['45 12','345678']],
  ['ЖСН: 990314-450123, туған күні 14.03.1999 ж.',['990314','14.03.1999']],
];

// Found by Gemini Neon, which was asked to break the rules.
const FROM_A_SECOND_REVIEW = [
  ['Подпись: Иванов С. П., Нұрлан Қасым және Айгерім Сәбит', ['Иванов', 'Нұрлан', 'Қасым', 'Айгерім', 'Сәбит']],
  ['Оплатить Петру и Павлу, передать Куанышбаев Ернар (ИИН 950505300123)', ['Петру', 'Павлу', 'Куанышбаев', 'Ернар', '950505']],
  ['IBAN: kz86-125k-zt50-0410-0100', ['kz86', '0410']],
  ['Счёт DE89 3704 0044 0532 0130 00 в банке', ['DE89', '3704', '0130']],
  [
    'Договор оказания услуг на территории Республики Казахстан. Исполнитель обязуется выполнить работы в срок. ' +
      'Client: Mr. David Brown, Passport No. A12345678, residing at 10 Abay Street, apt. 25. Signed by John Smith.',
    ['David', 'Brown', 'A12345678', 'Abay', 'John', 'Smith'],
  ],
];

test('spaces and invisible characters from Word and PDF files do not protect a value', () => {
  const plain = 'Иванов Сергей Петрович, ИИН 900101 300123, тел. +7 701 123 45 67, карта 4400 4301 2345 6789, ул. Абая, д. 10, кв. 25';
  const expected = redact(plain).text;
  assert.ok(!/Иванов|900101|701|4400|Абая/.test(expected), expected);
  for (const space of ['\u00a0', '\u202f', '\u2009']) assert.equal(redact(plain.replaceAll(' ', space)).text, expected);
  for (const nothing of ['\u00ad', '\u200b', '\ufeff']) {
    assert.equal(redact(plain.replace('Сергей', `Сер${nothing}гей`)).text, expected);
  }
});

// Ordinary sentences that look a little like the rules.
const NOT_PERSONAL = [
  'Компания Samsung Electronics поставляет телевизоры на условиях DAP Incoterms 2020',
  'Оплатить услуги банка Kaspi Bank в течение 3 дней',
  'Стороны доверяют друг другу, Вера и Надежда здесь не имена',
  'The Parties agree on 2 copies of the Agreement, in English and Russian',
  'Артикул AB12 3456 и заводской номер CD34 5678 указаны в накладной',
  'АРЕНДАТОР ОБЯЗУЕТСЯ ВЫПЛАЧИВАТЬ АРЕНДНУЮ ПЛАТУ',
  'Арендатор Обязуется Внести Депозит',
  'ПОРЯДОК РАСЧЁТОВ И ПЕРЕЧЕНЬ ДОКУМЕНТОВ',
  'Права Арендатора: Арендатор имеет право',
  'Сумма займа 12 000 000 000 тенге до 31.12.2026',
  'Договор № 4567 от 1 сентября 2026 года',
  'Оплата до 5 числа каждого месяца, пеня 0,5% в день',
  'Работник: принимается на должность менеджера',
  'Директор ТОО «Ромашка» действует на основании Устава',
  'Адрес электронной почты указан в приложении 2',
  'Жалға беруші мен Жалға алушы Қазақстан Республикасының заңына сүйенеді',
  'Жалға алушы: төлемді 5-күнге дейін төлейді',
  'Банк Развития Казахстана',
  'Продавец передаёт Покупателю товар в течение 10 дней',
  'The Tenant shall pay the Landlord 250,000 tenge on the 5th day',
  'Employer: the company pays a salary of 450,000 tenge',
  'Мобильный телефон 2 шт., 2026 года выпуска',
  'Срок действия 12 месяцев с 01.09.2026 по 31.08.2027',
  'В случаев просрочки Сторона платит 100 МРП',
  'Кредитор вправе потребовать досрочного возврата 15 000 000 тенге',
  'Стороны: Арендодатель и Арендатор',
  'Подпись Арендатора ____________',
  'Name of the service: Standard Package Plus',
  'по адресу нахождения имущества',
  'Қолы: ____________',
  'Гражданский Кодекс Республики Казахстан, статья 544',
  'Наименование: Услуги Связи',
];

for (const [name, phrases] of Object.entries({ FROM_THE_REVIEW, MORE, FROM_A_SECOND_REVIEW })) {
  test(`personal data in short phrases is hidden: ${name}`, () => {
    for (const [phrase, values] of phrases) {
      const { text, entries } = redact(phrase);
      for (const value of values) assert.ok(!text.includes(value), `${value} is readable in: ${text}`);
      assert.equal(restore(text, entries), phrase);
    }
  });
}

test('ordinary contract sentences stay as they are', () => {
  for (const sentence of NOT_PERSONAL) assert.equal(redact(sentence).text, sentence);
});

test('no text of the longest allowed size freezes the page', () => {
  const pieces = ['А', 'Аб ', '1', '1 ', '_', 'Арендатор: ', 'адрес: г. Аб, ', '01.01.', 'A1B2', 'John ', 'ИИН '];
  for (const piece of pieces) {
    const started = performance.now();
    redact(piece.repeat(Math.floor(60_000 / piece.length)));
    const ms = performance.now() - started;
    assert.ok(ms < 2_000, `${JSON.stringify(piece)} took ${Math.round(ms)} ms`);
  }
});
