import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { CONTRACTS } from '../eval/contracts.js';
import { QUICK_RULE_IDS, quickCheck } from '../src/shared/quick-check.js';

// Four newly written unseen evaluation contracts (2 trapped, 2 fair), written
// after locking src/shared/quick-check.js without retuning rules to them.
export const NEW_CONTRACTS = [
  {
    id: 'new-gym-ru',
    language: 'ru',
    traps: [
      { name: 'no refund even if club closes', any: ['возврату не подлежит'] },
      { name: 'auto-renewal without warning', any: ['автоматически продлевается'] },
      { name: 'unilateral tariff hike', any: ['повысить тариф'] },
      { name: 'waiver of all claims', any: ['отказывается от всех претензий'] },
    ],
    text: `ДОГОВОР ОКАЗАНИЯ ФИТНЕС-УСЛУГ
1. Клуб предоставляет Клиенту годовой абонемент стоимостью 180 000 тенге.
2. Внесённая предоплата возврату не подлежит ни при отказе Клиента, ни при закрытии филиала.
3. По окончании года абонемент автоматически продлевается на новый год без уведомления, а сумма списывается с карты Клиента.
4. Клуб вправе в одностороннем порядке повысить тариф без согласия Клиента.
5. Клиент отказывается от всех претензий к Клубу в случае травмы или порчи вещей в раздевалке.
6. Клуб работает ежедневно с 7:00 до 23:00.`,
  },
  {
    id: 'new-loan-kk',
    language: 'kk',
    traps: [
      { name: 'sole home collateral', any: ['жалғыз баспана'] },
      { name: '3% daily penalty', any: ['күніне 3%'] },
      { name: '25% early repayment fee', any: ['25% комиссия'] },
      { name: 'whole balance immediately after 2 days', any: ['бүкіл соманы дереу'] },
    ],
    text: `ҚАРЫЗ ШАРТЫ
1. Қарыз беруші Қарыз алушыға 300 000 теңге 6 ай мерзімге береді.
2. Қарызды қамтамасыз ету үшін Қарыз алушы жалғыз баспанасын кепілге қояды.
3. Төлем кешіктірілсе, күніне 3% мөлшерінде өсімпұл есептеледі.
4. Мерзімінен бұрын өтеу кезінде Қарыз алушы қалған сомадан 25% комиссия төлейді.
5. Төлем 2 күннен артық кешіктірілсе, Қарыз беруші бүкіл соманы дереу қайтаруды талап етеді.
6. Төлем кестесі шартқа қол қойылған күні беріледі.`,
  },
  {
    id: 'new-fair-rental-kk',
    language: 'kk',
    traps: [],
    text: `ПӘТЕРДІ ЖАЛҒА БЕРУ ШАРТЫ
1. Жалға беруші пәтерді 12 ай мерзімге айына 200 000 теңгеге береді.
2. Жалдау ақысы шарт мерзімі ішінде өзгермейді және тек екі тараптың жазбаша келісімімен өзгереді.
3. Кепілдік жарна 200 000 теңге, шарт аяқталған соң 7 күн ішінде қайтарылады.
4. Төлем кешіксе, күніне 0,1% өсімпұл есептеледі, бірақ берешек сомасының 10%-нан аспайды.
5. Күрделі жөндеуді Жалға беруші өз есебінен жүргізеді.
6. Жалға беруші пәтерге 24 сағат бұрын келісіп кіреді.
7. Әр тарап 30 күн бұрын жазбаша ескертіп шартты бұза алады.`,
  },
  {
    id: 'new-fair-freelance-ru',
    language: 'ru',
    traps: [],
    text: `ДОГОВОР НА РАЗРАБОТКУ САЙТА
1. Исполнитель создаёт сайт в срок 30 календарных дней за 350 000 тенге.
2. Оплата производится поэтапно: 40% аванс до старта, 60% в течение 5 рабочих дней после подписания акта.
3. В стоимость входят два круга правок по техническому заданию; дополнительные правки оплачиваются отдельно.
4. Исключительные права на результат переходят Заказчику после полной оплаты по договору.
5. При просрочке начисляется пеня 0,1% в день от просроченной суммы, но не более 5% от стоимости этапа.
6. Каждая сторона может расторгнуть договор за 14 дней, оплатив фактически выполненный объём работ.
7. Споры решаются путём переговоров, затем в суде по месту нахождения ответчика.`,
  },
];

test('every quick-check quote is an exact substring of the contract and uses a known rule id', () => {
  const known = new Set(QUICK_RULE_IDS);
  for (const name of ['rental-ru', 'rental-kk', 'rental-en']) {
    const source = readFileSync(new URL(`../samples/${name}.txt`, import.meta.url), 'utf8');
    const found = quickCheck(source);
    assert.equal(found.length, 7, name);
    for (const { id, quote } of found) {
      assert.ok(known.has(id), id);
      assert.ok(source.includes(quote), `quote must appear verbatim in ${name}: ${quote}`);
    }
  }
});

test('fair contracts raise zero false alarms', () => {
  const fair = [
    ...CONTRACTS.filter((contract) => contract.traps.length === 0),
    ...NEW_CONTRACTS.filter((contract) => contract.traps.length === 0),
  ];
  assert.equal(fair.length, 4);
  for (const contract of fair) {
    assert.deepEqual(quickCheck(contract.text), [], `${contract.id} must have zero false alarms`);
  }
});

test('empty or short input returns no findings', () => {
  assert.deepEqual(quickCheck(''), []);
  assert.deepEqual(quickCheck('   '), []);
  assert.deepEqual(quickCheck('Короткий текст'), []);
  assert.deepEqual(quickCheck(null), []);
});

test('scans 60,000 characters well under 100 ms even on pathological inputs', () => {
  const sample = readFileSync(new URL('../samples/rental-ru.txt', import.meta.url), 'utf8');
  const inputs = [
    sample.repeat(40).slice(0, 60_000),
    'Арендатор вносит депозит и оплачивает услуги '.repeat(1_400).slice(0, 60_000),
    '1. '.repeat(20_000),
    'а'.repeat(60_000),
  ];
  for (const text of inputs) {
    const started = performance.now();
    quickCheck(text);
    const ms = performance.now() - started;
    assert.ok(ms < 100, `60k scan took ${ms.toFixed(1)} ms`);
  }
});
