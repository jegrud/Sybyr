// Fast, offline, rule-based contract trap scan. Runs in the browser without AI
// and without sending any text off the device. Pattern matching only: it can
// miss unusual wording or misread context, and the interface states that clearly.

const NORMALIZE_SPACES = /[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g;
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;
// Cap each scanned sentence so malformed input without punctuation cannot slow regexes.
const MAX_SENTENCE_CHARS = 500;

function splitSentences(raw) {
  const clean = raw.replace(NORMALIZE_SPACES, ' ').replace(INVISIBLE, '');
  const out = [];
  for (const line of clean.split(/\r?\n+/)) {
    const trimmed = line.trim();
    if (trimmed.length < 15) continue;
    let start = 0;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      const next = trimmed[i + 1];
      const endOfSentence = (ch === '.' || ch === '!' || ch === '?') && (next === ' ' || next === '\t' || next === undefined);
      if (endOfSentence) {
        const piece = trimmed.slice(start, i + 1).trim();
        const isNumberPrefix = /^\d+(?:\.\d+)*\.$/.test(piece);
        const isShortAbbrev = /(?:^|\s)(?:г|ул|д|кв|пр|ст|п|ч|р|ж|көш|Mr|Mrs|Ms|Dr|No|Apt|St|Ave)\.$/i.test(piece);
        if (!isNumberPrefix && !isShortAbbrev && piece.length >= 15) {
          out.push(piece.slice(0, MAX_SENTENCE_CHARS));
          start = i + 1;
        }
      }
    }
    const tail = trimmed.slice(start).trim();
    if (tail.length >= 15) out.push(tail.slice(0, MAX_SENTENCE_CHARS));
  }
  return out;
}

