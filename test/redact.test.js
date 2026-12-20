import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

// ---- names without a patronymic, capitals, Kazakh endings: all invented ----

const hiddenIn = (source) => redact(source).entries.map((entry) => entry.value);

test('a name without a patronymic is found next to a common first name', () => {
  assert.deepEqual(hiddenIn('и Сериков Алмас, именуемый'), ['Сериков Алмас']);
  assert.deepEqual(hiddenIn('подписала Елена Морозова лично'), ['Елена Морозова']);
  assert.deepEqual(hiddenIn('Жалға алушы Нұрланова Әсем төлейді'), ['Нұрланова Әсем']);
});

test('names in capitals are found, also with a patronymic', () => {
  assert.deepEqual(hiddenIn('ИВАНОВ СЕРГЕЙ, ИИН 900101300123'), ['ИВАНОВ СЕРГЕЙ', '900101300123']);
  assert.deepEqual(hiddenIn('және ҚАСЫМОВА ДИНАРА ЕРЛАНҚЫЗЫ, бұдан әрі'), ['ҚАСЫМОВА ДИНАРА ЕРЛАНҚЫЗЫ']);
  assert.deepEqual(hiddenIn('ПЕТРОВ ИГОРЬ ВАСИЛЬЕВИЧ'), ['ПЕТРОВ ИГОРЬ ВАСИЛЬЕВИЧ']);
});

test('Kazakh and Russian case endings do not hide a name', () => {
  assert.deepEqual(hiddenIn('Жұмабеков Талғатқа хабарласу'), ['Жұмабеков Талғатқа']);
  assert.deepEqual(hiddenIn('сообщает Исмаилову Рустаму письменно'), ['Исмаилову Рустаму']);
  assert.deepEqual(hiddenIn('Ахметова Гүлмираның шотына'), ['Ахметова Гүлмираның']);
});

test('a surname with one initial is found', () => {
  assert.deepEqual(hiddenIn('Арендатор: Морозова Е.'), ['Морозова Е.']);
  assert.deepEqual(hiddenIn('Қызметкер: Серікбаев Б.'), ['Серікбаев Б.']);
});

test('a name found once is hidden wherever it appears again, in any case', () => {
  const { text } = redact('Ахметова Гүлмира Серікқызы алады. Ахметоваға хабарласу. Гүлмираның шоты.');
  assert.equal(text, '[ИМЯ_1] алады. [ИМЯ_2] хабарласу. [ИМЯ_3] шоты.');
});

test('a name is found by its place in the contract', () => {
  assert.deepEqual(hiddenIn('в лице директора Жанабаева Кенжебека, действующего'), ['Жанабаева Кенжебека']);
  assert.deepEqual(hiddenIn('деп аталатын Құдайбергенов Оңалбек, осы шартты'), ['Құдайбергенов Оңалбек']);
  assert.deepEqual(hiddenIn('Тоқтарбай Ғазиз, ЖСН 900101300123'), ['Тоқтарбай Ғазиз', '900101300123']);
});

test('identity documents are found with and without the number sign', () => {
  assert.deepEqual(hiddenIn('удостоверение личности 052345678 выдано'), ['052345678']);
  assert.deepEqual(hiddenIn('жеке куәлік 049988776'), ['049988776']);
  assert.deepEqual(hiddenIn('паспорт N12345678'), ['N12345678']);
});

test('phones with a city code and IBANs written in other ways are found', () => {
  for (const phone of ['+7 (7212) 50-60-70', '87212 41-22-33', '8(718)2 61-23-45', '+77051234567', '8 777 123 4567']) {
    assert.deepEqual(hiddenIn(`тел. ${phone}.`), [phone]);
  }
  assert.deepEqual(hiddenIn('шоты KZ 11 9470 3988 0012 3456'), ['KZ 11 9470 3988 0012 3456']);
  assert.deepEqual(hiddenIn('счёт KZ12722S000012345678'), ['KZ12722S000012345678']);
});

