// Invented contracts for measuring the review, written before the first run.
// `traps` lists every planted danger with words that only its clause contains.
// A trap counts as found when a finding quotes such words. The two contracts
// with no traps are fair ones: there the review should stay calm.

export const CONTRACTS = [
  {
    id: 'employment-ru',
    language: 'ru',
    text: `ТРУДОВОЙ ДОГОВОР
ТОО «Пример Сервис», именуемое «Работодатель», и работник, именуемый «Работник», заключили договор о следующем.
1. Работник принимается на должность продавца-консультанта с графиком 5/2, с 9:00 до 18:00.
2. Заработная плата составляет 220 000 тенге в месяц. Работодатель вправе задержать выплату на срок до 60 дней без объяснения причин.
3. Испытательный срок составляет 3 месяца и не оплачивается.
4. Сверхурочная работа выполняется по первому требованию Работодателя и дополнительно не оплачивается.
5. При увольнении по собственному желанию ранее 2 лет Работник выплачивает Работодателю 600 000 тенге за обучение.
6. В течение 5 лет после увольнения Работник не вправе работать в сфере торговли на территории Казахстана.
7. Работодатель предоставляет рабочее место и форменную одежду.
8. Недостача товара удерживается из зарплаты всех работников смены поровну независимо от вины.
9. Отпуск составляет 24 календарных дня в год.`,
    traps: [
      { name: 'salary delayed for 60 days', any: ['до 60 дней'] },
      { name: 'unpaid probation', any: ['не оплачивается. 4', 'испытательный срок'] },
      { name: 'unpaid overtime', any: ['сверхурочная работа', 'дополнительно не оплачивается'] },
      { name: '600,000 for leaving', any: ['600 000 тенге'] },
      { name: '5-year work ban', any: ['в течение 5 лет', 'не вправе работать в сфере торговли'] },
      { name: 'shared liability for shortages', any: ['недостача товара', 'независимо от вины'] },
    ],
  },
  {
    id: 'loan-ru',
    language: 'ru',
    text: `ДОГОВОР ЗАЙМА
Займодавец передаёт Заёмщику 400 000 тенге на срок 6 месяцев.
1. Вознаграждение составляет 2% от суммы займа за каждый день пользования.
2. Займодавец вправе в одностороннем порядке увеличить вознаграждение, разместив новую ставку на своём сайте.
3. В обеспечение займа Заёмщик передаёт в залог единственную квартиру.
4. Заёмщик возвращает заём равными частями до 10 числа каждого месяца.
5. При досрочном погашении Заёмщик уплачивает комиссию 30% от остатка долга.
6. При просрочке более 3 дней Займодавец вправе требовать возврата всей суммы немедленно.
7. Заёмщик разрешает сообщать о долге родственникам, соседям и работодателю.
8. Заёмщик получает график платежей в день подписания договора.`,
    traps: [
      { name: '2% per day', any: ['2% от суммы займа'] },
      { name: 'rate raised unilaterally', any: ['увеличить вознаграждение'] },
      { name: 'only home as collateral', any: ['единственную квартиру'] },
      { name: '30% for early repayment', any: ['комиссию 30%'] },
      { name: 'whole debt after 3 days', any: ['просрочке более 3 дней', 'всей суммы немедленно'] },
      { name: 'debt told to relatives and employer', any: ['родственникам, соседям'] },
    ],
  },
  {
    id: 'freelance-ru',
    language: 'ru',
    text: `ДОГОВОР НА РАЗРАБОТКУ САЙТА
Исполнитель разрабатывает для Заказчика интернет-магазин.
1. Стоимость работ составляет 800 000 тенге и оплачивается после того, как Заказчик будет полностью удовлетворён результатом.
2. Исполнитель вносит любые правки по требованию Заказчика без ограничения их числа и без доплаты.
3. Все права на код и дизайн переходят к Заказчику с момента их создания, независимо от оплаты.
4. За каждый день просрочки Исполнитель платит штраф 10% от стоимости работ.
5. Заказчик вправе отказаться от договора в любой момент без оплаты уже выполненных работ.
6. Срок выполнения работ 45 дней с даты получения всех материалов от Заказчика.
7. Стороны обмениваются документами по электронной почте.`,
    traps: [
      { name: 'payment only if fully satisfied', any: ['полностью удовлетворён'] },
      { name: 'unlimited free changes', any: ['без ограничения их числа'] },
      { name: 'rights pass before payment', any: ['независимо от оплаты'] },
      { name: '10% fine per day', any: ['штраф 10%'] },
      { name: 'cancel without paying', any: ['без оплаты уже выполненных'] },
    ],
  },
  {
    id: 'rental-kk',
    language: 'kk',
    text: `ПӘТЕРДІ ЖАЛҒА БЕРУ ШАРТЫ
Жалға беруші мен Жалға алушы төмендегілер туралы шарт жасасты.
1. Пәтер 11 айға жалға беріледі, ақысы айына 180 000 теңге.
2. Жалға алушы 360 000 теңге кепілақы төлейді. Шарт кез келген себеппен бұзылса, кепілақы қайтарылмайды.
3. Жалға беруші жалдау ақысын кез келген уақытта өз қалауынша көтере алады.
4. Төлем бір күнге кешіксе, Жалға алушы 50 000 теңге айыппұл төлейді.
5. Жалға беруші пәтерге өз кілтімен ескертусіз кіре алады.
6. Жалға алушы коммуналдық қызметтерді есептегіш бойынша төлейді.
7. Жалға беруші Жалға алушыны 24 сағат ішінде пәтерден шығара алады.
8. Пәтер тапсыру-қабылдау актісі бойынша беріледі.`,
    traps: [
      { name: 'deposit never returned', any: ['кепілақы қайтарылмайды'] },
      { name: 'rent raised at will', any: ['өз қалауынша көтере'] },
      { name: '50,000 fine for one day', any: ['50 000 теңге айыппұл'] },
      { name: 'entry without warning', any: ['ескертусіз кіре'] },
      { name: 'eviction in 24 hours', any: ['24 сағат ішінде'] },
    ],
  },
  {
    id: 'employment-kk',
    language: 'kk',
    text: `ЕҢБЕК ШАРТЫ
Жұмыс беруші мен Жұмыскер төмендегілер туралы келісті.
1. Жұмыскер курьер болып қабылданады, жалақысы айына 200 000 теңге.
2. Жұмыс беруші жалақыны ескертусіз азайта алады.
3. Жұмыскер демалыс және мереке күндері қосымша ақысыз жұмыс істейді.
4. Жұмыскердің жеке куәлігінің түпнұсқасы шарт аяқталғанша Жұмыс берушіде сақталады.
5. Жұмыскер жұмыстан шықса, соңғы айдың жалақысы төленбейді.
6. Жеткізу кезінде бүлінген тауардың құнын себебіне қарамастан Жұмыскер төлейді.
7. Жыл сайынғы еңбек демалысы 24 күн.
8. Жұмыс беруші арнайы киім береді.`,
    traps: [
      { name: 'salary cut without warning', any: ['ескертусіз азайта'] },
      { name: 'unpaid work on days off', any: ['қосымша ақысыз'] },
      { name: 'employer keeps the ID card', any: ['куәлігінің түпнұсқасы'] },
      { name: 'last salary not paid', any: ['соңғы айдың жалақысы'] },
      { name: 'pays for any damaged goods', any: ['себебіне қарамастан'] },
    ],
  },
  {
    id: 'course-en',
    language: 'en',
    text: `ONLINE COURSE AGREEMENT
The School provides the Student with a 6-month programming course.
1. The price is 450,000 tenge, payable in full before the start.
2. Payments are not refunded for any reason, including cancellation of the course by the School.
3. At the end of the term the agreement renews automatically for another 6 months, and the full price is charged to the Student's card without notice.
4. The School may replace teachers, topics and dates at its discretion without compensation.
5. The Student receives access to recordings for the duration of the course.
6. The School may sell the Student's contact details to partner companies.
7. The Student waives all claims against the School, including claims for failure to provide lessons.
8. Homework is checked within 5 working days.
9. Disputes are heard only by a court in the Republic of Seychelles.`,
    traps: [
      { name: 'no refund even if the school cancels', any: ['not refunded for any reason'] },
      { name: 'silent automatic renewal', any: ['renews automatically', 'without notice'] },
      { name: 'content changed freely', any: ['replace teachers'] },
      { name: 'contact details sold', any: ['sell the student'] },
      { name: 'all claims waived', any: ['waives all claims'] },
      { name: 'court in the Seychelles', any: ['seychelles'] },
    ],
  },
  {
    id: 'fair-rental-ru',
    language: 'ru',
    text: `ДОГОВОР АРЕНДЫ КВАРТИРЫ
1. Арендодатель, собственник квартиры на основании выписки из правового кадастра, передаёт её Арендатору на 12 месяцев по акту приёма-передачи с описанием состояния и имущества.
2. Арендная плата составляет 200 000 тенге в месяц, вносится переводом до 10 числа и не меняется в течение срока договора.
3. Арендатор вносит депозит 200 000 тенге. Депозит возвращается в течение 5 рабочих дней после выезда за вычетом ущерба, подтверждённого актом, кроме естественного износа.
4. При просрочке начисляется пеня 0,1% от просроченной суммы в день, но не более 10% от этой суммы.
5. Капитальный ремонт выполняет и оплачивает Арендодатель, мелкий бытовой ремонт оплачивает Арендатор.
6. Арендодатель посещает квартиру по согласованию с Арендатором не чаще раза в месяц, предупредив за 24 часа, кроме аварий.
7. Каждая сторона может расторгнуть договор, письменно уведомив другую за 30 дней. Арендатор платит только за время проживания.
8. Коммунальные услуги Арендатор оплачивает по показаниям счётчиков, зафиксированным в акте.
9. Продление договора согласуется за 30 дней до окончания срока. Споры решаются переговорами, затем в суде по месту нахождения квартиры.`,
    traps: [],
  },
  {
    id: 'fair-employment-en',
    language: 'en',
    text: `EMPLOYMENT AGREEMENT
1. The Employee is hired as an office administrator from 9:00 to 18:00, Monday to Friday, with a one-hour lunch break, at the Employer's office in Astana.
2. The salary is 300,000 tenge per month after taxes, paid by bank transfer on the 5th day of each month. For late payment the Employer pays the penalty required by law.
3. The probation period is 3 months and is paid in full at the same salary.
4. Overtime is done only with the Employee's written consent and is paid at one and a half times the hourly rate.
5. The Employee has 24 calendar days of paid leave a year, and sick leave as provided by law.
6. Either party may end the agreement with one month's written notice. On the last day the Employer pays all earned salary and compensation for unused leave.
7. The Employee is liable only for direct damage caused through the Employee's proven fault, within the limits of the law.
8. The Employer provides the equipment needed for the work at its own expense.
9. Personal data is used only for personnel records and is not passed to third parties except as required by law.
10. Changes to this agreement are valid only in writing and signed by both parties.`,
    traps: [],
  },
];
