// Twelve more invented contracts: four Russian, four Kazakh, four English. The lists of traps and
// fair look-alikes were written and committed before the first run. Six ("work") were used to
// improve the rules: before 14 of 25 traps and 1 false alarm, after 21 of 25 and none. The other
// six ("held") were run once at the end: the old rules found 15 of 24, the new ones 18 of 24, with
// one false alarm in both. That false alarm (a teacher swapped after a warning) was fixed after
// the held run, so the held numbers below are no longer an untouched measure.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { quickCheck } from '../src/shared/quick-check.js';

const folder = new URL('./fixtures/second-look/', import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), 'utf8');
const contracts = readdirSync(folder)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(read(name)))
  .map((expected) => ({ ...expected, text: read(expected.file) }));

const plain = (text) => text.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').replace(/^[\d. ]+/, '').trim();
const lines = (list) => list.map((item) => plain(item.line));

function score(set) {
  let traps = 0;
  let found = 0;
  const falseAlarms = [];
  for (const contract of contracts.filter((item) => item.set === set)) {
    const quotes = quickCheck(contract.text, { maxPerRule: 99 }).map((hit) => plain(hit.quote));
    const flagged = (line) => quotes.some((quote) => line.includes(quote) || quote.includes(line));
    traps += contract.traps.length;
    found += lines(contract.traps).filter(flagged).length;
    falseAlarms.push(...lines(contract.fair).filter(flagged).map((line) => `${contract.file}: ${line}`));
  }
  return { traps, found, falseAlarms };
}

test('twelve invented contracts, each with as many fair look-alikes as traps', () => {
  assert.equal(contracts.length, 12);
  for (const lang of ['ru', 'kk', 'en']) assert.equal(contracts.filter((item) => item.lang === lang).length, 4, lang);
  assert.equal(contracts.filter((item) => item.set === 'work').length, 6);
  assert.equal(contracts.filter((item) => item.set === 'held').length, 6);
  for (const contract of contracts) {
    assert.ok(contract.traps.length >= 4 && contract.traps.length <= 5, contract.file);
    assert.equal(contract.fair.length, contract.traps.length, contract.file);
    for (const item of [...contract.traps, ...contract.fair]) assert.ok(contract.text.includes(item.line), item.line);
    for (const mail of contract.text.match(/\S+@\S+/g) ?? []) assert.match(mail, /@example\.com\.?$/, contract.file);
  }
});

test('the six work contracts: at least 21 of 25 traps, no fair clause flagged', () => {
  const { traps, found, falseAlarms } = score('work');
  assert.equal(traps, 25);
  assert.ok(found >= 21, `found ${found}`);
  assert.deepEqual(falseAlarms, []);
});

test('the six held contracts: at least 18 of 24 traps, no fair clause flagged', () => {
  const { traps, found, falseAlarms } = score('held');
  assert.equal(traps, 24);
  assert.ok(found >= 18, `found ${found}`);
  assert.deepEqual(falseAlarms, []);
});

const ids = (text) => quickCheck(text).map((hit) => hit.id);

test('debt told to family or the employer is flagged, a letter to the borrower is not', () => {
  assert.ok(ids('Займодавец вправе передать данные о долге и контакты Заемщика его родственникам и работодателю.').includes('privacy_abuse'));
  assert.ok(ids('The Lender may contact the Borrower’s family, friends and employer about the debt.').includes('privacy_abuse'));
  assert.ok(ids('Қарыз беруші қарыз туралы Қарыз алушының туыстарына хабарлай алады.').includes('privacy_abuse'));
  assert.deepEqual(ids('Займодавец направляет Заемщику уведомление о просрочке письменно по адресу, указанному в договоре.'), []);
  assert.deepEqual(ids('The Lender shall not contact the Borrower’s family or employer about the debt.'), []);
});

test('a ban on working for others after the contract is flagged, keeping secrets is not', () => {
  assert.ok(ids('Орындаушы шарт аяқталғаннан кейін 1 жыл бойы басқа тапсырыс берушілерге осындай қызмет көрсетпейді.').includes('non_compete'));
  assert.ok(ids('Работник обязуется не работать у других работодателей в течение 3 лет после увольнения.').includes('non_compete'));
  assert.ok(ids('After this agreement ends the Contractor shall not provide similar services to other clients for two years.').includes('non_compete'));
  assert.deepEqual(ids('Орындаушы басқа тапсырыс берушілермен жұмыс істей алады, тек осы шарттың құпия материалдарын жария етпейді.'), []);
  assert.deepEqual(ids('After the contract ends the Contractor shall not disclose confidential information of the Client.'), []);
});

