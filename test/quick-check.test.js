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

// Diverse phrasing tuning benchmark: >= 10 natural variants per core trap category across RU, KK, EN.
const DIVERSE_TRAPS = {
  non_refundable: [
    'Внесённый залог не возвращается при досрочном съезде.',
    'Обеспечительный платёж остаётся у собственника в полном объёме.',
    'Если наниматель съедет раньше срока, гарантийный взнос сгорает.',
    'Предоплата за обучение обратно не выдаётся ни при каких причинах.',
    'Арендодатель вправе оставить залоговую сумму себе в случае расторжения.',
    'В случае досрочного выезда сумма обеспечения удерживается арендодателем.',
    'Если жилец съезжает раньше конца срока, задаток не отдаётся.',
    'Шарт мерзімінен бұрын бұзылса, кепілақы жалға берушіде қалады.',
    'Кепілдік сома қандай жағдай болмасын кері берілмейді.',
    'Алдын ала төленген ақша ешбір себеппен қайтарылмайды.',
    'Жалға алушы ерте кетсе, кепілдік жарна толықтай ұстап қалынады.',
    'Кепілақы мерзімінен бұрын шыққан жағдайда иесіне өтеді.',
    'The security deposit will be forfeited if the lease ends early.',
    'The landlord shall retain the entire deposit upon move-out.',
    'No part of the upfront payment will be paid back under any circumstances.',
    'Should the tenant terminate early, the owner keeps the security deposit.',
  ],
  unilateral_price: [
    'Собственник может пересмотреть ежемесячную оплату в любой момент.',
    'Арендодатель вправе пересмотреть арендную плату, предупредив за неделю.',
    'Школа оставляет за собой право менять стоимость занятий без согласия ученика.',
    'Тариф может быть увеличен оператором в одностороннем порядке.',
    'Работодатель вправе снизить оклад по своему усмотрению.',
    'Арендодатель имеет право в любой момент поднять плату за квартиру.',
    'Размер оплаты может пересматриваться Исполнителем без предварительного согласования.',
    'Жалға беруші жалдау ақысын өз қалауы бойынша қайта қарай алады.',
    'Компания тарифті клиенттің келісімінсіз өсіруге құқылы.',
    'Жұмыс беруші жалақы мөлшерін бір жақты тәртіппен төмендете алады.',
    'Пәтердің бағасын иесі кез келген уақытта өзгертуі мүмкін.',
    'Жалға беруші бір апта бұрын хабарлап, пәтерақыны көтере алады.',
    'The company may revise the fee at its sole discretion.',
    'The landlord reserves the right to adjust the rent without prior consent.',
    'Rates are subject to change at any time without notice.',
    'The employer can reduce the employee’s pay upon five days’ notice.',
  ],
  short_termination: [
    'Хозяин вправе попросить жильца освободить квартиру за три дня.',
    'Наймодатель может расторгнуть договор в любой день.',
    'При задержке оплаты собственник вправе выселить жильца без решения суда.',
    'Арендатор обязан съехать в течение сорока восьми часов после требования.',
    'Работодатель вправе уволить сотрудника одним днём без объяснения причин.',
    'Владелец квартиры имеет право сменить замки при неуплате.',
    'Договор может быть прекращён по инициативе наймодателя за 3 дня.',
    'Жалға беруші екі күн бұрын ескертіп шартты бұза алады.',
    'Пәтер иесі жалға алушыны 48 сағат ішінде пәтерден шығара алады.',
    'Тұрғын талап қойылған күні пәтерді босатуға міндетті.',
    'Жалға беруші шартты кез келген күні біржақты тоқтата алады.',
    'Жалға алушы үш күннің ішінде пәтерден кетуге тиіс.',
    'The landlord may terminate the lease with 48 hours’ notice.',
    'Tenant must vacate the flat within three days of notice.',
    'The owner can end the tenancy on any day without giving a reason.',
    'The landlord can ask the tenant to leave within 48 hours.',
  ],
  excessive_penalty: [
    'За каждый календарный день просрочки начисляется 2% от суммы долга.',
    'Неустойка составляет один процент за каждый день задержки.',
    'При задержке оплаты жилец платит 1,5% ежедневно.',
    'За просрочку платежа предусмотрен штраф 25% от месячной аренды.',
    'Штраф за каждый день опоздания с оплатой — 15 000 тенге.',
    'За сутки просрочки начисляется пеня 3%.',
    'При опоздании с оплатой более чем на 1 день штраф 30 000 тенге.',
    'Төлем кешіктірілген әрбір күнтізбелік күн үшін 2% өсімпұл салынады.',
    'Кешіктіргені үшін күн сайын 1,5% мөлшерінде айыппұл төленеді.',
    'Төлем бір күнге кешіксе, 20 000 теңге айыппұл салынады.',
    'Айыппұл мөлшері күніне екі пайыз.',
    'Берешек сомасынан 30% айыппұл өндіріледі.',
    'A late fee of 2% applies for every day payment is overdue.',
    'Late rent incurs a 1.5% penalty per calendar day.',
    'Overdue balances are charged two percent daily.',
    'A fine of $50 per day is charged for late payment.',
  ],
  entry_without_notice: [
    'Собственник может приходить в квартиру с проверкой в любое время.',
    'Хозяин имеет дубликат ключей и вправе открывать квартиру в отсутствие жильца.',
    'Наймодателю предоставляется беспрепятственный доступ в жильё без предварительного согласования.',
    'Арендодатель вправе осматривать помещение без уведомления нанимателя.',
    'Арендодатель вправе открывать квартиру своим ключом, даже когда арендатора нет дома.',
    'Пәтер иесі жалға алушыға алдын ала хабарламай пәтерді тексеруге келе алады.',
    'Жалға беруші өз кілтімен жалға алушы жоқ кезде үйге кіре алады.',
    'Меншік иесі кез келген уақытта пәтерге кедергісіз кіруге құқылы.',
    'Пәтер иесі алдын ала ескертпестен үйге кіріп тексере алады.',
    'The landlord reserves unrestricted access to the apartment at any hour.',
    'The owner may inspect the premises unannounced.',
    'Landlord may use a spare key to enter the flat in the tenant’s absence.',
    'Owner can visit the property whenever convenient without asking the tenant.',
  ],
  major_repairs: [
    'Любой ремонт квартиры, включая замену труб и сантехники, выполняется за счёт жильца.',
    'Замена котла, окон и проводки ложится на арендатора.',
    'Все расходы по ремонту помещения, включая устранение естественного износа, оплачивает наниматель.',
    'Если сломается котёл, трубы или крыша, чинит их наниматель за свой счёт.',
    'Все поломки сантехники и бытовой техники оплачивает жилец, даже если они вызваны износом.',
    'Пәтердегі барлық жөндеу жұмыстарын жалға алушы өз қаражатына жүргізеді.',
    'Құбырларды, жылыту жүйесін және электр сымдарын ауыстыру жалға алушының есебінен жасалады.',
    'Үйдегі құбыр, шатыр немесе жылыту жүйесі бұзылса, оны жалға алушы өз ақшасына жөндейді.',
    'Күрделі жөндеу шығындары жалға алушыға жүктеледі.',
    'All repairs to the apartment, including plumbing and heating, are at the tenant’s expense.',
    'The tenant is responsible for structural repairs and replacing worn-out appliances.',
    'The tenant must pay for fixing the boiler, pipes, or roof if they break.',
    'Tenant must pay to fix normal wear and tear upon move-out.',
  ],
  unpaid_work: [
    'Первые две недели стажировки не оплачиваются.',
    'Испытательный срок длится один месяц без выплаты зарплаты.',
    'Работа в выходные и праздничные дни включена в оклад и отдельно не оплачивается.',
    'Пробные смены и обучение на рабочем месте проходят на безвозмездной основе.',
    'Работник обязан оставаться после смены без доплаты.',
    'Заказчик вправе не оплачивать выполненную работу, если результат ему не понравится.',
    'Исполнитель вносит любые правки до полного утверждения без доплаты.',
    'При увольнении по собственному желанию заработная плата за последний отработанный месяц не выплачивается.',
    'Задержки после окончания рабочего дня и сверхурочные часы компенсации не подлежат.',
    'Сынақ мерзімі кезінде жалақы төленбейді.',
    'Тағылымдама және оқыту кезеңі ақысыз өтеді.',
    'Үстеме жұмыс пен мереке күндеріндегі жұмыс үшін қосымша ақы қарастырылмаған.',
    'Жұмыскер жұмыстан кетсе, соңғы айдың еңбекақысы төленбейді.',
    'Орындалған жұмыс тапсырыс берушіге ұнамаса, төлем жасалмайды.',
    'The first month of probation is an unpaid training period.',
    'Overtime and weekend shifts are included in the base salary with no extra pay.',
    'The client may withhold payment if not fully satisfied with the work.',
    'If the worker resigns early, wages for the final month are withheld.',
    'Contractor must complete unlimited edits at no additional charge.',
  ],
  withhold_documents: [
    'Оригинал удостоверения личности хранится у работодателя до окончания контракта.',
    'Заёмщик передаёт паспорт в залог до полного возврата займа.',
    'На время работы работник сдаёт паспорт в бухгалтерию.',
    'Оригиналы диплома и удостоверения находятся у работодателя до завершения контракта.',
    'Арендодатель оставляет у себя паспорт жильца на время проживания.',
    'Арендодатель вправе не отдавать удостоверение личности до оплаты долга.',
    'Жұмыскердің жеке куәлігінің түпнұсқасы шарт аяқталғанша жұмыс берушіде сақталады.',
    'Қарыз алушы төлқұжатын қарыз толық өтелгенше кепілге қалдырады.',
    'Жұмыс беруші жұмыскердің төлқұжатын өзінде сақтайды.',
    'Қарыз өтелгенше жеке куәлік несие берушіде болады.',
    'The employee must hand over his original passport to the employer until termination.',
    'The tenant shall leave his national ID with the landlord as security.',
    'The employer will hold onto the employee’s passport during employment.',
    'Original identity documents are kept in the company’s custody for the duration of the contract.',
  ],
  waiver_of_claims: [
    'Клиент отказывается от любых претензий и права обращаться в суд.',
    'Компания не несёт никакой ответственности за любой ущерб или травмы посетителя.',
    'Подписывая договор, заказчик лишает себя права предъявлять иски и жалобы.',
    'Покупатель заранее соглашается не предъявлять никаких претензий к качеству.',
    'Исполнитель полностью освобождается от ответственности за убытки клиента.',
    'Заёмщик не вправе оспаривать условия договора или подавать иск в суд.',
    'Клиент қандай да бір талап қоюдан және сотқа жүгінуден бас тартады.',
    'Компания клиентке келтірілген кез келген залал үшін ешқандай жауапкершілік көтермейді.',
    'Жалға алушы шарт бойынша шағым мен наразылық білдіруге құқығы жоқ.',
    'Тұтынушы болашақта ешқандай шағым түсірмеуге міндеттенеді.',
    'The participant waives all claims and gives up the right to sue the organizer.',
    'The company bears no liability whatsoever for any injury, loss, or failure to deliver.',
    'The club shall not be held responsible for any injury or theft on the premises.',
    'The customer relinquishes any right to bring legal proceedings or demand damages.',
  ],
  auto_renewal: [
    'Подписка автоматически продлевается на следующий год со списанием оплаты с карты.',
    'Договор считается продлённым на новый год, если клиент не подаст письменный отказ за 60 дней.',
    'По истечении срока абонемент пролонгируется автоматически без предупреждения.',
    'По окончании срока подписка продлевается сама и деньги списываются с карты.',
    'Если клиент не пришлёт письменное уведомление за 30 дней, абонемент продлевается ещё на год.',
    'Мерзім аяқталғанда жазылым ескертусіз автоматты түрде жаңа жылға ұзартылады.',
    'Клиент 30 күн бұрын жазбаша бас тартпаса, шарт өздігінен сол мерзімге ұзартылған болып есептеледі.',
    'Абонемент автоматты түрде жалғасып, төлем картадан шешіледі.',
    'Мерзім біткен соң жазылым өздігінен тағы бір жылға созылады және картадан ақша алынады.',
    'The subscription automatically renews for another year and charges the card on file.',
    'This contract rolls over automatically for a full 12 months unless cancelled 60 days in advance.',
    'At the end of the term, membership is deemed renewed for another year without prior notice.',
    'Membership renews for another 12 months unless you cancel in writing 30 days ahead.',
  ],
};