test('roles, laws, companies, towns and amounts are not taken for names', () => {
  const plain = [
    'Гражданский кодекс Республики Казахстан применяется к отношениям Сторон.',
    'Арендатор, Жалға алушы, Займодавец, Наймодатель, Қарыз беруші и Тапсырыс беруші.',
    'ТОО «Нұр Логистик» и АО «Kaspi Bank» действуют на основании Устава.',
    'Алматы, Астана, Шымкент, Қостанай, Ақтөбе. Вера в Закон. Роза ветров.',
    'Срок 8 (восемь) месяцев. Сумма 8 000 000 тенге, 8 500 000 тенге до 8 числа.',
    'Бұдан әрі Тараптар деп аталатын Жалға беруші мен Жалға алушы.',
    'Закон от 16.04.1997 № 94-I, раздел I, пункт 2.1, приложение № 2.',
  ].join('\n');
  assert.deepEqual(redact(plain), { text: plain, entries: [] });
});

test('a value the customer shows stays visible, also as part of a longer name', () => {
  const { text } = redact('Морозова Е. и Морозова Елена', { keep: ['Морозова Елена'] });
  assert.equal(text, '[ИМЯ_1] и Морозова Елена');
});

test('a 60,000-character contract is processed in under a second and restores exactly', () => {
  const contract = readFileSync(new URL('./fixtures/contracts/07-loan-kk.txt', import.meta.url), 'utf8');
  const source = contract.repeat(Math.ceil(60_000 / contract.length)).slice(0, 60_000);
  const started = performance.now();
  const { text, entries } = redact(source);
  assert.ok(performance.now() - started < 1_000);
  assert.equal(restore(text, entries), source);
});

test('roles and titles in the place of a name stay readable', () => {
  const plain = [
    'Договор Займа, далее Договор. Договор вступает в силу.',
    'Акционерное Общество, именуемое Банк. Общество обязуется.',
    'Жалға Беруші, бұдан әрі Жалға Беруші. Жалға Беруші міндетті.',
    'ДОГОВОР АРЕНДЫ, далее Договор',
    'Тапсырыс Беруші, бұдан әрі Тапсырыс Беруші',
    'в лице Генерального Директора',
  ].join('\n');
  assert.deepEqual(redact(plain), { text: plain, entries: [] });
  assert.deepEqual(hiddenIn('Тоқтарбай Ғазиз, бұдан әрі Жалға Беруші'), ['Тоқтарбай Ғазиз']);
});

test('the English example loses its 8 personal values and keeps its terms', () => {
  const source = readFileSync(new URL('../samples/rental-en.txt', import.meta.url), 'utf8');
  const { text, entries } = redact(source);
  assert.deepEqual(entries.map((entry) => entry.value), [
    'Sergey Ivanov', '900101300123', 'Almas Serikov', '020202500456', '+7 701 123 45 67',
    '10 Abay Street, apt. 25', 'S. Ivanov', 'A. Serikov',
  ]);
  assert.ok(text.includes('The Tenant pays a deposit of 500,000 tenge.'));
  assert.equal(restore(text, entries), source);
});

test('English names are found by title, place and surname, roles and companies are not', () => {
  assert.deepEqual(hiddenIn('Mr. John Smith, passport No. 123456789'), ['John Smith', '123456789']);
  assert.deepEqual(hiddenIn('between Aigerim Nurlanova and Coffee House LLP'), ['Aigerim Nurlanova']);
  assert.deepEqual(hiddenIn('Serikbayev A.B. and IVANOV SERGEY'), ['Serikbayev A.B.', 'IVANOV SERGEY']);
  const plain =
    'The Republic of Kazakhstan. The General Director signs. Service Provider ("Provider"). ' +
    'The Tenant, hereinafter the Tenant. Margin is within reason. Payment by September 5.';
  assert.deepEqual(redact(plain), { text: plain, entries: [] });
});

test('English rules leave Russian contracts with Latin words alone', () => {
  const plain = 'Исполнитель настраивает Google Cloud и Martin Audio в офисе Esentai Tower по договору.';
  assert.deepEqual(redact(plain), { text: plain, entries: [] });
});