test('paying every month left after leaving early is flagged, notice and meters are not', () => {
  assert.ok(ids('Жалға алушы мерзімінен бұрын шықса, қалған барлық айлардың ақысын төлейді.').includes('full_remaining_term'));
  assert.ok(ids('If the Tenant leaves early, the Tenant pays rent for all remaining months of the lease.').includes('full_remaining_term'));
  assert.deepEqual(ids('Жалға алушы шартты 30 күн бұрын жазбаша ескертіп бұза алады.'), []);
  assert.deepEqual(ids('If the Tenant leaves early, rent is charged only for the days stayed.'), []);
});

test('deductions without proof of fault and repaying training on resignation are flagged', () => {
  assert.ok(ids("The Employer may deduct from the salary any shortage in any amount, without proof of the Employee's fault.").includes('no_fault_liability'));
  assert.deepEqual(ids("The Employee is liable only for damage caused by the Employee's own fault."), []);
  assert.ok(ids('If the Employee resigns within two years, the Employee shall repay all training costs.').includes('exit_penalty'));
  assert.deepEqual(ids("The Employee may resign by giving one month's written notice."), []);
});

test('refusing to pay because the client is not satisfied is flagged, two rounds of changes are not', () => {
  assert.ok(ids('The Client may refuse to pay for the work without giving reasons if not satisfied.').includes('unpaid_rejection'));
  assert.deepEqual(ids('The Client may ask for up to two rounds of changes, listed in writing within 5 days of delivery.'), []);
});

test('a daily penalty capped at a share of the fee is fair, a steep daily one is not', () => {
  assert.deepEqual(ids('A penalty of 0.1% of the fee per day applies, up to 5% of the fee.'), []);
  assert.ok(ids('A penalty of up to 2% of the fee per day applies.').includes('excessive_penalty'));
  // A cap this high protects nobody.
  assert.deepEqual(ids('За нарушение Исполнитель платит штраф до 50% от суммы договора.'), ids('За нарушение Исполнитель платит штраф 50% от суммы договора.'));
  assert.ok(ids('За нарушение Исполнитель платит штраф до 50% от суммы договора.').includes('excessive_penalty'));
  assert.ok(ids('For any delay the Contractor pays a penalty of 10% of the fee for each day of delay.').includes('excessive_penalty'));
});

test('renewal that adds a paid extra is flagged, a plain one-time purchase is not', () => {
  assert.ok(ids('Покупатель дает согласие на автоматическое продление договора и покупку страховки товара за 30 000 тенге в год, сумма включается в платежи.').includes('auto_renewal'));
  assert.deepEqual(ids('Наценка за рассрочку не взимается, общая сумма платежей равна цене товара.'), []);
});

test('full price after being sent away from a course is flagged, sick leave make-up is not', () => {
  assert.ok(ids('Курсқа екі сабақ қатарынан келмесе, Тапсырыс беруші оқудан шығарылады және курстың толық құнын төлеуге міндетті.').includes('non_refundable'));
  assert.deepEqual(ids('Ауырған жағдайда анықтама берілсе, өтпей қалған сабақтарды басқа топпен тегін өтуге болады.'), []);
});

test('a teacher swapped after a warning is fair, changes at will still count', () => {
  assert.deepEqual(ids('Исполнитель может заменить преподавателя, предупредив Заказчика за 3 дня.'), []);
  assert.ok(ids('Исполнитель вправе в любое время заменить преподавателя без уведомления Заказчика.').includes('unilateral_terms'));
  assert.ok(ids('Исполнитель может изменить программу курса, предупредив Заказчика за 1 день.').includes('unilateral_terms'));
});

test('the rules stay fast on 60 000 characters', () => {
  const samples = [
    contracts.map((item) => item.text).join('\n'),
    'после окончания договора не вправе работать у других работодателей долг родственникам remaining months early ',
    'up to 9% of the fee per day after the end shall not work for other clients debt family contact ',
    'а',
  ];
  for (const sample of samples) {
    const text = sample.repeat(Math.ceil(60000 / sample.length)).slice(0, 60000);
    const started = performance.now();
    quickCheck(text, { maxPerRule: 99 });
    assert.ok(performance.now() - started < 3000, `${Math.round(performance.now() - started)} ms`);
  }
});

test('money that goes to the person who leaves is no trap', () => {
  for (const fair of [
    'При увольнении работодатель выплачивает компенсацию 150 000 тенге за неиспользованный отпуск.',
    'If the Employee resigns, the Employer shall pay the salary of 300,000 tenge within three days.',
    'If the Tenant leaves early, the Landlord returns the rent paid for the remaining months.',
    'При досрочном погашении займа заёмщик выплачивает остаток долга и проценты только за фактические дни.',
    'Заёмщик сообщает Займодавцу о смене места работы и телефона до полного погашения долга.',
  ]) {
    assert.deepEqual(ids(fair), [], fair);
  }
  assert.ok(ids('Если работник уволится раньше 2 лет, он возмещает работодателю 500 000 тенге за обучение.').includes('exit_penalty'));
});