// Extracts a daily rate percentage >= 1% while ignoring cap phrases like
// "не более 10%" (RU/EN prefix) and "10%-нан аспайды" (KK suffix).
function hasHighDailyPercent(sentence) {
  const daily = /(?:каждый день|в день|за день|әрбір күн|күніне|әр күн|each day|per day|a day|daily)/i;
  if (!daily.test(sentence)) return false;
  for (const match of sentence.matchAll(/(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g)) {
    const before = sentence.slice(Math.max(0, match.index - 24), match.index);
    const after = sentence.slice(match.index + match[0].length, match.index + match[0].length + 24);
    if (/(?:не более|не выше|максимум|но не свыше|at most|no more than|maximum|capped at|up to)\s*$/i.test(before)) {
      continue;
    }
    if (/^(?:-?(?:нан|нен|дан|ден|тан|тен))?\s*(?:аспайды|аспасын|артық емес)/i.test(after)) {
      continue;
    }
    const value = Number(match[1].replace(',', '.'));
    if (value >= 1) return true;
  }
  return false;
}

// Short notice periods (<= 7 days or <= 72 hours) paired with termination or eviction.
function hasShortNoticeTermination(sentence) {
  const terminate =
    /(?:расторг\p{L}*|высел\p{L}*|освобод\p{L}*|увол\p{L}*|бұз\p{L}*|шығар\p{L}*|босат\p{L}*|terminat\p{L}*|evict\p{L}*|vacat\p{L}*|dismiss\p{L}*)/iu;
  if (!terminate.test(sentence)) return false;
  if (/(?:немедленно|без предупреждения|без уведомления|без суда|ескертусіз|сотсыз|дереу|immediately|without notice|without warning|without court)/i.test(sentence)) {
    return /(?:односторонн|высел|шығар|evict|расторг|бұз|terminat|увол|dismiss)/i.test(sentence);
  }
  for (const match of sentence.matchAll(/(?<!\d)(\d{1,3})\s*(?:дн(?:я|ей|ень)|сут(?:ок|ки)|күн|days?)/gi)) {
    const days = Number(match[1]);
    if (days >= 1 && days <= 7) return true;
  }
  for (const match of sentence.matchAll(/(?<!\d)(\d{1,3})\s*(?:час(?:а|ов)?|сағат|hours?)/gi)) {
    const hours = Number(match[1]);
    if (hours >= 1 && hours <= 72) return true;
  }
  return false;
}

// High-precision trap detectors. Better to miss an unusual phrasing than raise
// false alarms on fair contracts.
const RULES = [
  {
    id: 'non_refundable',
    test: (s) =>
      /(?:депозит|залог|предоплат|оплат|аванс|кепіл(?:дік жарна|ақы)|төлем|deposit|payment|prepayment|fee)/i.test(s) &&
      /(?:не возвраща\p{L}*|возврату не подлеж|не подлеж\p{L}* возврат|қайтарылмайды|қайтаруға жатпайды|not refundable|non-?refundable|not refunded|no refunds?)/iu.test(s) &&
      !/(?:возвращается в течение|қайтарылады|is returned within)/i.test(s),
  },
  {
    id: 'unilateral_price',
    test: (s) =>
      /(?:арендн\p{L}* плат|цен[ауы]|тариф|ставк|вознагражден|зарплат|оклад|жалдау ақы|баға|сыйақы|жалақы|rent|price|rate|fee|salary)/iu.test(s) &&
      /(?:измен\p{L}*|повыс\p{L}*|повыш\p{L}*|увелич\p{L}*|сниз\p{L}*|сниж\p{L}*|уменьш\p{L}*|өзгерт\p{L}*|көтер\p{L}*|азайт\p{L}*|төмендет\p{L}*|change|raise|increase|reduce|cut|adjust)/iu.test(s) &&
      /(?:односторонн|в любое время|по своему усмотрению|уведомив .{0,25}за \d|на своём сайте|кез келген уақытта|өз қалауынша|біржақты|unilaterally|at any time|at its discretion|without consent)/iu.test(s) &&
      !/(?:не меняется|не изменяется|өзгермейді|only by written|только по (?:письменному )?согласию обеих)/i.test(s),
  },
  {
    id: 'short_termination',
    test: (s) =>
      hasShortNoticeTermination(s) &&
      !/(?:за 30 дн|30 күн|one month|30 days|обоюдн|взаимн)/i.test(s),
  },
  {
    id: 'excessive_penalty',
    test: (s) =>
      hasHighDailyPercent(s) ||
      (/(?:штраф|пеня|айыппұл|өсімпұл|penalty|fine)/i.test(s) &&
        /(?:за (?:один|1) день|бір күнге кешіксе|әр күн|for one day|for each day|за каждый день)/i.test(s) &&
        /\d{2,3}\s?\d{3}/.test(s)),
  },
  {
    id: 'early_repayment_fee',
    test: (s) =>
      /(?:досрочн\p{L}* погашен|мерзімінен бұрын өтеу|early repayment)/iu.test(s) &&
      /(?:комисси\p{L}*|штраф|айыппұл|fee|penalty)/iu.test(s) &&
      /(?<!\d)(?:[1-9]\d)\s*%/i.test(s),
  },
  {
    id: 'entry_without_notice',
    test: (s) =>
      /(?:входить|заходить|посещать|проникать|кіруге|кіре алады|enter(?:ing)? the)/i.test(s) &&
      /(?:без предупреждения|без уведомления|без согласия|в любое время|ескертусіз|келісімсіз|without warning|without notice|without consent|at any time)/i.test(s) &&
      !/(?:по согласованию|предупредив за 24|24 сағат бұрын|24 hours.? notice)/i.test(s),
  },
  {
    id: 'major_repairs',
    test: (s) =>
      /(?:капитальн\p{L}* ремонт|күрделі жөндеу|major repairs)/iu.test(s) &&
      /(?:арендатор|наниматель|жалға алушы|tenant|lessee)/i.test(s) &&
      !/(?:оплачивает арендодатель|выполняет и оплачивает арендодатель|жалға беруші .{0,25}жүргізеді|landlord pays for major)/i.test(s),
  },
  {
    id: 'full_remaining_term',
    test: (s) =>
      /(?:досрочн\p{L}*|ранее срока|мерзімінен бұрын|moves? out early|leaves? early|early termination)/iu.test(s) &&
      /(?:весь оставш\p{L}* срок|за весь срок|қалған мерзімнің барлығы|entire remaining term|full remaining term|balance of the term)/iu.test(s),
  },
  {
    id: 'unpaid_probation',
    test: (s) =>
      /(?:испытательн\p{L}* срок|сынақ мерзім|probation)/iu.test(s) &&
      /(?:не оплачива\p{L}*|без оплаты|ақысыз|төленбей\p{L}*|unpaid|not paid|without pay)/iu.test(s) &&
      !/(?:is paid|оплачивается в|толық төленеді)/i.test(s),
  },
  {
    id: 'unpaid_overtime',
    test: (s) =>
      /(?:сверхурочн\p{L}*|переработк|выходн\p{L}* и праздничн|үстеме жұмыс|артық жұмыс|демалыс күн|overtime|weekends and holidays)/iu.test(s) &&
      /(?:не оплачива\p{L}*|без (?:дополнительной )?оплаты|ақысыз|қосымша төленбей|төленбей\p{L}*|unpaid|not paid|without (?:extra |additional )?pay|no (?:extra |additional )?compensation)/iu.test(s) &&
      !/(?:is paid|оплачивается в|төленеді)/i.test(s),
  },
  {
    id: 'delay_salary',
    test: (s) =>
      /(?:зарплат|заработн\p{L}* плат|выплат|жалақы|еңбекақы|salary|wages)/iu.test(s) &&
      /(?:задержать|задерживать|отложить|кешіктіруге|кешіктіре|delay payment|withhold salary|withhold wages)/i.test(s) &&
      !/(?:пен[юя]|штраф|penalty required by law|өсімпұл)/i.test(s),
  },
  {
    id: 'exit_penalty',
    test: (s) =>
      /(?:при увольнении|ранее \d+ лет|до окончания срока|жұмыстан шыққан|мерзімінен бұрын шықса|upon resignation|if the employee leaves)/i.test(s) &&
      /(?:выплачива\p{L}*|возмеща\p{L}*|штраф|төлейді|өтейді|айыппұл|must pay|pays? a penalty|reimburs)/iu.test(s) &&
      /(?:\d{2,3}\s?\d{3}|обучени|оқыту|training|penalty|штраф|айыппұл)/i.test(s),
  },
  {
    id: 'non_compete',
    test: (s) =>
      /(?:после увольнения|после расторжения|после окончания|жұмыстан шыққаннан кейін|шарт аяқталғаннан кейін|after leaving|after termination)/i.test(s) &&
      /(?:не вправе работать|запрещается работать|не может работать|жұмыс істеуге құқығы жоқ|жұмыс істемеуге|тыйым салынады|may not work|shall not work|prohibited from working|not compete)/i.test(s),
  },
  {
    id: 'no_fault_liability',
    test: (s) =>
      /(?:независимо от вины|без учёта вины|без учета вины|поровну .{0,30}зарплат|кінәсіне қарамастан|кінәсі болмаса да|regardless of fault|irrespective of fault|without proof of fault)/i.test(s),
  },
  {
    id: 'sole_home_collateral',
    test: (s) =>
      /(?:залог|кепіл|collateral|security|mortgage)/i.test(s) &&
      /(?:единственн\p{L}* (?:квартир|жиль)|жалғыз (?:пәтер|баспана|үй)|only (?:home|apartment|residence)|sole residence)/iu.test(s),
  },
  {
    id: 'debt_acceleration',
    test: (s) =>
      /(?:просрочк|кешіктір|overdue|delay)/i.test(s) &&
      /(?:всей суммы немедленно|досрочн\p{L}* возврат\p{L}* всей|бүкіл соманы дереу|entire (?:sum|amount|balance) immediately|full (?:sum|amount|balance) immediately)/iu.test(s),
  },
  {
    id: 'auto_renewal',
    test: (s) =>
      /(?:автоматически продлева|автопродлени|автоматты түрде ұзарт|renews? automatically|automatically renews?|auto-?renew)/i.test(s) &&
      /(?:без уведомления|без предупреждения|списыва|ескертусіз|without notice|charged|deducted|без согласия)/i.test(s),
  },
  {
    id: 'waiver_of_claims',
    test: (s) =>
      /(?:отказыва\p{L}* от (?:всех |любых )?(?:претензий|требований|права на суд)|отказ от претензий|талап(?:тар)? қоюдан бас тарт|шағымданудан бас тарт|waives? (?:all |any )?(?:claims|right to sue))/iu.test(s),
  },
  {
    id: 'privacy_abuse',
    test: (s) =>
      /(?:сообщать о долге|передавать сведения о долге|туыстарына|көршілеріне|продавать .{0,30}(?:контакт|данн)|сатуға құқылы|sell .{0,30}(?:contact|personal data|details)|disclose .{0,25}debt .{0,25}(?:relatives|employer|neighbours))/i.test(s) &&
      !/(?:не передаются третьим|not passed to third|not sold|не прода)/i.test(s),
  },
  {
    id: 'unilateral_terms',
    test: (s) =>
      /(?:заменять преподавателей|изменять .{0,30}(?:программ|условия|обязанност)|менять условия .{0,25}без согласия|шарт талаптарын біржақты өзгерт|replace .{0,30}at its discretion|change .{0,25}terms .{0,25}(?:unilaterally|without consent|at its discretion))/i.test(s) &&
      /(?:без компенсации|по своему усмотрению|без согласия|біржақты|өз қалауынша|without compensation|at its discretion|without consent)/i.test(s),
  },
  {
    id: 'unpaid_rejection',
    test: (s) =>
      /(?:без объяснения причин|по своему усмотрению|не понравит|себебін түсіндірмей|without giving reasons|at (?:its|the client.?s) sole discretion)/i.test(s) &&
      /(?:не оплачива|отказаться от оплаты|отказать в приёмке|отказать в приемке|төлемеуге|қабылдамауға|without pay|refuse payment|reject the work)/i.test(s),
  },
  {
    id: 'unlimited_revisions',
    test: (s) =>
      /(?:неограниченн\p{L}* (?:количеств\p{L}* )?(?:правок|доработок)|шектеусіз түзету|unlimited revisions?)/iu.test(s) &&
      /(?:бесплатно|без (?:дополнительной )?оплаты|тегін|қосымша ақысыз|free of charge|at no (?:extra |additional )?cost|without (?:extra |additional )?pay)/i.test(s),
  },
  {
    id: 'distant_court',
    test: (s) =>
      /(?:суд|арбитраж|сот|court|arbitration)/i.test(s) &&
      /(?:сейшел|кипр|панам|кайман|делавэр|seychelles|cyprus|panama|cayman|delaware)/i.test(s),
  },
  {
    id: 'withhold_documents',
    test: (s) =>
      /(?:удерживать|изымать|не возвращать|забирать|ұстап қалу|ұстауға|тартып алу|withhold|retain|confiscate|hold)/i.test(s) &&
      /(?:паспорт|удостоверени|трудовую книжку|документы|құжаттар|жеке куәлі|төлқұжат|passport|id card|identity document)/i.test(s),
  },
];

// Scans contract text locally and returns exact-quote findings: [{ id, quote }].
export function quickCheck(source) {
  if (typeof source !== 'string' || source.trim().length < 20) return [];
  const sentences = splitSentences(source);
  const findings = [];
  const seenIds = new Set();

  for (const sentence of sentences) {
    for (const rule of RULES) {
      if (seenIds.has(rule.id)) continue;
      if (rule.test(sentence)) {
        seenIds.add(rule.id);
        findings.push({ id: rule.id, quote: sentence });
      }
    }
  }
  return findings;
}

export const QUICK_RULE_IDS = RULES.map((rule) => rule.id);
