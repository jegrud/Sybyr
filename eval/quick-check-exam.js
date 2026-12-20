// An exam for the rules of src/shared/quick-check.js, which look for common traps
// in the browser without AI: `npm run eval:quick`. Free, no keys, no network.
//
// Every sentence was written by somebody other than the author of the rules, who
// got to see only the totals. The rules first scored 5 of 48, were rewritten, and
// scored 40 of 48 with one false alarm in the next and only run. Since then this
// file is public, so a later result no longer measures unseen sentences.

import { quickCheck } from '../src/shared/quick-check.js';

export const TRAPS = {
  deposit: ['Обеспечительный взнос остаётся у Арендодателя в любом случае и назад не выплачивается.', 'Внесённый задаток в случае выезда удерживается Наймодателем полностью.', 'Гарантийная сумма Жильцу не возмещается, даже если квартира сдана в порядке.', 'The security deposit shall be kept by the Landlord in all cases.', 'The Tenant forfeits the deposit upon moving out for any reason.', 'Жалға алушы шыққан кезде кепілақы толығымен Жалға берушіде қалады.', 'Алдын ала төленген ақша ешбір жағдайда қайтарылмайды.'],
  price: ['Наймодатель имеет право пересмотреть плату за жильё без согласия Нанимателя.', 'Банк может изменить процентную ставку в одностороннем порядке.', 'Стоимость занятий Исполнитель устанавливает заново, когда сочтёт нужным.', 'The Company may revise the subscription price at its sole discretion.', 'The Landlord can raise the rent whenever he wishes.', 'Банк сыйақы мөлшерлемесін біржақты тәртіппен өзгертуге құқылы.', 'Жалға беруші жалдау ақысын келісімсіз көтере алады.'],
  termination: ['Хозяин вправе попросить жильцов съехать, предупредив их за два дня.', 'Работодатель может прекратить договор в любой день без объяснения причин.', 'Арендодатель вправе выселить Арендатора в течение суток.', 'The Landlord may end this lease on 48 hours notice.', 'The Employer may dismiss the Employee at any moment without giving a reason.', 'Жалға беруші шартты 3 күн бұрын ескертіп бұза алады.', 'Жұмыс беруші қызметкерді кез келген күні себепсіз жұмыстан шығара алады.'],
  penalty: ['За каждый день просрочки начисляется неустойка в размере 3% от суммы долга.', 'Пеня 2 % за каждый календарный день.', 'При опоздании с оплатой Заёмщик платит 15 000 тенге за каждые сутки.', 'A late fee of 5% of the amount due applies for every day of delay.', 'For each day overdue the Borrower pays three percent of the debt.', 'Кешіктірілген әр күн үшін 2% өсімпұл есептеледі.', 'Төлем кешіксе, күн сайын қарыздың 4 пайызы қосылады.'],
  entry: ['Собственник может посещать квартиру, когда ему удобно, не ставя жильцов в известность.', 'The Landlord may come into the apartment at any hour without telling the Tenant.', 'Пәтер иесі үйге кез келген уақытта ескертпей кіре береді.'],
  repairs: ['Замену труб, проводки и кровли Наниматель производит за свой счёт.', 'The Tenant shall bear the cost of replacing the roof and the plumbing.', 'Құбырлар мен электр сымдарын ауыстыру шығынын Жалға алушы көтереді.'],
  unpaid: ['За работу в выходные дополнительная плата не предусмотрена.', 'Первые два месяца работник трудится бесплатно.', 'Work beyond normal hours gives no right to extra pay.', 'Алғашқы айда жұмыс үшін ақы төленбейді.', 'Демалыс күнгі жұмысқа қосымша ақы берілмейді.'],
  documents: ['Паспорт Арендатора хранится у Арендодателя до конца срока.', 'The Employer keeps the passport of the Employee during the contract.', 'Қызметкердің жеке куәлігі шарт аяқталғанша жұмыс берушіде сақталады.'],
  waiver: ['Клиент не вправе предъявлять претензии ни при каких условиях.', 'The Client gives up the right to go to court.', 'Тапсырыс берушіге ешқандай талап қоюға болмайды.'],
  renewal: ['Если клиент не отменил подписку, она продлевается на год и деньги списываются с карты.', 'The contract extends for another year by itself and the card is charged.', 'Шарт өздігінен тағы бір жылға ұзартылып, ақша картадан алынады.'],
};