test('showing one word of a name leaves the other words hidden', () => {
  const source = 'Сериков Алмас, ИИН 020202500456, подписал. Сериков А. оплатил. Алмасу звонить.';
  const { text, entries } = redact(source, { keep: ['Сериков'] });
  assert.equal(text, 'Сериков [ИМЯ_1], ИИН [ИИН_1], подписал. Сериков [ИМЯ_2]. оплатил. [ИМЯ_3] звонить.');
  assert.deepEqual(entries.filter((entry) => entry.kind === 'ИМЯ').map((entry) => entry.value), ['Алмас', 'А', 'Алмасу']);
  assert.equal(restore(text, entries), source);
  // Showing the whole name still shows all of it.
  assert.equal(redact(source, { keep: ['Сериков Алмас'] }).text, 'Сериков Алмас, ИИН [ИИН_1], подписал. [ИМЯ_1] оплатил. Алмасу звонить.');
});

test('roles and organisations in real contract openings are not taken for names', () => {
  // Each of these was hidden as a name before. All invented.
  const openings = [
    'Индивидуальный Предприниматель Ромашка, далее Поставщик, с одной стороны.',
    'Залогодатель Имущества, именуемый в дальнейшем Залогодатель, передаёт имущество.',
    'Лизингополучатель Оборудования, далее Лизингополучатель, принимает оборудование.',
    'Грузоотправитель Груза, далее Грузоотправитель, передаёт груз.',
    'Хранитель Имущества, далее Хранитель, принимает на хранение.',
    'Учебный Центр, далее Исполнитель, проводит обучение.',
    'Нотариус Нотариального Округа, далее Нотариус, удостоверяет договор.',
    'в лице Председателя Правления, действующего на основании Устава.',
    'Оқу Орталығы, бұдан әрі Орындаушы, оқытады.',
  ];
  for (const opening of openings) assert.deepEqual(redact(opening).entries, [], opening);
});

test('a name after a title in a contract opening is still found', () => {
  assert.deepEqual(hiddenIn('в лице Генерального Директора Сидорова Петра, действующего на основании Устава'), ['Сидорова Петра']);
  assert.deepEqual(hiddenIn('атынан Бас Директор Әлиев Бауыржан, Жарғы негізінде'), ['Әлиев Бауыржан']);
});

test('cadastral numbers and non-standard BIN/BSN formats are hidden without false positives', () => {
  // Cadastral numbers (4-group land/building, 5-group apartment, hyphenated after keyword).
  const cadastralSamples = [
    ['Квартира с кадастровым номером 20:313:044:123 сдаётся в аренду.', '20:313:044:123'],
    ['Участок 01:002:034:1234 и помещение 20:313:044:123:45/2 передаются по акту.', '20:313:044:123:45/2'],
    ['Кадастровый номер: 20-313-044-123.', '20-313-044-123'],
    ['Кадастрлық нөмірі: 20-313-044-123-45.', '20-313-044-123-45'],
    ['Cadastral number: 01:002:034:5678.', '01:002:034:5678'],
  ];
  for (const [sample, expected] of cadastralSamples) {
    const res = redact(sample);
    assert.ok(res.entries.some((e) => e.kind === 'КАДАСТР' && e.value === expected), `${sample} -> ${res.text}`);
    assert.equal(restore(res.text, res.entries), sample);
  }

  // Non-standard BIN/BSN/IIN formatting (spaces, hyphens, №, parentheses).
  const binSamples = [
    ['ТОО «Алматы Строй», БИН 1905 4001 2345, далее Арендодатель.', '1905 4001 2345'],
    ['ЖШС «Нұр Сервис» (БСН № 1905-4001-2345) шарт жасасты.', '1905-4001-2345'],
    ['БИН (1905-4001-2345), расчётный срок 30 дней.', '1905-4001-2345'],
    ['ИИН/БИН № 2103 4000 9876 указан в реквизитах.', '2103 4000 9876'],
    ['Partner LLP (BIN: 1905 4001 2345) agrees to supply goods.', '1905 4001 2345'],
  ];
  for (const [sample, expected] of binSamples) {
    const res = redact(sample);
    assert.ok(res.entries.some((e) => e.kind === 'ИИН' && e.value === expected), `${sample} -> ${res.text}`);
    assert.ok(!res.text.includes(expected), `leaked BIN in ${sample}`);
    assert.equal(restore(res.text, res.entries), sample);
  }

  // Company names stay visible by default (not hidden automatically), and non-cadastral codes stay untouched.
  const safe = [
    'ТОО «Алматы Строй», ЖШС «Қазақтелеком» и АО «Народный Банк» действуют по уставу.',
    'Время оплаты 14:02:07, таймкод 01:02:03:04, пункт 1.2.3.4, сервер 192.168.1.1.',
    'CABIN 123456789012, КОМБИНАТ 123456789012, артикул 20-313-044-123.',
  ].join('\n');
  assert.deepEqual(redact(safe), { text: safe, entries: [] });
});