const DIVERSE_FAIR = [
  // Fair deposit clauses
  'Депозит возвращается в течение 5 рабочих дней после выезда за вычетом подтверждённого актом ущерба.',
  'Арендодатель вправе удержать из депозита только стоимость повреждённой мебели, подтверждённую актом.',
  'Арендодатель не вправе удерживать залог без доказанного ущерба.',
  'Кепілдік жарна шарт аяқталған соң 5 күн ішінде қайтарылады, тек расталған залал сомасы шегеріледі.',
  'The security deposit is returned within 14 days minus documented damage beyond normal wear and tear.',
  'The landlord may not keep the deposit without itemized proof of damage.',
  'The security deposit is non-forfeitable and shall be returned within 7 days.',
  'The security deposit is not forfeited upon early notice with 30 days warning.',
  // Fair price clauses (including bilateral agreement)
  'Обе стороны меняют цену по письменному соглашению.',
  'Арендная плата может быть пересмотрена только по взаимному согласию сторон.',
  'Изменение стоимости оформляется дополнительным соглашением сторон.',
  'Арендная плата фиксирована на весь срок и не может быть увеличена арендодателем.',
  'Цена индексируется не чаще одного раза в год в пределах официальной инфляции.',
  'Тараптардың жазбаша келісімімен баға өзгертілуі мүмкін.',
  'Жалдау ақысы шарт мерзімінде өзгертілмейді.',
  'Both parties may revise the rent by written addendum signed by both parties.',
  'Rent is fixed for the entire 12-month term and may not be increased unilaterally.',
  // Fair termination / post-termination settlement clauses
  'Каждая сторона вправе расторгнуть договор в любой момент, письменно уведомив за 30 дней.',
  'При расторжении договора депозит возвращается в течение 5 рабочих дней.',
  'После увольнения окончательный расчёт выплачивается в течение трёх рабочих дней.',
  'Выселение без решения суда запрещено.',
  'Екі тараптың келісімімен шарт кез келген уақытта бұзылуы мүмкін.',
  'Шарт бұзылған соң 5 күн ішінде кепілақы толық қайтарылады.',
  'Either party may end this lease with two weeks’ written notice.',
  'The landlord may not evict the tenant without a court order.',
  'After termination, final wages are paid within three business days.',
  // Fair penalty clauses (including Kazakh -ынан / -інен / -дан caps)
  'Пеня 0,1% за каждый календарный день просрочки, но не более 10% от суммы долга.',
  'За задержку оплаты начисляется неустойка 0,5% в день, но не может превышать 10%.',
  'Төлем кешіксе, күніне 0,1% өсімпұл есептеледі, бірақ борыш сомасының 10%-ынан аспайды.',
  'Өсімпұл күніне 0,1%, алайда жалпы соманың 15%-інен артық болмауы тиіс.',
  'Кешіктіргені үшін өсімпұл 5%-дан аспайды және 10% мөлшерінен аспайды.',
  'Late fee is 0.1% per calendar day, capped at 10% of the overdue amount.',
  'The maximum penalty shall not exceed 10% of the unpaid balance.',
  // Fair entry clauses (including emergency-only)
  'Осмотр квартиры проводится по предварительному согласованию, с уведомлением за 24 часа.',
  'Арендодатель вправе войти без предупреждения только в случае аварии, пожара или затопления.',
  'Жалға беруші тек апат жағдайында ғана ескертусіз кіре алады.',
  'The landlord may not enter the apartment without 24 hours’ prior notice, except in an emergency.',
  // Fair repairs clauses
  'Капитальный ремонт оплачивает Арендодатель, а мелкий текущий ремонт — Арендатор.',
  'Арендатор не обязан оплачивать капитальный ремонт квартиры.',
  'The tenant is not required to pay for structural repairs or pipe replacements.',
  'Арендатор возмещает ущерб, причинённый квартире по вине Арендатора, кроме естественного износа.',
  'Күрделі жөндеуді жалға беруші жүргізеді, ұсақ ағымдағы жөндеуді жалға алушы жасайды.',
  'Landlord handles structural and major repairs; Tenant pays only for damage caused by the Tenant beyond normal wear and tear.',
  // Fair work / revisions clauses
  'Испытательный срок 3 месяца оплачивается в полном размере.',
  'Сверхурочная работа выполняется с письменного согласия и оплачивается в полуторном размере.',
  'При расторжении Заказчик оплачивает фактически выполненный объём работ.',
  'Probation is paid in full; overtime is compensated at 1.5x the hourly rate.',
  // Fair document clauses
  'Работник предоставляет копию удостоверения личности; оригинал остаётся у работника.',
  'Паспорт Арендатора предъявляется при подписании и не удерживается.',
  'The passport is verified at signing and is not withheld or retained.',
  'Жұмыскер жеке куәлігінің көшірмесін тапсырады, түпнұсқасы өзінде қалады.',
  'The employer takes a photocopy of the ID card; the original is returned immediately.',
  // Fair liability / claims clauses
  'Стороны не несут ответственности при наступлении обстоятельств непреодолимой силы (форс-мажор).',
  'Ничто в настоящем договоре не ограничивает право сторон на обращение в суд.',
  'Тараптар еңсерілмес күш (форс-мажор) жағдайында жауапкершіліктен босатылады.',
  'Neither party is liable for force majeure; all statutory rights remain intact.',
  // Fair renewal clauses
  'Договор не продлевается автоматически; продление оформляется отдельным письменным соглашением.',
  'Перед продлением сервис напоминает за 7 дней, и подписку можно отменить в любой момент без штрафа.',
  'Шарт автоматты түрде ұзартылмайды, ұзарту тек тараптардың келісімімен жасалады.',
  'There is no automatic renewal; the agreement renews only with written consent of both parties.',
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

test('compositional rules catch diverse RU/KK/EN phrasings across all 10 core trap kinds', () => {
  const unpaidIds = new Set(['unpaid_probation', 'unpaid_overtime', 'unpaid_rejection', 'unlimited_revisions']);
  let total = 0;
  let caught = 0;
  const misses = [];

  for (const [kind, phrases] of Object.entries(DIVERSE_TRAPS)) {
    assert.ok(phrases.length >= 10, `${kind} should have at least 10 phrasings`);
    for (const phrase of phrases) {
      total += 1;
      const found = quickCheck(phrase);
      const ok = kind === 'unpaid_work' ? found.some((f) => unpaidIds.has(f.id)) : found.some((f) => f.id === kind);
      if (ok) {
        caught += 1;
        for (const { quote } of found) {
          assert.ok(phrase.includes(quote), `quote must appear verbatim: ${quote}`);
        }
      } else {
        misses.push(`[${kind}] ${phrase} -> ${JSON.stringify(found.map((f) => f.id))}`);
      }
    }
  }
  assert.deepEqual(misses, [], `Missed ${misses.length}/${total} diverse trap phrasings:\n${misses.join('\n')}`);
  assert.equal(caught, total);
});

test('fair contracts and diverse fair clauses raise zero false alarms', () => {
  const fair = [
    ...CONTRACTS.filter((contract) => contract.traps.length === 0),
    ...NEW_CONTRACTS.filter((contract) => contract.traps.length === 0),
  ];
  assert.equal(fair.length, 4);
  for (const contract of fair) {
    assert.deepEqual(quickCheck(contract.text), [], `${contract.id} must have zero false alarms`);
  }
  const falseAlarms = [];
  for (const clause of DIVERSE_FAIR) {
    const found = quickCheck(clause);
    if (found.length > 0) {
      falseAlarms.push(`${clause} -> ${JSON.stringify(found.map((f) => f.id))}`);
    }
  }
  assert.deepEqual(falseAlarms, [], `False alarms on fair clauses:\n${falseAlarms.join('\n')}`);
});

test('empty or short input returns no findings', () => {
  assert.deepEqual(quickCheck(''), []);
  assert.deepEqual(quickCheck('   '), []);
  assert.deepEqual(quickCheck('Короткий текст'), []);
  assert.deepEqual(quickCheck(null), []);
});

test('quickCheck returns up to 3 distinct matches per rule by default and all matches when uncapped', () => {
  const four = [
    '1. Депозит не возвращается при выезде.',
    '2. Залог не возвращается при расторжении.',
    '3. Предоплата возврату не подлежит.',
    '4. Гарантийный взнос сгорает при досрочном отказе.',
  ].join('\n');
  assert.equal(quickCheck(four).length, 3);
  assert.equal(quickCheck(four, { maxPerRule: Infinity }).length, 4);
});

test('loan and service rules catch predatory interest, callable loans, out-of-court seizure, full early interest, unlimited liability, and deemed acceptance across RU/KK/EN without false alarms', () => {
  const traps = [
    ['predatory_interest', 'За пользование займом начисляется ставка 4% в месяц от суммы долга.'],
    ['predatory_interest', 'Неуплаченные проценты ежемесячно прибавляются к основному долгу и на них начисляются проценты.'],
    ['predatory_interest', 'Қарыз бойынша айына 5% сыйақы есептеледі.'],
    ['predatory_interest', 'Төленбеген пайыз негізгі қарызға қосылып, пайыз үстіне пайыз есептеледі.'],
    ['predatory_interest', 'The loan carries an interest rate of 4% per month.'],
    ['predatory_interest', 'Unpaid interest compounds monthly and is added to the principal.'],
    ['debt_acceleration', 'Займодавец вправе по первому требованию потребовать досрочный возврат всей суммы займа.'],
    ['debt_acceleration', 'Қарыз беруші кез келген уақытта бүкіл қарызды мерзімінен бұрын қайтаруды талап ете алады.'],
    ['debt_acceleration', 'The lender may call the entire loan on demand at any time.'],
    ['out_of_court_seizure', 'При просрочке кредитор вправе обратить взыскание на заложенную квартиру во внесудебном порядке.'],
    ['out_of_court_seizure', 'Қарыз төленбесе, кепілдегі пәтер сот шешімінсіз сатылады.'],
    ['out_of_court_seizure', 'Upon default the lender may seize and sell the pledged apartment without a court order.'],
    ['non_refundable', 'Заказчик вносит 100% предоплату, возврат которой не предусмотрен.'],
    ['non_refundable', 'Тапсырыс беруші 100% алдын ала төлем жасайды, ол қайтарылмайды.'],
    ['non_refundable', 'Client pays 100% upfront payment which is non-refundable.'],
    ['early_repayment_fee', 'При досрочном погашении заёмщик всё равно обязан выплатить проценты за весь первоначальный срок.'],
    ['early_repayment_fee', 'Мерзімінен бұрын өтеген жағдайда да бүкіл мерзімнің толық пайызы төленеді.'],
    ['early_repayment_fee', 'If repaid early, the borrower still owes full scheduled interest for the entire original term.'],
    ['unlimited_liability', 'Исполнитель несёт неограниченную ответственность и возмещает косвенные убытки и упущенную выгоду.'],
    ['unlimited_liability', 'Орындаушы шектеусіз жауапкершілік көтереді және алынбаған пайданы толық өтейді.'],
    ['unlimited_liability', 'The contractor accepts unlimited liability including all indirect and consequential losses.'],
    ['deemed_acceptance', 'Услуги считаются принятыми в полном объёме, если Заказчик не направит возражения в течение 2 рабочих дней.'],
    ['deemed_acceptance', 'Тапсырыс беруші 3 күн ішінде наразылық білдірмесе, қызмет толық қабылданған болып есептеледі.'],
    ['deemed_acceptance', 'Deliverables are deemed accepted unless the client objects in writing within 3 business days.'],
  ];
  for (const [expectedId, clause] of traps) {
    const ids = quickCheck(clause).map((f) => f.id);
    assert.ok(ids.includes(expectedId), `expected ${expectedId} for "${clause}", got ${JSON.stringify(ids)}`);
  }

  const fair = [
    'Ставка вознаграждения составляет 1,5% в месяц, без капитализации процентов.',
    'The loan bears simple interest of 1.2% per month and does not compound.',
    'Обращение взыскания на заложенное имущество допускается только по решению суда.',
    'The lender may not foreclose on the property without a court order.',
    'При досрочном погашении проценты пересчитываются и платятся только за фактический срок пользования.',
    'Upon early repayment, interest is recalculated and paid only for the actual days accrued to date.',
    'Ответственность сторон ограничивается стоимостью договора; ни одна сторона не несёт ответственности за упущенную выгоду.',
    'Neither party is liable for indirect or consequential damages; total liability is capped at the contract price.',
    'Услуги считаются принятыми только после подписания акта приёмки обеими сторонами.',
    'Deliverables are deemed accepted unless the client objects within 14 business days.',
  ];
  for (const clause of fair) {
    assert.deepEqual(quickCheck(clause), [], `fair clause must not trigger: "${clause}"`);
  }
});

test('order-independent rules catch varied word orders across RU/KK/EN and reject tricky fair lookalikes', () => {
  const cases = {
    debt_acceleration: {
      traps: [
        'Кредитор может в любой день потребовать вернуть весь долг в течение суток.',
        'The lender may call in the whole loan whenever it wishes.',
        'Lender may demand repayment of the entire outstanding amount at any time and for any reason.',
        'Бүкіл берешекті несие беруші өз қалауынша кез келген күні мерзімінен бұрын қайтаруды талап ете алады.',
        'При малейшей просрочке вся оставшаяся сумма займа подлежит немедленному возврату.',
      ],
      fair: [
        'Кредитор не вправе требовать досрочного возврата займа при соблюдении графика платежей.',
        'The lender may not call the loan early as long as payments are made according to the schedule.',
        'Қарыз беруші төлем кестесі сақталған кезде қарызды мерзімінен бұрын қайтаруды талап етуге құқығы жоқ.',
      ],
    },
    out_of_court_seizure: {
      traps: [
        'При просрочке автомобиль становится собственностью кредитора без решения суда.',
        'Заложенное имущество реализуется кредитором во внесудебном порядке.',
        'Кепілдегі автокөлік сот шешімінсіз несие берушінің меншігіне өтеді.',
        'Without a court order, the pledged vehicle becomes the property of the lender.',
        'The lender may repossess and sell the mortgaged home without judicial proceedings.',
      ],
      fair: [
        'Обращение взыскания на автомобиль допускается только по решению суда.',
        'The lender may not seize or sell the pledged vehicle without a court order.',
        'Кепілдегі көлікті тек сот шешімімен ғана өндіріп алуға болады.',
      ],
    },
    predatory_interest: {
      traps: [
        'Interest is charged on overdue interest at the same monthly rate.',
        'На просроченные проценты начисляются проценты до полной оплаты.',
        'Төленбеген пайызға кешіктірілген пайыз қосылып есептеледі.',
        'Loan interest compounds daily on all unpaid accrued interest.',
        'Заём выдаётся под 5% ежемесячно от суммы долга.',
      ],
      fair: [
        'Simple interest of 1.5% per month applies and does not compound.',
        'Проценты не капитализируются и начисляются только на остаток основного долга по ставке 1% в месяц.',
        'Сыйақы айына 1,5% мөлшерінде, пайыз капиталдандырылмайды.',
      ],
    },
    early_repayment_fee: {
      traps: [
        'If the borrower repays early, the borrower must still pay the full interest for the whole term.',
        'При досрочном возврате займа клиент обязан оплатить полную сумму вознаграждения за весь период.',
        'Қарызды мерзімінен бұрын жабса да, бүкіл мерзімнің толық сыйақысы төленеді.',
        'Paying off early does not reduce the total scheduled interest for the original term.',
        'Early settlement of the balance requires paying all remaining interest for the full term.',
      ],
      fair: [
        'If repaid early, interest is recalculated and charged only for the actual days used.',
        'При досрочном погашении вознаграждение уплачивается только за фактический срок пользования.',
        'Мерзімінен бұрын өтегенде пайыз тек нақты пайдаланған күндер үшін ғана есептеледі.',
      ],
    },
    unlimited_liability: {
      traps: [
        'The contractor is liable without any limit for all losses.',
        'Contractor shall be liable for all losses of Client without limit, including lost profits.',
        'Исполнитель возмещает все убытки без какого-либо ограничения, включая упущенную выгоду.',
        'Орындаушы барлық залалды мөлшеріне қарамастан, алынбаған пайданы қоса алғанда өтейді.',
        'Liability of the supplier has no cap and covers all indirect and consequential damages.',
      ],
      fair: [
        'Neither party is liable for indirect or consequential damages; liability is capped at the contract price.',
        'Ответственность сторон ограничивается суммой договора; упущенная выгода не возмещается.',
        'Тараптардың жауапкершілігі шарт сомасымен шектеледі, жанама залал үшін жауап бермейді.',
      ],
    },
    deemed_acceptance: {
      traps: [
        'Тапсырыс беруші жұмысты қабылдамаса да орындалды деп есептеледі.',
        'Акт выполненных работ считается подписанным по умолчанию без подписания акта Заказчиком.',
        'Services are deemed fully accepted if the buyer fails to object within 2 business days.',
        'Қызметтер 3 күн ішінде наразылық түспесе, толық көрсетілді деп саналады.',
        'Work is considered approved automatically unless written rejection arrives within 48 hours.',
      ],
      fair: [
        'Работы считаются принятыми только после подписания акта приёмки обеими сторонами.',
        'Deliverables are not deemed accepted until written acceptance is signed.',
        'Жұмыс тек актіге қол қойылған соң ғана қабылданған болып есептеледі.',
      ],
    },
    unilateral_terms: {
      traps: [
        'Орындаушы қызмет көрсету мерзімін біржақты ұзартуға құқылы.',
        'Исполнитель вправе в одностороннем порядке продлевать срок выполнения работ без согласия Заказчика.',
        'The provider may extend the delivery deadline unilaterally at its sole discretion.',
        'Компания өз қалауынша шарт талаптарын және кестені өзгерте алады.',
        'Vendor reserves the right to alter the scope and timeline without prior consent.',
      ],
      fair: [
        'Срок выполнения работ может быть продлён только по письменному соглашению обеих сторон.',
        'The delivery deadline may be extended due to the client’s delay or force majeure.',
        'Мерзім тек екі тараптың жазбаша келісімімен ғана ұзартылады.',
      ],
    },
    auto_renewal: {
      traps: [
        'Мерзім аяқталғанда шарт тағы бір жылға автоматты ұзартылады, клиент 30 күн бұрын бас тартпаса.',
        'Жазылым автоматты ұзарады және төлем картадан шешіледі.',
        'Subscription rolls over automatically for another year unless cancelled 30 days ahead.',
        'Договор автоматически продлевается на тот же срок без предварительного уведомления.',
        'Абонемент өздігінен жаңа мерзімге ұзарады, егер хабарламаса.',
      ],
      fair: [
        'Шарт автоматты түрде ұзартылмайды, ұзарту тек жазбаша келісіммен жасалады.',
        'There is no automatic renewal; the agreement ends on the expiry date.',
        'Договор не продлевается автоматически и прекращается по истечении срока.',
      ],
    },
    unpaid_rejection: {
      traps: [
        'The client may terminate at any time without paying for work already done.',
        'Заказчик вправе отказаться от договора без оплаты работ, уже выполненных Исполнителем.',
        'Тапсырыс беруші себебін түсіндірмей орындалған жұмысқа төлем жасамай қоя алады.',
        'Company may end the contract without pay for services already delivered.',
        'Оплата за фактически выполненные этапы не производится при отказе заказчика.',
      ],
      fair: [
        'При расторжении Заказчик оплачивает фактически выполненный объём работ в полном размере.',
        'Upon termination, the client pays in full for all work already completed.',
        'Шарт бұзылғанда нақты орындалған жұмыс толық төленеді.',
      ],
    },
    excessive_penalty: {
      traps: [
        'Работодатель вправе налагать штрафы в размере, определенном Работодателем.',
        'Компания назначает штрафы по своему усмотрению за любые нарушения.',
        'Жұмыс беруші айыппұл мөлшерін өз қалауынша белгілейді.',
        'The employer may impose fines determined solely by the employer.',
        'Late fees and penalties may be set by the company at its sole discretion.',
      ],
      fair: [
        'Пеня за просрочку составляет 0,1% в день, но не более 5% от суммы.',
        'No penalty or fine applies unless agreed in writing by both parties.',
        'Өсімпұл күніне 0,1%, бірақ жалпы соманың 10%-ынан аспайды.',
      ],
    },
    salary_assignment: {
      traps: [
        'As security, the borrower assigns all of her present and future salary to the lender.',
        'В обеспечение займа заёмщик передаёт в залог всю свою текущую и будущую зарплату.',
        'Қарыз алушы барлық қазіргі және болашақ жалақысын кепілге қояды.',
        'Borrower pledges 100% of future wages as collateral for this loan.',
        'Должник уступает кредитору право на весь будущий доход до погашения долга.',
      ],
      fair: [
        'Заработная плата не может быть передана в залог; удержания возможны только по решению суда.',
        'Wages may only be garnished by court order and never exceed 20%.',
        'Жалақыдан ұстау тек сот шешімімен ғана жүргізіледі.',
      ],
    },
  };

  for (const [ruleId, { traps, fair }] of Object.entries(cases)) {
    assert.equal(traps.length, 5, ruleId);
    assert.equal(fair.length, 3, ruleId);
    for (const clause of traps) {
      const ids = quickCheck(clause).map((f) => f.id);
      assert.ok(ids.includes(ruleId), `expected ${ruleId} for "${clause}", got ${JSON.stringify(ids)}`);
    }
    for (const clause of fair) {
      assert.deepEqual(quickCheck(clause), [], `fair lookalike for ${ruleId} must not trigger: "${clause}"`);
    }
  }

  // Exact Kazakh prepaid service check from report.
  assert.ok(quickCheck('Тапсырыс беруші 100% алдын ала төлем жасайды, алдын ала төлем қайтарылмайды.').some((f) => f.id === 'non_refundable'));
});

test('a careless expression cannot freeze the page on 60,000 characters', () => {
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
    // Usually 5 to 30 ms. The limit is far above that, for busy test machines.
    assert.ok(ms < 1_000, `60k scan took ${ms.toFixed(1)} ms`);
  }
});