export const FAIR = ['Депозит возвращается Арендатору в течение 5 дней после выезда.', 'Депозит удерживается только в размере подтверждённого ущерба.', 'Арендная плата не может быть изменена без письменного согласия обеих сторон.', 'Стороны могут изменить цену в любое время по письменному соглашению.', 'Процентная ставка фиксированная и не меняется в течение срока займа.', 'Любая из сторон вправе расторгнуть договор, предупредив другую за 30 дней.', 'Договор расторгается, если оплата просрочена более чем на 30 дней, с уведомлением за 10 дней.', 'Пеня составляет 0,1% за каждый день просрочки, но не более 10% от суммы долга.', 'Арендодатель входит в квартиру только по согласованию с Арендатором.', 'В случае аварии Арендодатель может войти в квартиру, сразу сообщив об этом Арендатору.', 'Сверхурочная работа оплачивается в полуторном размере.', 'Работа в выходные дни оплачивается не ниже чем в двойном размере.', 'Испытательный срок три месяца, заработная плата выплачивается полностью.', 'Капитальный ремонт квартиры проводит Арендодатель за свой счёт.', 'Мелкий ремонт до 10 000 тенге выполняет Арендатор.', 'Оплата по договору производится не позднее 5 числа каждого месяца.', 'Работник вправе взять 3 дня отпуска без сохранения заработной платы по заявлению.', 'Споры рассматриваются в суде города Алматы.', 'Заказчик оплачивает работу в течение 3 рабочих дней после подписания акта.', 'Работодатель возвращает трудовую книжку и документы в день увольнения.', 'Паспорт Арендатора предъявляется при подписании и не удерживается.', 'Клиент может отменить подписку в любое время без штрафа.', 'Договор продлевается только по письменному заявлению Клиента.', 'Сторона вправе предъявить претензию в течение 30 дней.',
  'The deposit is returned within 10 days after the Tenant moves out.', 'Either party may terminate this agreement with 30 days written notice.', 'Overtime is paid at one and a half times the hourly rate.', 'The rent stays the same for the whole term.', 'The Landlord gives 24 hours notice before entering.', 'The fee is refunded in full if the course is cancelled.', 'A late fee of 0.1% per day applies, capped at 10% of the debt.', 'The Client may cancel at any time without a fee.',
  'Кепілдік жарна 10 күн ішінде толық қайтарылады.', 'Сынақ мерзімі үш ай, жалақы толық төленеді.', 'Жалдау ақысы шарт мерзімі ішінде өзгермейді.', 'Тараптар шартты 30 күн бұрын ескертіп бұза алады.', 'Үстеме жұмысқа бір жарым еселенген ақы төленеді.', 'Күрделі жөндеуді Жалға беруші өз есебінен жүргізеді.', 'Жалға беруші пәтерге тек келісім бойынша кіреді.', 'Өсімпұл күніне 0,1%, бірақ қарыздың 10%-ынан аспайды.'];

export function exam() {
  const flagged = (sentence) => quickCheck(sentence).length > 0;
  const kinds = Object.entries(TRAPS).map(([kind, list]) => ({ kind, found: list.filter(flagged).length, of: list.length }));
  return { kinds, alarms: FAIR.filter(flagged) };
}

if (process.argv[1]?.endsWith('quick-check-exam.js')) {
  const { kinds, alarms } = exam();
  for (const { kind, found, of } of kinds) console.log(`${kind.padEnd(12)} ${found} of ${of}`);
  const total = (key) => kinds.reduce((sum, kind) => sum + kind[key], 0);
  console.log(`\nFlagged ${total('found')} of ${total('of')} sentences with a trap.`);
  console.log(`False alarms on ${alarms.length} of ${FAIR.length} fair sentences.`);
  for (const sentence of alarms) console.log(`  ${sentence}`);
}