test('BiDi marks from messengers, long cadastral labels, and multiline BIN cells do not leak PII', () => {
  const messy =
    'Арендатор: Ива\u200Eнов Иван Иванович, ИИН: 920514\u200E301245, тел: \u202A+7 701 234 56 78\u202C, кад. № 20:313\u200E:044:123.\n' +
    'Кадастровый номер объекта недвижимости: 20-313-044-123.\n' +
    'БИН:\n1805-4001-2345.';
  const res = redact(messy);
  for (const secret of ['Иванов', '920514', '701', '20:313', '20-313', '1805-4001']) {
    assert.ok(!res.text.includes(secret), `leaked ${secret} in ${res.text}`);
  }
  assert.ok(res.entries.some((e) => e.kind === 'КАДАСТР' && e.value === '20-313-044-123'));
  assert.ok(res.entries.some((e) => e.kind === 'ИИН' && e.value === '1805-4001-2345'));
});

test('English contracts hide parties, SSNs, passports, US/UK addresses and phones while preserving ordinary prose', () => {
  const leakedCases = [
    ['Between Chloe Henderson and Apex LLC', 'Chloe Henderson'],
    ['SSN: 123-45-6789', '123-45-6789'],
    ['passport AB1234567', 'AB1234567'],
    ['18 Oak Drive, Suite 200', '18 Oak Drive, Suite 200'],
    ['900 Pine Way', '900 Pine Way'],
    ['512-555-0188', '512-555-0188'],
    ['сот. 701-123-45-67', '701-123-45-67'],
    ['ул. сатпаева 12', 'ул. сатпаева 12'],
  ];
  for (const [sample, secret] of leakedCases) {
    const res = redact(sample);
    assert.ok(!res.text.includes(secret), `leaked "${secret}" in "${res.text}"`);
    assert.equal(restore(res.text, res.entries), sample);
  }

  // Diverse unseen English contract: parties, company kept visible, SSN, passport, Drive/Way/Suite/Court, phones.
  const enContract = [
    'This Agreement is entered into by and between Apex Cloud Systems Inc. and Priya Subramanian (Employee).',
    'Details: SSN 456-78-9012, Passport UK6510928, phone (415) 555-0192, address 742 Maple Terrace, Suite 12A and 1400 Cedar Court.',
    'Emergency Contact: Derek Subramanian. Signed by: Hannah Brooks.',
    'The tenant may Drive safely, use a Suite of tools, and pay either Way under a Court of law.',
  ].join('\n');
  const res = redact(enContract);
  for (const secret of ['Priya Subramanian', '456-78-9012', 'UK6510928', '(415) 555-0192', '742 Maple Terrace, Suite 12A', '1400 Cedar Court', 'Derek Subramanian', 'Hannah Brooks']) {
    assert.ok(!res.text.includes(secret), `leaked ${secret}`);
  }
  for (const keep of ['Apex Cloud Systems Inc.', 'Drive safely', 'Suite of tools', 'either Way', 'Court of law']) {
    assert.ok(res.text.includes(keep), `falsely hid ordinary text "${keep}" in: ${res.text}`);
  }
  assert.equal(restore(res.text, res.entries), enContract);

  // Ordinary sentences with Suite, Drive, Way, Court and "улице 15" must stay untouched.
  const ordinary = [
    'The tenant may Drive on the property in a safe Way and use the executive Suite.',
    'Apple Drive 2, Office Suite 200, Best Way Forward, Supreme Court of Kazakhstan.',
    'Between Northstar Holdings LLC and Crestline Fleet Rentals LLC, effective January 1, 2026.',
    'На улице в 12 часов тихо. На улице 15 градусов. Улицы города чистые.',
  ];
  for (const line of ordinary) assert.deepEqual(redact(line).entries, [], `false positive on: ${line}`);
});
