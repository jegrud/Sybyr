// Fast, offline, rule-based contract trap scan. Runs in the browser without AI
// and without sending any text off the device. Matches semantic parts (object,
// action, condition, and fair-clause guards) across RU, KK, and EN so unseen
// phrasings are caught without raising alarms on fair agreements.

const NORMALIZE_SPACES = /[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g;
// Zero-width, soft-hyphen, and BiDi formatting marks that can disguise words or split tokens.
const INVISIBLE = /[\u00ad\u034f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
// Cap each scanned chunk so malformed input without punctuation cannot slow regexes,
// while sliding over long comma-separated sentences instead of dropping their tail.
const MAX_CLAUSE_CHARS = 500;
const CHUNK_STEP = 380;
const MAX_CHUNKS_PER_PARAGRAPH = 350;
const MIN_CLAUSE_CHARS = 10;

// Confusable single-letter swaps across Cyrillic, Latin, and Greek.
const TO_CYRILLIC = {
  a: 'а', A: 'А', b: 'в', B: 'В', c: 'с', C: 'С', e: 'е', E: 'Е',
  h: 'н', H: 'Н', i: 'і', I: 'І', k: 'к', K: 'К', m: 'м', M: 'М',
  o: 'о', O: 'О', p: 'р', P: 'Р', t: 'т', T: 'Т', x: 'х', X: 'Х',
  y: 'у', Y: 'У',
  α: 'а', Α: 'А', β: 'в', Β: 'В', ε: 'е', Ε: 'Е', Η: 'Н', ι: 'і', Ι: 'І',
  κ: 'к', Κ: 'К', μ: 'м', Μ: 'М', Ν: 'Н', ο: 'о', Ο: 'О', ρ: 'р', Ρ: 'Р',
  τ: 'т', Τ: 'Т', υ: 'у', χ: 'х', Χ: 'Х',
};
const TO_LATIN = {
  а: 'a', А: 'A', в: 'B', В: 'B', е: 'e', Е: 'E', і: 'i', І: 'I',
  к: 'k', К: 'K', м: 'm', М: 'M', н: 'h', Н: 'H', о: 'o', О: 'O',
  р: 'p', Р: 'P', с: 'c', С: 'C', т: 't', Т: 'T', у: 'y', У: 'Y',
  х: 'x', Х: 'X',
  α: 'a', Α: 'A', β: 'B', Β: 'B', ε: 'e', Ε: 'E', Η: 'H', ι: 'i', Ι: 'I',
  κ: 'k', Κ: 'K', μ: 'm', Μ: 'M', Ν: 'N', ο: 'o', Ο: 'O', ρ: 'p', Ρ: 'P',
  τ: 't', Τ: 'T', υ: 'y', χ: 'x', Χ: 'X',
};
// Whole-word Latin/Greek lookalikes that visually pass for Cyrillic inside Russian/Kazakh text.
const WHOLE_LOOKALIKE_CYR =
  /(?<=\p{Script=Cyrillic}[\s,(«"]{1,3})(?:[ABCEHKMOPTXYΑΒΕΗΙΚΜΝΟΡΤΧ]{2,8}|[ABCEHKMOPTXYΑΒΕΗΙΚΜΝΟΡΤΧ][aceikopxyαβεικμορτυχ]{1,7}|[aceikopxyαβεικμορτυχ]{1,8})(?=[\s,.;)»"]{1,3}\p{Script=Cyrillic})/gu;
const HARMLESS_LATIN_SHORT =
  /^(?:[IVX]+|IT|IP|AI|OK|API|KPI|BI|HR|PR|PM|AM|KM|CM|MM|TV|PC|MB|GB|TB|CO|TO|AT|BY|OR|IN|ON|OF|NO|ME|MY|WE|UP|US|UK|EU|KZ)$/;

function dominantScript(text) {
  const cyr = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const lat = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (cyr > lat * 2) return 'cyr';
  if (lat > cyr * 2) return 'lat';
  return null;
}

// Rewrites mixed-alphabet and disguised lookalike words to their surrounding script
// so Latin/Greek lookalikes or zero-width splits cannot bypass rules.
export function foldHomoglyphs(text) {
  const cleaned = String(text ?? '').replace(INVISIBLE, '');
  const dominant = dominantScript(cleaned);
  // A whole word can be disguised too: Latin "HE" or "He" between Cyrillic words is "НЕ"/"Не".
  const whole = cleaned.replace(WHOLE_LOOKALIKE_CYR, (word) =>
    HARMLESS_LATIN_SHORT.test(word) ? word : [...word].map((ch) => TO_CYRILLIC[ch] ?? ch).join(''),
  );
  return whole.replace(/\p{L}+/gu, (word) => {
    const cyr = word.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
    const lat = word.match(/[A-Za-z]/g)?.length ?? 0;
    const grk = word.match(/\p{Script=Greek}/gu)?.length ?? 0;
    const scripts = Number(cyr > 0) + Number(lat > 0) + Number(grk > 0);
    if (scripts < 2) {
      if (grk > 0 && dominant) {
        const map = dominant === 'cyr' ? TO_CYRILLIC : TO_LATIN;
        return [...word].map((ch) => map[ch] ?? ch).join('');
      }
      return word;
    }
    const target = dominant ?? (cyr >= lat ? 'cyr' : 'lat');
    const map = target === 'cyr' ? TO_CYRILLIC : TO_LATIN;
    return [...word].map((ch) => map[ch] ?? ch).join('');
  });
}

// Lists unique words that mix alphabets (Cyrillic/Latin/Greek) or disguise a whole
// Cyrillic word in lookalike letters (e.g. "Дeпозит", "Д\u200Beпозит", "He", "HE").
export function findMixedScriptWords(text, limit = 12) {
  const cleaned = String(text ?? '').replace(INVISIBLE, '');
  const found = new Set();
  const add = (word) => {
    if (found.size < limit) found.add(word);
  };
  for (const [word] of cleaned.matchAll(/\p{L}+/gu)) {
    const scripts =
      Number(/\p{Script=Cyrillic}/u.test(word)) +
      Number(/[A-Za-z]/.test(word)) +
      Number(/\p{Script=Greek}/u.test(word));
    if (scripts >= 2) {
      add(word);
      if (found.size >= limit) return [...found];
    }
  }
  if (dominantScript(cleaned) === 'cyr') {
    for (const [word] of cleaned.matchAll(WHOLE_LOOKALIKE_CYR)) {
      if (HARMLESS_LATIN_SHORT.test(word)) continue;
      add(word);
      if (found.size >= limit) break;
    }
  }
  return [...found];
}

// A new clause starts here even in the middle of a sentence. Numbers of the sentence itself
// ("1.5 percent", "01.09.2026") and references ("see п. 4.2") only happen to start a line.
const AMOUNT_UNIT =
  '(?:Тенге|Теңге|Тг|Руб|Доллар|Евро|Процент|Пайыз|Дн|День|Күн|Недел|Апта|Месяц|Ай|Год|Лет|Жыл|Час|Сағат|Tenge|Dollar|Percent|Day|Week|Month|Year|Hour)';
const CLAUSE_LINE_STARTS = [
  /^\d{1,3}(?:\.\d{1,3})*[.)](?!\d)/u,
  new RegExp(`^[1-9]\\d?(?:\\.[1-9]\\d?){1,3}\\s+(?!${AMOUNT_UNIT})["«(]?\\p{Lu}(?:\\p{Ll}|\\s)`, 'u'),
  /^(?:[-–—•·]|\p{L}\))\s+/u,
  /^(?:П\.|Пункт|ПУНКТ|Ст\.|Статья|СТАТЬЯ|Раздел|РАЗДЕЛ|Тармақ|ТАРМАҚ|Бөлім|БӨЛІМ|Clause|CLAUSE|Section|SECTION|Article|ARTICLE)\s*\d/u,
];
// A full stop after these does not end a sentence. One letter is an initial or "г.", "д.".
const ABBREVIATION =
  /(?<!\p{L})(?:\p{L}|ул|кв|пр|просп|пер|мкр|корп|стр|оф|обл|тел|им|пп|ст|см|руб|тг|көш|үй|пәт|no|mr|mrs|ms|dr|st|apt|ave|tel)\.$/iu;
const TOP_HEADING =
  /^\s*(?:\d+\.\s+[\p{Lu}][\p{L}\s-]{1,48}|[\p{Lu}\d№«»"'().,\s-]{4,80})$/u;

// Rejoins soft-wrapped lines from PDF/Word copies into logical paragraphs while
// preserving blank lines, headings, and numbered clauses.
export function joinWrappedLines(raw) {
  const lines = String(raw ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let current = '';

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed) out.push(trimmed);
    current = '';
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (!current) {
      current = line;
      continue;
    }
    const prevIsBareNumber = /^\s*\d+(?:\.\d+)*[.)]\s*$/.test(current);
    const startsClause = CLAUSE_LINE_STARTS.some((pattern) => pattern.test(line));
    const prevEnded = /[.!?;:]\s*$/.test(current) && !prevIsBareNumber && !ABBREVIATION.test(current.slice(-12));
    const startsUpperOrDigit = /^[\p{Lu}\d«"'(]/u.test(line);
    const lineAllCaps = /\p{Lu}/u.test(line) && !/\p{Ll}/u.test(line);
    const prevIsAllCapsHeading =
      current.length <= 80 && /\p{Lu}/u.test(current) && !/\p{Ll}/u.test(current) && !lineAllCaps;
    const prevIsSectionHeading =
      current.length <= 60 && TOP_HEADING.test(current) && !/[.,;:]$/.test(current) && !/^\d+\.\d+/.test(current) && !lineAllCaps;

    if (!prevIsBareNumber && (startsClause || (prevEnded && startsUpperOrDigit) || prevIsAllCapsHeading || prevIsSectionHeading)) {
      flush();
      current = line;
    } else {
      current = current.endsWith('-') && !current.endsWith(' -')
        ? `${current.slice(0, -1)}${line}`
        : `${current} ${line}`;
    }
  }
  flush();
  return out;
}

// Normalizes case and typography for matching while leaving original text intact for verbatim quotes.
function normalizeForMatch(text) {
  return foldHomoglyphs(text)
    .replace(NORMALIZE_SPACES, ' ')
    .replace(INVISIBLE, '')
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐–—−]/g, '-')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

// Adds a sentence to `out`, sliding overlapping 500-char windows for very long
// comma-separated sentences so traps past character 500 are never silently dropped.
function pushClauseChunks(out, piece) {
  if (piece.length <= MAX_CLAUSE_CHARS) {
    out.push({ quote: piece, norm: normalizeForMatch(piece) });
    return;
  }
  let added = 0;
  for (let offset = 0; offset < piece.length && added < MAX_CHUNKS_PER_PARAGRAPH; offset += CHUNK_STEP) {
    let from = offset;
    if (from > 0) {
      const space = piece.indexOf(' ', from);
      if (space !== -1 && space - from < 40) from = space + 1;
    }
    const quote = piece.slice(from, from + MAX_CLAUSE_CHARS).trim();
    if (quote.length >= MIN_CLAUSE_CHARS) {
      out.push({ quote, norm: normalizeForMatch(quote) });
      added += 1;
    }
    if (from + MAX_CLAUSE_CHARS >= piece.length) break;
  }
}

// Splits text into { quote, norm } clauses after rejoining PDF/Word line wraps.
function splitClauses(raw) {
  const out = [];
  for (const paragraph of joinWrappedLines(raw)) {
    const trimmed = paragraph.trim();
    if (trimmed.length < MIN_CLAUSE_CHARS) continue;
    let start = 0;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      const next = trimmed[i + 1];
      const isSentenceEnd =
        (ch === '.' || ch === '!' || ch === '?') &&
        (next === ' ' || next === '\t' || next === '\u00a0' || next === undefined);
      const isSemicolon = ch === ';';
      if (!isSentenceEnd && !isSemicolon) continue;
      const piece = trimmed.slice(start, i + 1).trim();
      const isNumberPrefix = /^\d+(?:\.\d+)*\.$/.test(piece);
      const isShortAbbrev =
        /(?:^|\s)(?:г|ул|д|кв|пр|ст|п|ч|р|ж|т|көш|Mr|Mrs|Ms|Dr|No|Apt|St|Ave|etc|e\.g|i\.e)\.$/i.test(piece);
      if (!isNumberPrefix && !isShortAbbrev && piece.length >= MIN_CLAUSE_CHARS) {
        pushClauseChunks(out, piece);
        start = i + 1;
      }
    }
    const tail = trimmed.slice(start).trim();
    if (tail.length >= MIN_CLAUSE_CHARS) pushClauseChunks(out, tail);
  }
  return out;
}

// ---- Reusable semantic building blocks (lowercase RU / KK / EN) ----

const MUTUAL_CONSENT =
  /(?:обе(?:им|их|ими)?\s+сторон|обоих\s+сторон|двух\s+сторон|взаимн[а-я]*\s+(?:согласи|соглашени|договоренност|решени)|обоюдн[а-я]*\s+(?:согласи|соглашени|решени)|дополнительн[а-я]*\s+соглашени[а-я]*\s+(?:обеих\s+)?сторон|по\s+(?:письменному\s+|обоюдному\s+|взаимному\s+)?соглашению(?:\s+(?:обеих\s+)?сторон)?|по\s+(?:письменному\s+|обоюдному\s+|взаимному\s+)?согласию(?:\s+(?:обеих\s+)?сторон)?|только\s+(?:с\s+(?:письменного\s+)?согласия|по\s+(?:письменному\s+)?соглашению|по\s+согласованию)|с\s+письменного\s+согласия\s+(?:обеих\s+сторон|другой\s+стороны|арендатора|работника|заемщика|клиента|исполнителя)|екі\s+тарап|тараптардың\s+(?:өзара\s+|жазбаша\s+)?келісім|өзара\s+келісім|екі\s+жақтың\s+(?:жазбаша\s+)?келісім|қосымша\s+келісім(?:мен|\s+арқылы)|тек\s+(?:жазбаша\s+)?келісім(?:мен|імен)|both\s+parties|by\s+(?:mutual\s+)?(?:written\s+)?(?:agreement|consent|addendum)|mutual(?:ly)?\s+(?:agreed|agree|consent|written)|only\s+(?:in\s+writing|by\s+(?:mutual\s+)?(?:written\s+)?(?:agreement|consent)|with\s+(?:the\s+)?(?:written\s+)?consent)|written\s+(?:agreement|consent|addendum)\s+(?:of|signed\s+by)\s+(?:both|the\s+other)|signed\s+by\s+both\s+parties)/;

const STRONG_PARTY =
  /(?:арендодател|наймодател|собственник|владел|хозяин|работодател|займодав|кредитор|компани|организаци|исполнител|поставщик|продав|клуб|школ|оператор|заказчик|жалға\s+беруші|меншік\s+иесі|пәтер\s+иесі|иесі|жұмыс\s+беруші|қарыз\s+беруші|несие\s+беруші|компания|ұйым|мектеп|тапсырыс\s+беруші|\blandlord\b|\blessor\b|\bowner\b|\bemployer\b|\blender\b|\bcreditor\b|\bcompany\b|\bprovider\b|\bschool\b|\bclub\b|\bseller\b|\bvendor\b|\boperator\b|\bclient\b)/;

// ---- 1. Non-refundable deposit / prepayment ----

const DEPOSIT_OBJ =
  /(?:депозит|залог(?:ов[а-я]*\s+сумм)?|задат[оа]к|обеспечительн[а-я]*\s+(?:плат|взнос|сумм|депозит)|сумм[а-я]*\s+обеспечени|гарантийн[а-я]*\s+(?:взнос|плат|сумм|депозит)|страхов[а-я]*\s+(?:депозит|взнос)|(?:100\s*%\s*)?(?:предоплат|аванс)|100\s*%\s*(?:оплат|стоимост|төлем|payment|upfront)|полн[а-я]*\s+(?:предоплат|аванс)|внесенн[а-я]*\s+(?:сумм|средств|оплат|деньг|плат)|уплаченн[а-я]*\s+(?:сумм|средств|деньг)|оплат[а-я]*\s+за\s+(?:абонемент|курс|обучени|услуг)|деньг[аи]|денежн[а-я]*\s+средств|кепілақы|кепілдік\s+(?:жарна|төлем|сома|ақы)|кепіл\s+(?:сома|ақша|жарна)|(?:толық\s+|100\s*%\s*)?алдын\s+ала\s+(?:100\s*%\s*)?төле(?:м|нген|неді|н)|төленген\s+(?:сома|ақша|қаражат)|төлеген\s+(?:сома|ақша|қаражат)|ақша(?:\s+қаражат)?|security\s+deposit|\bdeposit\b|\bretainer\b|\bprepayment\b|advance\s+(?:payment|fee)|upfront\s+(?:payment|fee)|full\s+(?:upfront\s+)?payment|down\s+payment|booking\s+fee|paid\s+(?:amount|sum|fees?)|\bpayments?\b|\bfees?\b|\bmoney\b|\bfunds\b)/;

const FORFEIT_DIRECT =
  /(?:не\s+возвраща|возврату\s+не\s+подлеж|не\s+подлеж[а-я]*\s+(?:возврату|возмещению|компенсации)|возврат\s+.{0,20}не\s+(?:предусмотрен|производится|допускается)|обратно\s+не\s+(?:выдается|выдаются|возвраща|выплачива|передается)|назад\s+не\s+(?:выдается|возвраща)|не\s+(?:выдается|отдается|отдад|верн[а-я]*|компенсируется)|без\s+(?:права\s+)?возврата|невозвратн|не\s+выплачива[а-я]*\s+обратно|сгора[а-я]*|аннулиру[а-я]*|обраща[а-я]*\s+в\s+доход|признается\s+штрафом|засчитыва[а-я]*\s+(?:в\s+качестве|как)\s+штраф|засчитыва[а-я]*\s+в\s+пользу|утрачива[а-я]*|теря[а-я]*\s+(?:право\s+на\s+)?(?:депозит|залог|задаток|предоплат|аванс|взнос)|қайтарылмай|қайтаруға\s+жатпай|қайтарылуға\s+жатпай|қайтару\s+(?:қарастырылмаған|мүмкін\s+емес)|кері\s+(?:қайтарылмай|берілмей)|қайтарып\s+бер(?:іл)?мей|қайтармай|күйіп\s+кетеді|жойылады|айыппұл\s+(?:ретінде|есебіне)\s+(?:қалады|ұсталады|алынады)|non-?refundable|not\s+(?:be\s+)?refund(?:ed|able)|cannot\s+be\s+refunded|no\s+refunds?|(?:will|shall|is|are)\s+not\s+(?:be\s+)?(?:returned|paid\s+back|given\s+back)|never\s+(?:be\s+)?(?:returned|refunded|paid\s+back)|no\s+part\s+of\s+.{0,35}(?:paid\s+back|returned|refunded)|loses?\s+(?:the\s+)?(?:security\s+)?(?:deposit|retainer|prepayment)|(?<!non[- ]?)(?<!not\s+)\bforfeit)/;

const FORFEIT_KEPT_BY_OTHER =
  /(?:(?:остается|останется|переходит|поступает|уходит|удерживается)\s+(?:в\s+(?:полном\s+объеме\s+)?(?:собственност|распоряжени|доход|пользу)[а-я]*\s+)?(?:у\s+)?(?:нас|меня|второй\s+стороны|арендодател|собственник|наймодател|хозяин|исполнител|продав|клуб|школ|организаци|компани|владельц)|(?:оставля|оставить|удержива|удержать|забира|забрать)[а-я]*\s+.{0,30}(?:у\s+себя|себе|в\s+полном\s+объеме|полностью|целиком|в\s+качестве\s+(?:штрафа|неустойки)|в\s+счет\s+штрафа)|(?:полностью|целиком|в\s+полном\s+объеме|без\s+остатка)\s+(?:удержива|остается|переходит|изыма)|(?:бізде|жалға\s+беруші(?:де|ге|нің\s+(?:меншігінде|қарамағында|пайдасына))|меншік\s+иесі(?:нде|не)|пәтер\s+иесі(?:нде|не)|иесі(?:нде|не)|орындаушы(?:да|ға)|компания(?:да|ға)|мектеп(?:те|ке)|клуб(?:та|қа)|сатушы(?:да|ға)|өзінде|өзіне)\s+(?:қалады|қалдыр|сақталады|өтеді|алынады)|(?:толығымен|толықтай|толық\s+көлемде|түгелдей)\s+(?:ұстап\s+қал|ұсталып\s+қал|ұсталады|қалады|қалдырылады)|(?:kept|retained|held)\s+(?:in\s+full\s+)?(?:by\s+(?:us|the\s+(?:landlord|owner|lessor|company|school|club|provider|seller|vendor))|as\s+a\s+(?:penalty|fine|fee))|(?:remains?|becomes?)\s+(?:with\s+(?:us|the\s+(?:landlord|owner|lessor|company|school|club|provider))|(?:the\s+)?property\s+of\s+the\s+(?:landlord|owner|lessor|company))|(?:we|landlord|owner|lessor|company|school|club|provider|seller|vendor)\s+(?:(?:may|can|shall|will|is\s+entitled\s+to|has\s+the\s+right\s+to)\s+)?(?:keeps?|retains?|holds?)\s+(?:the\s+)?(?:entire\s+|full\s+|whole\s+)?(?:security\s+)?(?:deposit|retainer|prepayment|advance|payment|fee))/;

// Fair deduction from deposit: partial deduction only for proven/documented damage or unpaid bills.
const FAIR_DAMAGE_DEDUCT =
  /(?:за\s+вычетом|в\s+размере\s+(?:причиненн[а-я]*\s+|подтвержденн[а-я]*\s+|фактическ[а-я]*\s+)?(?:ущерб|убытк|долг|задолженност)|покрыти[а-я]*\s+(?:подтвержденн[а-я]*\s+|фактическ[а-я]*\s+)?(?:ущерб|убытк|долг|коммунальн)|стоимост[а-я]*\s+(?:поврежденн|сломанн|испорченн|ремонта\s+поврежденн)|подтвержденн[а-я]*\s+актом|по\s+акту\s+.{0,25}ущерб|фактически\s+причиненн|расталған\s+(?:залал|шығын)|актімен\s+расталған|коммуналдық\s+берешек|залал\s+сомасын\s+шегеріп|(?:minus|less|deduct[a-z]*|cover[a-z]*)\s+.{0,30}(?:proven|documented|actual|verified|unpaid\s+(?:rent|utilities|bills)|damage\s+beyond)|beyond\s+(?:normal|ordinary)\s+wear\s+and\s+tear)/;

const DEPOSIT_RETURNED_FAIR =
  /(?:возвраща[а-я]*\s+(?:арендатору|нанимателю|клиенту|в\s+течение|после|в\s+день|полностью)|подлежит\s+возврату|қайтарылады|қайтаруға\s+міндетті|(?:is|will\s+be|shall\s+be)\s+(?:returned|refunded)\s+(?:within|upon|after|in\s+full|to\s+the))/;

const UNCONDITIONAL_OR_CONTRAST =
  /(?:ни\s+при\s+каких|при\s+любом|в\s+любом\s+случае|при\s+досрочном|даже\s+при|но\s+|однако\s+|ешқандай\s+жағдайда|кез\s+келген\s+себеппен|бірақ\s+|алайда\s+|under\s+any\s+circumstances|for\s+any\s+reason|even\s+if|but\s+|however|upon\s+early|leaves?\s+early|moves?\s+out\s+early)/;

const FORFEIT_NEGATED =
  /(?:не\s+вправе\s+(?:удерживать|оставлять|забирать)|запреща[а-я]*\s+(?:удерживать|оставлять)|не\s+удержива[а-я]*|ұстап\s+қалуға\s+(?:құқығы\s+жоқ|тыйым)|ұсталмайды|non[- ]?forfeit|(?:may|shall|can|will|is|are)\s+not\s+(?:be\s+)?(?:keep|kept|retain(?:ed)?|withhold|withheld|forfeit(?:ed)?))/;

function hasNonRefundableDeposit(s) {
  if (!DEPOSIT_OBJ.test(s)) return false;
  if (FORFEIT_NEGATED.test(s)) return false;
  const direct = FORFEIT_DIRECT.test(s);
  const kept = FORFEIT_KEPT_BY_OTHER.test(s);
  if (!direct && !kept) return false;
  if (FAIR_DAMAGE_DEDUCT.test(s) && !direct && !UNCONDITIONAL_OR_CONTRAST.test(s)) return false;
  if (DEPOSIT_RETURNED_FAIR.test(s) && !direct && !UNCONDITIONAL_OR_CONTRAST.test(s)) return false;
  return true;
}

// ---- 2. Unilateral price / rent / rate / salary change ----

const PRICE_OBJ =
  /(?:арендн[а-я]*\s+плат|аренд[уаы](?![а-я])|плат[ауые]\s+за\s+(?:квартир|жиль|проживани|аренд|обучени|услуг|курс)|размер[а-я]*\s+(?:аренды|платы|оплаты|вознаграждения|тарифа|ставки|зарплаты|оклада)|цен[ауыеой]|стоимост|тариф|ставк|вознагражден|зарплат|заработн[а-я]*\s+плат|оклад|оплат[а-я]*\s+(?:труда|услуг|аренды|проживания)|ежемесячн[а-я]*\s+(?:плат|оплат|взнос)|абонентск[а-я]*\s+плат|жалдау\s+ақы|пәтерақы|пәтер(?:дің)?\s+баға|баға|құн[а-яәғқңөұүһі]*|мөлшерлеме|сыйақы|жалақы|еңбекақы|айлық\s+(?:төлем|ақы)|қызмет\s+ақы|төлем\s+мөлшер|\brent(?:al)?\b|\bpric(?:e|es|ing)\b|\bcosts?\b|\brates?\b|\btariffs?\b|\bfees?\b|\bcharges?\b|\btuition\b|\bmonthly\s+(?:payment|fee|rate)\b|\bsubscription\b|\bsalar(?:y|ies)\b|\bwages?\b|\bpay\b|\bcompensation\b|\bremuneration\b)/;

const PRICE_CHANGE_ACT =
  /(?:измен|меня[а-я]*|повыс|повыш|подн|подним|увелич|выраст|возраст|подорожа|сниз|сниж|уменьш|уреза|сократ|пересмотр|пересматр|пересчит|корректир|индексир|устанавлива[а-я]*\s+нов|установ[а-я]*\s+нов|өзгерт|көтер|өсір|арттыр|жоғарылат|ұлғайт|қымбатта|азайт|төмендет|қысқарт|қайта\s+қара|қайта\s+есепте|түзет|жаңа\s+(?:баға|тариф|мөлшер)\s+белгіле|\bchang[a-z]*|\brais[a-z]*|\bincreas[a-z]*|\bhik[a-z]*|\bgo\s+up\b|\breduc[a-z]*|\bcut[a-z]*|\blower[a-z]*|\bdecreas[a-z]*|\badjust[a-z]*|\brevis[a-z]*|\bmodif[a-z]*|\balter[a-z]*|\brecalculat[a-z]*|\bupdat[a-z]*|\bset\s+new\b)/;

const UNILATERAL_MARKER =
  /(?:односторонн|в\s+любое\s+время|в\s+любой\s+(?:момент|день)|по\s+(?:своему|собственному)\s+усмотрению|без\s+(?:предварительного\s+)?(?:согласи|согласовани|уведомлени|предупреждени|объяснения)|на\s+(?:своем\s+)?сайте|путем\s+публикац|опубликовав|разместив\s+.{0,25}на\s+сайте|в\s+уведомительном\s+порядке|простым\s+уведомлением|(?:уведомив|предупредив|известив|сообщив)\s+.{0,30}за\s+(?:\d+|один|два|три|четыре|пять|несколько|сутки|неделю)|оставля[а-я]*\s+за\s+собой\s+право|по\s+решению\s+(?:арендодател|работодател|компани|организаци|займодавц|исполнител|поставщик|школ|клуб)|біржақты|бір\s+жақты|кез\s+келген\s+(?:уақытта|сәтте|күні)|өз\s+(?:қалауынша|қалауы\s+бойынша|еркімен|шешімімен|қарауынша)|келісім(?:ін)?сіз|келіспей|ескертусіз|хабарламай|сайтта\s+.{0,25}жарияла|жариялау\s+арқылы|(?:\d+\s+күн|бір\s+апта)\s+бұрын\s+(?:хабардар\s+етіп|хабарлап|ескертіп)|unilateral(?:ly)?|at\s+any\s+(?:time|moment)|(?:at\s+(?:its|our|his|her|the\s+\w+'s)\s+)?(?:sole|absolute|own)\s+discretion|at\s+(?:its|our|his|her)\s+discretion|without\s+(?:prior\s+)?(?:consent|agreement|approval|notice|warning)|by\s+(?:posting|publishing|giving\s+notice|sending\s+notice)|on\s+its\s+website|subject\s+to\s+change|upon\s+(?:written\s+notice|(?:\d+|one|two|three|four|five|six|seven)\s+days?'?\s+notice)|reserves?\s+the\s+right)/;

const PRICE_NEGATED_OR_FIXED =
  /(?:не\s+меняется|не\s+изменяется|не\s+подлежит\s+(?:изменению|повышению|пересмотру)|не\s+может\s+быть\s+(?:изменена|повышена|увеличена|снижена)|не\s+вправе\s+(?:менять|изменять|повышать|увеличивать|поднимать|пересматривать|снижать)|запрещается\s+(?:менять|повышать|увеличивать)|фиксирован[а-я]*\s+на\s+весь\s+срок|өзгермейді|өзгертілмейді|көтеруге\s+(?:болмайды|тыйым|құқығы\s+жоқ)|өзгертуге\s+(?:болмайды|тыйым|құқығы\s+жоқ)|fixed\s+for\s+the\s+(?:entire\s+)?term|(?:may|shall|can)\s*not\s+(?:be\s+)?(?:changed|raised|increased|modified|revised|reduced|altered|change|raise|increase|modify|revise|reduce|alter))/;

const FAIR_PRICE_INDEX =
  /(?:не\s+чаще\s+(?:одного\s+|1\s+)?раза\s+в\s+год|в\s+пределах\s+(?:официальной\s+)?инфляции|по\s+индексу\s+инфляции|при\s+продлении\s+на\s+новый\s+срок|жылына\s+бір\s+реттен\s+жиі\s+емес|инфляция\s+деңгейінен\s+аспайтын|ұзартқан\s+кезде|once\s+(?:a|per)\s+year|official\s+inflation|consumer\s+price\s+index|upon\s+renewal)/;

const RIGHT_TO_CHANGE_PRICE =
  /(?:(?:вправе|может|имеет\s+право)\s+(?:пересмотр|повыс|повыш|подн|увелич|измен|сниз|пересчит)|(?:может|вправе)\s+быть\s+(?:пересмотр|повыш|увелич|измен|сниж)|(?:қайта\s+қара|өзгерт|көтер|өсір|арттыр|азайт|төмендет)[а-яәғқңөұүһі]*\s+(?:құқылы|алады|мүмкін)|\b(?:may|can|is\s+entitled\s+to)\s+(?:be\s+)?(?:revis|rais|increas|chang|modif|alter|adjust|reduc|cut))/;

function hasUnilateralPrice(s) {
  if (!PRICE_OBJ.test(s) || !PRICE_CHANGE_ACT.test(s)) return false;
  if (MUTUAL_CONSENT.test(s) || PRICE_NEGATED_OR_FIXED.test(s)) return false;
  if (
    FAIR_PRICE_INDEX.test(s) &&
    !/(?:по\s+(?:своему|собственному)\s+усмотрению|sole\s+discretion|өз\s+қалауынша|без\s+ограничен)/.test(s)
  ) {
    return false;
  }
  if (UNILATERAL_MARKER.test(s)) return true;
  if (STRONG_PARTY.test(s) && RIGHT_TO_CHANGE_PRICE.test(s)) {
    if (/(?:по\s+итогам|преми|бонус|поощрен|promotion|bonus|merit|сыйақы\s+беру)/.test(s)) return false;
    return true;
  }
  return false;
}

// ---- 3. Short termination / eviction (digits, number words, hours, instant) ----

const TERMINATE_ACT =
  /(?:расторг|расторжени|прекрат[а-я]*\s+(?:договор|действие|аренду|трудов|сотрудничеств|работ|оказание|обслуживани|подписк)|прекращени[а-я]*\s+(?:договора|аренды|сотрудничества)|(?:договор|аренд[а-я]*)\s+.{0,25}прекращ|отказ[а-я]*\s+от\s+(?:договора|исполнения)|увол|отчисл|бұз[а-яәғқңөұүһі]*|шартты\s+(?:бұз|тоқтат)|тоқтат[а-яәғқңөұүһі]*\s+(?:шарт|жалдау)|біржақты\s+тоқтата|жұмыстан\s+(?:шығар|босат)|\bterminat[a-z]*|\bcancel[a-z]*\s+(?:the\s+|this\s+)?(?:agreement|contract|lease|rental)|\bend\s+(?:the\s+|this\s+)?(?:agreement|contract|lease|rental|tenancy|employment|services?|membership)|\bdismiss[a-z]*|\bfir(?:e|ed|ing)\b)/;

const EVICT_ACT =
  /(?:высел|освобод[а-я]*\s+(?:квартир|помещени|жиль|комнат|дом)|съеха|выех[а-я]*|на\s+выезд|покин[а-я]*\s+(?:квартир|помещени|жиль|комнат|дом)|смени[а-я]*\s+замк|поменя[а-я]*\s+замк|перекры[а-я]*\s+доступ|(?:вынести|выставить)\s+.{0,15}вещи|отключи[а-я]*\s+(?:свет|воду|электричеств)|пәтерден\s+(?:шығ|босат|кет)|үйден\s+(?:шығ|босат|кет)|(?:пәтерді|үйді|тұрғын\s+үйді)\s+босат|шығып\s+кет|шығар[а-яәғқңөұүһі]*\s+(?:алады|құқылы|міндетті)|көшіп\s+(?:шығ|кет)|құлыпты\s+ауыстыр|\bevict[a-z]*|\bvacat[a-z]*|\bmove\s+out\b|kick\s+.{0,20}out|(?:tenant|lessee|renter|occupant)\s+(?:must|shall|to)\s+leave\b|leave\s+the\s+(?:apartment|flat|premises|property|unit|house|room)\b|\bchange\s+the\s+locks\b|\block\s+(?:the\s+(?:tenant|lessee)\s+)?out\b)/;

const TERM_NEGATED =
  /(?:не\s+вправе\s+(?:расторг|высел|увол|прекрат)|запреща[а-я]*\s+(?:высел|расторг)|(?:выселение|расторжение).{0,35}(?:запрещ|не\s+допускается)|сотсыз\s+шығаруға\s+тыйым|(?:бұзуға|шығаруға)\s+(?:құқығы\s+жоқ|тыйым\s+салынады)|(?:may|shall|can)\s*not\s+(?:evict|terminate|dismiss|cancel)|prohibited\s+from\s+(?:evict|terminat))/;

const INSTANT_TERM_COND =
  /(?:немедленно|моментально|в\s+тот\s+же\s+день|на\s+следующий\s+день|к\s+завтрашнему\s+дню|день\s+в\s+день|одним\s+днем|в\s+день\s+уведомления|без\s+(?:предварительного\s+)?(?:предупреждени|уведомлени|отработки\s+и\s+предупреждени|объяснения\s+причин|суда|решения\s+суда)|во\s+внесудебном\s+порядке|в\s+любой\s+(?:день|момент)|в\s+любое\s+время|дереу|бірден|сол\s+күні|келесі\s+күні|талап\s+қойылған\s+күні|ескертусіз|алдын\s+ала\s+(?:ескертпей|хабарламай)|сотсыз|сот\s+шешімінсіз|кез\s+келген\s+(?:күні|уақытта|сәтте)|себебін\s+түсіндірмей|\bimmediately\b|\binstantly\b|\bforthwith\b|\bat\s+will\b|on\s+the\s+same\s+day|the\s+next\s+day|by\s+tomorrow|without\s+(?:prior\s+|advance\s+)?(?:notice|warning|cause|reason|giving\s+a\s+reason|court|a\s+court\s+order)|with\s+no\s+(?:prior\s+)?(?:notice|warning)|at\s+any\s+(?:time|moment|day)|on\s+any\s+day|\bsummary\s+(?:eviction|dismissal|termination)\b)/;

const LONG_NOTICE =
  /(?:(?<!\d)(?:1[4-9]|[2-9]\d|\d{3})\s*(?:календарн[а-я]*\s+|рабоч[а-я]*\s+|күнтізбелік\s+|жұмыс\s+|calendar\s+|business\s+|working\s+)?(?:дн|күн|days?)|(?:двух|две|2|3|4|екі|үш|two|three|four)\s+(?:недел|апта|weeks?)|(?:один|одного|1|бір|one|a)\s+(?:месяц|ай|month)|за\s+месяц|ай\s+бұрын|month'?s\s+notice)/;

const POST_TERM_SETTLEMENT =
  /(?:(?:после|при)\s+(?:расторжени|прекращени|увольнени|окончани|выезд)|шарт\s+(?:бұзылған|аяқталған)\s+(?:соң|кейін)|after\s+(?:termination|cancellation|moving\s+out|end\s+of)|upon\s+(?:termination|resignation)).{0,70}(?:возвраща|возврат|перечисля|выплачива|расчет|оплачива[а-я]*\s+фактическ|қайтарылады|төленеді|есеп\s+айырысу|refund|repay|returned|paid\s+within|final\s+(?:pay|wages|salary|settlement))/;

const FAIR_PAY_COMPLETED =
  /(?:оплатив\s+(?:фактически\s+)?выполненн|с\s+оплатой\s+(?:фактически\s+)?выполненн|нақты\s+орындалған\s+жұмыс[а-яәғқңөұүһі]*\s+төлеп|paying\s+for\s+(?:all\s+)?(?:work\s+)?(?:already\s+)?(?:completed|performed|done))/;

const WORD_DAYS_SHORT =
  /(?:(?<![a-zа-яәғқңөұүһі0-9])(?:один|одного|одну|одни|одних|одним|два|две|двух|три|трех|четыре|четырех|пять|пяти|шесть|шести|семь|семи|пар[ауы]|нескольк[а-я]*)\s+(?:календарн[а-я]*\s+|рабоч[а-я]*\s+)?(?:день|дн[а-я]*|сут[а-я]*)|(?<!двух\s)(?<!трех\s)(?:за\s+|в\s+течение\s+)(?:сутки|суток|одни\s+сутки|неделю|одну\s+неделю)|(?<![a-zа-яәғқңөұүһі0-9])(?:бір|екі|үш|төрт|бес|алты|жеті|бірнеше)\s+(?:күнтізбелік\s+|жұмыс\s+)?(?:күн[а-яәғқңөұүһі]*|тәулік[а-яәғқңөұүһі]*)|бір\s+апта(?:\s+(?:бұрын|ішінде))?|\b(?:a\s+single|one|two|three|four|five|six|seven|a\s+couple\s+of|a\s+few)\s+(?:calendar\s+|business\s+|working\s+)?days?(?:'s)?\b|\b(?:one|a)\s+week(?:'s)?\s+(?:notice|warning)\b|\bwithin\s+(?:a|one)\s+(?:day|week)\b)/;

const WORD_HOURS_SHORT =
  /(?:двадцат[а-я]*\s+четыр[а-я]*|сорок[а-я]*\s+восьм[а-я]*|сорок\s+восемь|семьдесят\s+дв[а-я]*|жиырма\s+төрт|қырық\s+сегіз|жетпіс\s+екі|twenty[- ]?four|forty[- ]?eight|seventy[- ]?two)\s*(?:час[а-я]*|сағат[а-яәғқңөұүһі]*|hours?)/;

function hasShortDuration(s) {
  for (const m of s.matchAll(/(?<!\d)(\d{1,3})\s*(?:календарн[а-я]*\s+|рабоч[а-я]*\s+|банковск[а-я]*\s+|күнтізбелік\s+|жұмыс\s+|calendar\s+|business\s+|working\s+)?(?:день|дн(?:я|ей|ю|ем|е)|сут(?:ок|ки|ках)|күн[а-яәғқңөұүһі]*|тәулік[а-яәғқңөұүһі]*|days?(?:'s)?)(?![a-zа-яәғқңөұүһі0-9])/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 7) return true;
  }
  for (const m of s.matchAll(/(?<!\d)(\d{1,3})\s*(?:час(?:а|ов)?|сағат[а-яәғқңөұүһі]*|hours?'?|hrs?)(?![a-zа-яәғқңөұүһі0-9])/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 72) return true;
  }
  return WORD_DAYS_SHORT.test(s) || WORD_HOURS_SHORT.test(s);
}

function hasShortNoticeTermination(s) {
  const isEvict = EVICT_ACT.test(s);
  const isTerm = TERMINATE_ACT.test(s);
  if (!isEvict && !isTerm) return false;
  if (TERM_NEGATED.test(s)) return false;
  if (MUTUAL_CONSENT.test(s) && !isEvict) return false;
  if (FAIR_PAY_COMPLETED.test(s) && !isEvict) return false;
  if (POST_TERM_SETTLEMENT.test(s) && !isEvict) return false;

  if (/(?:смени[а-я]*\s+замк|поменя[а-я]*\s+замк|перекры[а-я]*\s+доступ|(?:вынести|выставить)\s+.{0,15}вещи|отключи[а-я]*\s+(?:свет|воду)|құлыпты\s+ауыстыр|change\s+the\s+locks|lock\s+(?:the\s+(?:tenant|lessee)\s+)?out)/.test(s)) {
    return true;
  }

  const shortDur = hasShortDuration(s);
  const instant = INSTANT_TERM_COND.test(s);
  if (!shortDur && !instant) return false;

  if (!shortDur && LONG_NOTICE.test(s)) return false;
  if (
    !shortDur &&
    /(?:каждая\s+сторона|әр\s+тарап|either\s+party)/.test(s) &&
    !/(?:без\s+(?:предупрежден|уведомлен|суда)|ескертусіз|сотсыз|without\s+(?:notice|warning|court))/.test(s)
  ) {
    return false;
  }
  return true;
}

// ---- 4. Excessive penalty / daily interest ----

const DAILY_UNIT =
  /(?:(?:за\s+)?(?:кажд[а-я]*\s+|один\s+|1\s+)?(?:календарн[а-я]*\s+|рабоч[а-я]*\s+|банковск[а-я]*\s+)?(?:день|сутки)|в\s+(?:день|сутки)|за\s+(?:день|сутки)|ежедневн|әр(?:бір)?\s+(?:күнтізбелік\s+|жұмыс\s+)?күн|күніне|күн\s+сайын|тәулігіне|бір\s+күн|(?:for\s+|per\s+|each\s+|every\s+|a\s+)(?:single\s+)?(?:calendar\s+|business\s+|working\s+)?day\b|\bdaily\b)/;

const PENALTY_WORD =
  /(?:пен[яиюей]|неустойк|штраф|айыппұл|өсімпұл|\bpenalt(?:y|ies)\b|\bfines?\b|late\s+(?:fee|charge)|liquidated\s+damages)/;

const CAP_BEFORE =
  /(?:не\s+более|не\s+больше|не\s+выше|не\s+превыша[а-я]*|не\s+может\s+превышать|но\s+не\s+свыше|не\s+свыше|максимум|максимально|ограничен[а-я]*|предел[а-я]*|потолок|в\s+пределах|at\s+most|no\s+more\s+than|(?:shall|may|will)\s+not\s+exceed|not\s+(?:to\s+)?exceed[a-z]*|maximum\s+(?:penalty|fine|late\s+fee|cap)?\s*(?:of|is)?|max\.?|capped\s+at|cap\s+of|up\s+to\s+a\s+max[a-z]*)\s*$/;

// Kazakh ablative/possessive cap suffixes: -нан/-нен/-дан/-ден/-тан/-тен/-ынан/-інен/-сынан/-сінен + аспайды/артық емес.
const CAP_AFTER =
  /^(?:\s*(?:процент[а-я]*|пайыз[а-яәғқңөұүһі]*|percent))?(?:-?(?:ынан|інен|сынан|сінен|нан|нен|дан|ден|тан|тен)|\s+мөлшерінен)?\s*(?:аспай|аспау|аспасын|артық\s+(?:емес|болма)|көп\s+(?:емес|болма)|шектел|максимум|не\s+более|не\s+больше|maximum|max\b|cap\b)/;

const WORD_PERCENT_VALUES = [
  [/(?<![a-zа-яәғқңөұүһі])(?:один|одного|одному|бір|one)\s*(?:%|процент|пайыз|percent)/, 1],
  [/(?<![a-zа-яәғқңөұүһі])(?:полтора|полторы|бір\s+жарым|one\s+and\s+a\s+half)\s*(?:%|процент|пайыз|percent)/, 1.5],
  [/(?<![a-zа-яәғқңөұүһі])(?:два|двух|екі|two)\s*(?:%|процент|пайыз|percent)/, 2],
  [/(?<![a-zа-яәғқңөұүһі])(?:три|трех|үш|three)\s*(?:%|процент|пайыз|percent)/, 3],
  [/(?<![a-zа-яәғқңөұүһі])(?:четыре|четырех|төрт|four)\s*(?:%|процент|пайыз|percent)/, 4],
  [/(?<![a-zа-яәғқңөұүһі])(?:пять|пяти|бес|five)\s*(?:%|процент|пайыз|percent)/, 5],
  [/(?<![a-zа-яәғқңөұүһі])(?:десять|десяти|он|ten)\s*(?:%|процент|пайыз|percent)/, 10],
];

// "Up to 5% of the fee" limits the total; "up to 2% per day" is still a daily rate, and
// "up to 50% of the amount" is no limit that protects anybody.
const FAIR_CAP_PERCENT = 10;
const UP_TO_BEFORE = /(?:\bup\s+to|до)\s*$/;
const PER_DAY_AFTER =
  /^\s*(?:of\s+(?:the\s+)?[a-z]+\s+|от\s+[а-я]+\s+)?(?:(?:per|a|each|every|for\s+each)\s+(?:calendar\s+|business\s+)?day|daily|в\s+день|за\s+(?:каждый\s+)?день|в\s+сутки)/;
const OF_TOTAL_AFTER =
  /^\s*(?:of\s+(?:the\s+)?(?:fee|price|amount|sum|loan|debt|contract|total|value)|от\s+(?:суммы|стоимости|цены|размера))/;

function cappedByUpTo(before, after, percent) {
  return percent <= FAIR_CAP_PERCENT && UP_TO_BEFORE.test(before) && OF_TOTAL_AFTER.test(after) && !PER_DAY_AFTER.test(after);
}

function extractUncappedPercents(s) {
  const values = [];
  for (const m of s.matchAll(/(?<!\d)(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:%|процент[а-я]*|пайыз[а-яәғқңөұүһі]*|percent\b)/g)) {
    const before = s.slice(Math.max(0, m.index - 42), m.index);
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 48);
    if (CAP_BEFORE.test(before) || CAP_AFTER.test(after) || cappedByUpTo(before, after, Number(m[1].replace(',', '.')))) continue;
    values.push({ value: Number(m[1].replace(',', '.')), index: m.index });
  }
  for (const [re, value] of WORD_PERCENT_VALUES) {
    const m = re.exec(s);
    if (!m) continue;
    const before = s.slice(Math.max(0, m.index - 42), m.index);
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 48);
    if (CAP_BEFORE.test(before) || CAP_AFTER.test(after)) continue;
    values.push({ value, index: m.index });
  }
  return values;
}

function hasExcessivePenalty(s) {
  if (/(?:не\s+начисляется|без\s+(?:пени|штраф)|өсімпұл\s+есептелмейді|no\s+(?:penalty|late\s+fee)|скидк|бонус|кэшбэк|жеңілдік|discount|cashback)/.test(s)) {
    return false;
  }
  const percents = extractUncappedPercents(s);
  const daily = DAILY_UNIT.test(s);
  const hasPenalty = PENALTY_WORD.test(s);

  // 1) >= 1% per day (365%+ APR) — penalty or loan daily interest.
  if (daily && percents.some((p) => p.value >= 1)) return true;

  // 1b) Interest for using the money, not a penalty: 0.5% a day is already over 180% a year.
  if (
    daily &&
    !hasPenalty &&
    /(?:вознагражден|пользовани|суммы\s+займа|қарыз\s+сомасының|of\s+the\s+loan|процент[а-я]*\s+за\s+(?:каждый\s+)?день|сыйақы|пайдаланғаны\s+үшін|\binterest\b)/.test(s) &&
    percents.some((p) => p.value >= 0.5)
  ) {
    return true;
  }

  // 2) >= 20% flat penalty/fine (non-early-repayment, uncapped).
  if (hasPenalty && !/(?:досрочн[а-я]*\s+погашен|мерзімінен\s+бұрын\s+өтеу|early\s+repayment)/.test(s)) {
    if (percents.some((p) => p.value >= 20)) return true;
  }

  // 3) >= 10% per week penalty.
  if (hasPenalty && /(?:в\s+неделю|за\s+(?:каждую\s+)?неделю|аптасына|per\s+week|weekly)/.test(s)) {
    if (percents.some((p) => p.value >= 10)) return true;
  }

  // 4) Large flat daily fine in money (>= 5 000 KZT/day or >= $10/day), or huge flat late fee (>= 50 000 KZT / >= $100).
  if (hasPenalty) {
    const lateContext = /(?:просрочк|опоздан|задержк|кешіктір|кешіксе|\blate\b|\boverdue\b)/.test(s);
    for (const m of s.matchAll(/(?<!\d)(\d{1,3}(?:[ ,]\d{3})+|\d{4,7})\s*(?:тенге|теңге|тг|₸|kzt)(?![a-zа-яәғқңөұүһі])/g)) {
      const amount = Number(m[1].replace(/[ ,]/g, ''));
      if (daily && amount >= 5_000) return true;
      if (lateContext && amount >= 50_000) return true;
    }
    for (const m of s.matchAll(/(?:\$\s*(\d{2,5})|(?<!\d)(\d{2,5})\s*(?:usd|доллар|\$))/g)) {
      const amount = Number(m[1] ?? m[2]);
      if (daily && amount >= 10) return true;
      if (lateContext && amount >= 100) return true;
    }
    if (daily && /(?<!\d)\d{2,3}[ ,]\d{3}(?!\d)/.test(s)) return true;
  }

  // 5) "Double / triple the daily rent" as penalty.
  if (hasPenalty && daily && /(?:двойн|двукратн|тройн|екі\s+есе|үш\s+есе|\bdouble\b|\btriple\b)/.test(s)) {
    return true;
  }

  // 6) Arbitrary / unilateral fine whose amount is decided by the employer/company.
  if (
    hasPenalty &&
    !MUTUAL_CONSENT.test(s) &&
    /(?:в\s+размере,?\s+определ[а-я]*|определя[а-я]*\s+(?:работодател|компани|арендодател|исполнител|по\s+(?:своему|собственному)\s+усмотрению)|по\s+(?:своему|собственному)\s+усмотрению|өз\s+қалауынша\s+белгіле|жұмыс\s+беруші\s+(?:белгіле|анықта)|at\s+(?:its|the\s+\w+'s)\s+(?:sole\s+)?discretion|determined\s+(?:solely\s+|unilaterally\s+)?by\s+the\s+(?:employer|company|landlord|lender|client))/.test(s)
  ) {
    return true;
  }

  return false;
}

// ---- 5. Entry without notice / consent ----

const PREMISES_OBJ =
  /(?:квартир|жиль|помещени|комнат|дом[аеу]?(?![а-я])|пәтер|тұрғын\s+үй|үйге|үйді|бөлме|нысан|\bapartment\b|\bflat\b|\bpremises\b|\bproperty\b|\bunit\b|\bhome\b|\bhouse\b|\broom\b|\bresidence\b)/;

const ENTRY_ACT =
  /(?:вход|войти|заход|зайти|заглядыва|заглянуть|посещ|посетит|приход|прийти|проник|осматрива|осмотр|проверя|проверк|открыва|открыть|доступ|своим\s+ключ|запасн[а-я]*\s+ключ|дубликат[а-я]*\s+ключ|кір(?:у|е|іп)|барып\s+(?:кір|тексер|қара)|кел(?:уге|е\s+алады|іп\s+тексер)|тексер(?:уге|е\s+алады|іп\s+тұру)|өз\s+кілт|\benter|\bentry\b|\baccess|\bvisit|\binspect|\bunlock|\bcome\s+(?:in|into)\b|\bwalk\s+in\b|\bdrop\s+by\b|\bspare\s+key\b)/;

const NO_NOTICE_ENTRY =
  /(?:без\s+(?:предварительного\s+)?(?:предупреждени|уведомлени|звонка|согласи|согласовани|ведома|разрешени)|в\s+отсутстви[а-я]*\s+(?:арендатор|нанимател|жильц)|при\s+отсутстви[а-я]*\s+(?:арендатор|нанимател|жильц)|когда\s+.{0,25}нет\s+дома|без\s+(?:присутствия|участия)\s+(?:арендатор|нанимател|жильц)|в\s+любое\s+время(?:\s+суток)?|в\s+любой\s+момент|по\s+своему\s+усмотрению|беспрепятственн[а-я]*\s+доступ|когда\s+(?:захоч|пожела|удобно|угодно|посчитает\s+нужным)|ескертусіз|алдын\s+ала\s+(?:ескертпей|ескертпестен|хабарламай|хабарламастан|келіспей|келіспестен)|келісім(?:ін)?сіз|рұқсат(?:ын)?сыз|жалға\s+алушы(?:сыз|\s+жоқ\s+кезде)|үйде\s+(?:болмаған|жоқ)\s+кезде|кез\s+келген\s+(?:уақытта|сәтте)|кедергісіз|өз\s+қалауынша|without\s+(?:prior\s+|advance\s+)?(?:notice|warning|consent|permission|approval|agreement|telling|informing|asking|calling|knocking|notifying)|unannounced|\banytime\b|at\s+any\s+(?:time|hour|moment)|whenever\s+(?:he|she|they|it|the\s+landlord|convenient)|in\s+the\s+(?:tenant'?s|lessee'?s)\s+absence|when\s+the\s+(?:tenant|lessee)\s+is\s+(?:away|out|not\s+(?:home|there))|without\s+the\s+(?:tenant|lessee)\s+present|unrestricted\s+access|at\s+(?:its|his|her)\s+(?:sole\s+)?discretion)/;

const ENTRY_FAIR_GUARD =
  /(?:не\s+вправе\s+(?:вход|заход|посещ|проник|открыва)|запреща[а-я]*\s+(?:вход|посещ)|по\s+(?:предварительному\s+)?согласовани|с\s+(?:предварительного\s+)?согласи[а-я]*\s+арендатор|предупредив\s+за|уведомив\s+за|с\s+уведомлением\s+за|за\s+\d+\s*(?:час|сут|дн)|(?:24|48)\s*(?:час|сағат|hours?)|только\s+(?:в\s+случае|при)\s+(?:авари|пожар|затоплени|чрезвычайн|утечк)|в\s+случае\s+(?:авари|пожар|затоплени|чрезвычайн)|кіруге\s+(?:құқығы\s+жоқ|тыйым)|алдын\s+ала\s+(?:келісіп|ескертіп|хабарлап)|келісім\s+бойынша|тек\s+(?:апат|өрт|төтенше|су\s+басу)|апат\s+жағдайында|(?:may|shall|can)\s*not\s+(?:enter|access|visit)|prohibited\s+from\s+entering|(?:prior|advance)\s+(?:notice|agreement|consent|appointment)|with\s+\d+\s+hours?'?\s+notice|by\s+(?:prior\s+)?appointment|(?:only\s+)?in\s+(?:case\s+of\s+)?(?:an?\s+)?emergenc)/;

function hasEntryWithoutNotice(s) {
  if (!ENTRY_ACT.test(s) || !NO_NOTICE_ENTRY.test(s)) return false;
  if (ENTRY_FAIR_GUARD.test(s)) return false;
  if (PREMISES_OBJ.test(s)) return true;
  return /(?:входить|заходить|посещать|проникать|своим\s+ключом|кіруге|кіре\s+алады|өз\s+кілт|\benter|\bunannounced\s+(?:visits?|inspections?))/.test(s);
}

// ---- 6. Major / all repairs shifted onto tenant ----

const HEAVY_REPAIR_OBJ =
  /(?:капитальн[а-я]*\s+(?:и\s+текущ[а-я]*\s+)?ремонт|все\s+(?:виды\s+)?ремонт|все\s+расходы\s+по\s+ремонту|все\s+поломк|любой\s+ремонт|любые\s+(?:ремонтн|поломк|неисправност)|весь\s+ремонт|(?:ремонт|замен|поломк|починк)[а-я]*\s+(?:и\s+замен[а-я]*\s+)?(?:труб|проводк|электропроводк|крыш|кровл|отоплени|котл|сантехник|окон|коммуникац|стояк|батарей|инженерн|бытовой\s+техник|стиральн|холодильник)|(?:слома[а-я]*|потек[а-я]*|вышедш[а-я]*\s+из\s+строя)\s+.{0,35}(?:котел|труб|крыш|проводк|сантехник|отоплени|стиральн|холодильник)|естественн[а-я]*\s+износ|вызван[а-я]*\s+износом|күрделі\s+жөндеу|барлық\s+жөндеу|кез\s+келген\s+(?:жөндеу|ақау|бұзыл)|тұтас\s+жөндеу|(?:құбыр|электр\s+сым|шатыр|жылыту|сантехника|терезе|қазандық|тұрмыстық\s+техника)[а-яәғқңөұүһі,\s]*(?:ауыстыр|жөнде|бұзыл)|табиғи\s+тозу|(?:major|structural|capital|all|any|full)\s+(?:repairs?|renovations?|maintenance|breakdowns?)|anything\s+breaks|(?:roof|plumbing|heating|electrical|wiring)\s+repair|(?:fix|repair|replac)(?:e|es|ing|ement)\s+(?:of\s+)?(?:the\s+)?(?:worn[- ]out\s+)?(?:pipes?|plumbing|wiring|electrical|roof|heating|boiler|furnace|windows?|appliances?)|(?:normal|ordinary|natural)\s+wear\s+and\s+tear)/;

const TENANT_PARTY = /(?:арендатор|нанимател|жилец|жильц|проживающ|жалға\s+алушы|тұрғын|\btenant\b|\blessee\b|\brenter\b|\boccupant\b)/;

const REPAIR_COST_ON_TENANT =
  /(?:оплачива|несет|производ|выполня|дела[а-я]*|обязан|возмеща|ремонтир|чинит|чинить|устраня|за\s+свой\s+счет|за\s+собственн|за\s+счет\s+(?:арендатор|нанимател|жильц)|ложится\s+на\s+(?:арендатор|нанимател|жильц)|возлага[а-я]*\s+на\s+(?:арендатор|нанимател|жильц)|төлей|өз\s+есебінен|өз\s+қаражат|өз\s+ақшасына|есебінен|қаражатына|жүргіз|жасай|жөндей|жүктеледі|міндетті|мойнында|өтей|\bpays?\b|\bpay\s+to\b|\bpay\s+for\b|\bbears?\b|responsible\s+for|responsibility\s+of\s+the\s+(?:tenant|lessee)|\bcovers?\b|\bhandles?\b|\bperforms?\b|\bfixes?\b|(?:tenant|lessee|renter|occupant)'?s?\s+(?:own\s+)?(?:expense|cost|responsibility)|borne\s+by\s+(?:the\s+)?(?:tenant|lessee|renter))/;

const LANDLORD_DOES_MAJOR =
  /(?:(?:капитальн[а-я]*\s+ремонт|күрделі\s+жөндеу|(?:major|structural|capital)\s+repairs?).{0,55}(?:арендодател|наймодател|собственник|жалға\s+беруші|меншік\s+иесі|\blandlord\b|\bowner\b|\blessor\b)|(?:арендодател|наймодател|собственник|жалға\s+беруші|меншік\s+иесі|\blandlord\b|\bowner\b|\blessor\b).{0,55}(?:капитальн[а-я]*\s+ремонт|күрделі\s+жөндеу|(?:major|structural|capital)\s+repairs?))/;

const REPAIR_FAIR_GUARD =
  /(?:(?:арендатор|наниматель|жилец|жалға\s+алушы|tenant|lessee)\s+(?:не\s+оплачива|не\s+несет|не\s+дела|не\s+обязан|не\s+должен|не\s+выполня|не\s+производ|төлемейді|жауапты\s+емес|міндетті\s+емес|(?:is\s+)?not\s+(?:responsible|liable|required|obliged|obligated)\s+(?:for|to)|has\s+no\s+obligation\s+to)|(?:по\s+вине|причиненн[а-я]*\s+по\s+вине|жалға\s+алушының\s+кінәсінен|caused\s+by\s+(?:the\s+)?(?:tenant|lessee)|(?:tenant|lessee)'?s\s+(?:fault|negligence))|(?:кроме|за\s+исключением)\s+естественн[а-я]*\s+износ|табиғи\s+тозуды\s+қоспағанда|(?:except(?:ing)?|excluding|beyond)\s+(?:normal\s+|ordinary\s+|natural\s+)?wear\s+and\s+tear)/;

function hasMajorRepairsOnTenant(s) {
  if (!HEAVY_REPAIR_OBJ.test(s) || !TENANT_PARTY.test(s)) return false;
  if (LANDLORD_DOES_MAJOR.test(s) || REPAIR_FAIR_GUARD.test(s)) return false;
  return REPAIR_COST_ON_TENANT.test(s);
}

// ---- 7. Unpaid work (probation, overtime, completed work / subjective rejection, unlimited revisions) ----

const WITHOUT_PAY =
  /(?:не\s+оплачива|не\s+выплачива|не\s+доплачива|не\s+(?:за)?плат[а-я]*|не\s+буд[а-я]*\s+оплачен|не\s+компенсиру|не\s+тарифициру|(?:оплате|компенсации)\s+не\s+подлеж|не\s+подлеж[а-я]*\s+(?:оплат|компенсаци)|без\s+(?:дополнительной\s+|какой-либо\s+|выплаты\s+)?(?:оплаты|доплаты|вознаграждения|зарплаты|заработной\s+платы|оклада|компенсации)|бесплатн|на\s+безвозмездной\s+основе|зарплата\s+не\s+начисляется|оплата\s+(?:.{0,40}\s+)?не\s+(?:производится|предусмотрена|начисляется)|доплата\s+(?:.{0,40}\s+)?не\s+(?:производится|предусмотрена|начисляется)|включен[а-я]*\s+в\s+(?:оклад|зарплат|ставк)|ақысыз|қосымша\s+ақысыз|тегін|өтеусіз|төленбей|төлемей|төлем\s+жасал?май|(?:жалақы|еңбекақы|ақша|ақы)\s+(?:төленбей|төлемей|берілмей)|ақы\s+қарастырылмаған|окладқа\s+кіреді|\bunpaid\b|not\s+(?:be\s+)?(?:paid|compensated|paying)|(?:do|does|will|shall)\s+not\s+pay|(?:don't|doesn't|won't)\s+pay|(?:are|will\s+be|shall\s+be)\s+(?:withheld|forfeited)|without\s+(?:any\s+|extra\s+|additional\s+)?(?:pay(?:ing|ment)?|compensation|remuneration|salary|wages?|charge|fee)|no\s+(?:extra\s+|additional\s+|overtime\s+)?(?:pay|payment|compensation|salary|wages?)|free\s+of\s+charge|at\s+no\s+(?:extra\s+|additional\s+)?(?:cost|charge)|included\s+in\s+(?:the\s+)?(?:base\s+)?salary|not\s+entitled\s+to\s+(?:overtime|extra\s+pay)|\bforfeits?\s+(?:final|last))/;

const PAID_FAIR_GUARD =
  /(?:оплачивается\s+(?:в\s+полном|полностью|в\s+полуторном|в\s+двойном|дополнительно|по\s+закону|отдельно)|толық\s+төленеді|1[.,]5\s+есе\s+төленеді|қосымша\s+төленеді|(?:is|are)\s+(?:paid|compensated)\s+(?:in\s+full|at\s+(?:one\s+and\s+a\s+half|1\.5|double|the\s+same)|separately|extra))/;

const PROBATION_OBJ =
  /(?:испытательн[а-я]*\s+(?:срок|период)|стажировк|стажер|пробн[а-я]*\s+(?:смен|дн|недел|период|задани|работ)|вводн[а-я]*\s+(?:период|недел)|обучени[а-я]*\s+на\s+рабочем\s+месте|перв[а-я]*\s+(?:две\s+|два\s+)?(?:недел|месяц|смен)[а-я]*\s+(?:работы|стажировки)|сынақ\s+(?:мерзім|ретінде|кезінде)|тағылымдама|оқыту\s+кезең|байқау\s+(?:мерзім|күн|ауысым)|алғашқы\s+(?:апта|ай|ауысым)|\bprobation(?:ary)?\b|\btrial\s+(?:period|shift|week|month|days?)\b|\binternship\b|\btraining\s+period\b|\bonboarding\s+period\b)/;

const OVERTIME_OBJ =
  /(?:сверхурочн|переработк|выходн[а-я]*\s+(?:и\s+праздничн[а-я]*\s+)?дн|праздничн[а-я]*\s+дн|нерабоч[а-я]*\s+дн|суббот|воскресень|ночн[а-я]*\s+(?:смен|час|время)|вне\s+рабочего\s+времени|после\s+(?:окончания\s+рабочего\s+дня|смены|работы)|дополнительн[а-я]*\s+(?:смен|час|работ|обязанност|задач|нагрузк)|үстеме\s+жұмыс|артық\s+жұмыс|демалыс\s+(?:және\s+мереке\s+)?күн|мереке\s+күн|түнгі\s+(?:уақыт|ауысым)|жұмыс\s+уақытынан\s+тыс|қосымша\s+(?:жұмыс|ауысым|сағат|міндет)|\bovertime\b|\bextra\s+(?:hours?|shifts?|work|duties|tasks?)\b|\badditional\s+(?:hours?|work|duties|tasks?)\b|\bweekends?\b|\b(?:public\s+)?holidays?\b|\bnight\s+shifts?\b|\bafter[- ]hours\b|outside\s+(?:regular\s+|normal\s+)?(?:working\s+)?hours|\bon[- ]call\b)/;

function hasUnpaidProbation(s) {
  return PROBATION_OBJ.test(s) && WITHOUT_PAY.test(s) && !PAID_FAIR_GUARD.test(s);
}

function hasUnpaidOvertime(s) {
  return OVERTIME_OBJ.test(s) && WITHOUT_PAY.test(s) && !PAID_FAIR_GUARD.test(s);
}

function hasUnpaidRejectionOrWork(s) {
  if (PAID_FAIR_GUARD.test(s)) return false;
  const subjective =
    /(?:без\s+объяснения\s+причин|по\s+своему\s+усмотрению|не\s+понравит|не\s+устро[а-я]*|не\s+подойд[а-я]*|полностью\s+удовлетворен|субъективн|себебін\s+түсіндірмей|өз\s+қалауынша|ұнамаса|толық\s+қанағаттан|without\s+(?:giving\s+)?reasons?|at\s+(?:its|the\s+client'?s)\s+(?:sole\s+)?discretion|(?:fully|completely)\s+satisfied)/;
  const denyPay =
    /(?:не\s+оплачива|не\s+(?:за)?плат[а-я]*|отказаться\s+от\s+оплаты|отказать\s+в\s+приемке|оплачивается\s+(?:только\s+)?после|төлемеу|төленбей|төлемей|төлем\s+жасал?май|қабылдамау|without\s+pay|refuse\s+payment|refuse\s+to\s+pay|withhold\s+payment|отказаться\s+(?:от\s+оплаты|платить)|reject\s+the\s+work|(?:don't|won't|will\s+not)\s+pay|pay(?:ment|able)?\s+(?:only\s+)?(?:after|if|when))/;
  if (subjective.test(s) && denyPay.test(s)) return true;

  // Accepted, and still not paid: "deemed accepted, and the Client may still withhold payment".
  const acceptedYetUnpaid =
    /(?:принят|қабылданған|\baccepted\b).{0,80}(?:всё\s+равно|все\s+равно|тем\s+не\s+менее|все\s+же|сонда\s+да|бәрібір|\bstill\b|\beven\s+(?:so|then|after))\s+.{0,30}(?:не\s+(?:оплачива|плат)|отказа[а-я]*\s+(?:от\s+оплаты|в\s+оплате)|удерж[а-я]*\s+оплат|төлемеу|төлемей|төлеуден\s+бас\s+тарт|\bwithhold\b|\brefuse\s+(?:to\s+pay|payment)|\bnot\s+pay\b)/;
  if (acceptedYetUnpaid.test(s)) return true;

  const completedWork =
    /(?:(?:уже\s+)?(?:выполненн|отработанн|сделанн|фактически\s+выполненн)[а-я]*\s+(?:работ|объем|час|дн|время|услуг|месяц|этап)|работ[а-я]*,?\s+(?:уже\s+)?(?:выполненн|сделанн)|последн[а-я]*\s+(?:отработанн[а-я]*\s+)?месяц|невыполнени[а-я]*\s+плана|соңғы\s+ай[а-яәғқңөұүһі]*\s+(?:жалақы|еңбекақы)|(?:орындалған|істелген|атқарылған)\s+жұмыс|(?:already\s+)?(?:completed|performed|worked|done)\s+(?:work|hours?|days?|tasks?|services?)|(?:work|services?|tasks?)\s+(?:already\s+)?(?:done|performed|completed|delivered)|(?:final|last)\s+(?:worked\s+)?(?:month'?s\s+|days?\s+)?(?:salary|pay|wages?|days?)|wages?\s+for\s+the\s+(?:final|last))/;
  return completedWork.test(s) && WITHOUT_PAY.test(s);
}

function hasUnlimitedRevisions(s) {
  const revisions =
    /(?:неограниченн[а-я]*\s+(?:количеств[а-я]*\s+|числ[а-я]*\s+)?(?:правок|доработок|изменений)|любые\s+правки|любое\s+(?:количество|число)\s+правок|без\s+ограничения\s+(?:их\s+)?(?:числа|количества)|столько\s+правок,?\s+сколько|шектеусіз\s+түзету|шексіз\s+түзету|кез\s+келген\s+түзету|санына\s+шектеусіз|unlimited\s+(?:revisions?|changes?|edits?)|any\s+number\s+of\s+(?:revisions?|changes?|edits?)|as\s+many\s+(?:revisions?|changes?|edits?)\s+as)/;
  const free =
    /(?:бесплатн|без\s+(?:доплаты|дополнительной\s+оплаты|оплаты)|входят\s+в\s+стоимость|тегін|қосымша\s+ақысыз|ақысыз|free\s+of\s+charge|at\s+no\s+(?:extra\s+|additional\s+)?(?:cost|charge)|without\s+(?:extra\s+|additional\s+)?(?:pay|fee|charge)|included\s+in\s+the\s+(?:price|fee))/;
  return revisions.test(s) && free.test(s);
}

// ---- 8. Withholding / holding personal documents ----

const PERSONAL_DOC =
  /(?:паспорт|удостоверени[а-я]*(?:\s+личности)?|трудов[а-я]*\s+книжк|диплом|водительск[а-я]*\s+удостоверени|военн[а-я]*\s+билет|оригинал[а-я]*\s+(?:документ|паспорт|удостоверени|диплом)|личн[а-я]*\s+документ|төлқұжат|жеке\s+куәлі|еңбек\s+кітапша|жүргізуші\s+куәлі|құжаттар[а-яәғқңөұүһі]*\s+түпнұсқа|түпнұсқа[а-яәғқңөұүһі]*\s+құжат|жеке\s+құжат|\bpassports?\b|\bid\s+cards?\b|\bidentity\s+(?:cards?|documents?)\b|\bnational\s+ids?\b|\bdriver'?s?\s+licen[cs]es?\b|\bdiplomas?\b|\bwork\s+books?\b|\boriginal\s+(?:documents?|id|passport|certificates?)\b|\bpersonal\s+documents?\b)/;

const HOLD_DOC_ACT =
  /(?:удержива|удержать|изыма|изъять|не\s+возвраща|не\s+отдава|не\s+выдава|забира|забрать|(?:хранит|наход)[а-я]*\s+у\s+(?:нас|работодател|арендодател|компани|займодавц|кредитор|организаци|владельц|собственник|хозяин)|на\s+хранени|переда[а-я]*\s+.{0,25}(?:на\s+хранение|в\s+залог|работодателю|арендодателю|займодавцу)|сда[а-я]*\s+.{0,30}(?:на\s+хранение|в\s+(?:отдел|бухгалтери|сейф|администраци|кадр|офис)|оригинал)|оставля[а-я]*\s+(?:у\s+себя|у\s+нас|в\s+офисе|в\s+залог|у\s+(?:работодател|арендодател|компани|займодавц))|оставить\s+(?:у\s+нас|в\s+офисе|в\s+залог|на\s+хранение|у\s+себя)|остается\s+у\s+(?:нас|работодател|арендодател|компани|займодавц)|(?:верн[а-я]*|возвраща[а-я]*|отдад[а-я]*)\s+только\s+(?:после|при\s+условии)|в\s+качестве\s+залога|в\s+залог\s+до|до\s+(?:полного\s+расчета|окончания\s+(?:срока|договора|контракта)|завершения\s+(?:контракта|договора)|выплаты\s+долга|возврата\s+займа)|ұстап\s+қал|ұсталып\s+қал|ұстауға|тартып\s+ал|алып\s+(?:қал|қоя|қою)|қайтармай|(?:жұмыс\s+берушіде|жалға\s+берушіде|қарыз\s+берушіде|несие\s+берушіде|компанияда)\s+(?:сақталады|қалады|ұсталады|болады)|өзінде\s+(?:сақтайды|ұстайды|алып\s+қалады)|сақтауға\s+(?:береді|тапсырады|алынады)|кепілге\s+(?:береді|қояды|қалдырады|алынады)|шарт\s+аяқталғанша\s+.{0,35}сақталады|тек\s+.{0,35}(?:кейін|соң)\s+(?:қайтар|береді)|\bwithhold|\bretain|\bconfiscat|\bsurrender|\bhand(?:s|ed|ing)?\s+over\b|\bholds?\s+onto\b|\bkeep(?:s|ing)?\s+(?:your|the|his|her|their)\s+(?:original\s+)?(?:passport|id|diploma)|\bkept\s+(?:by|with|at|in)\b|\bstored\s+(?:by|with|at)\b|\bheld\s+(?:by|as\s+(?:security|collateral)|until)\b|only\s+(?:returned|given\s+back)\s+(?:after|once|when)|custody|as\s+(?:security|collateral)|leave\s+.{0,30}with\s+the\s+(?:employer|landlord|lender|company))/;

const DOC_FAIR_GUARD =
  /(?:(?:копи[юияей]|фотокопи|скан|көшірме|\b(?:photo)?cop(?:y|ies)\b|\bscan\b)(?!.{0,30}(?:оригинал|түпнұсқа|\boriginal\b))|оригинал[а-я]*\s+оста[а-я]*\s+у\s+(?:работник|арендатор|заемщик|клиент)|возвраща[а-я]*\s+(?:сразу|немедленно|после\s+(?:проверки|сверки))|не\s+вправе\s+(?:удерживать|изымать|забирать)|запреща[а-я]*\s+(?:удерживать|изымать|забирать)|не\s+(?:удержива[а-я]*|изыма[а-я]*|забира[а-я]*|переда[а-я]*\s+на\s+хранение|оста[а-я]*\s+у)|түпнұсқа[а-яәғқңөұүһі]*\s+(?:өзінде|жұмыскерде|жалға\s+алушыда)\s+қалады|ұстап\s+қалуға\s+(?:құқығы\s+жоқ|тыйым)|ұсталмайды|алынбайды|(?:may|shall|can|will|is|are)\s+not\s+(?:be\s+)?(?:withhold|withheld|retain(?:ed)?|keep|kept|hold|held|confiscat(?:e|ed))|returned\s+immediately|for\s+verification\s+only|remains?\s+with\s+the\s+(?:employee|tenant|borrower|student))/;

function hasWithholdDocuments(s) {
  if (!PERSONAL_DOC.test(s) || !HOLD_DOC_ACT.test(s)) return false;
  if (DOC_FAIR_GUARD.test(s)) return false;
  return true;
}

// ---- 9. Waiver of claims / right to sue / total exemption from liability ----

const WAIVER_DIRECT =
  /(?:(?:отказыва|отказ|лиша[а-я]*\s+себя|не\s+име[а-я]*\s+права|не\s+вправе|не\s+мож[а-я]*|не\s+смож[а-я]*|обязу[а-я]*\s+не|соглаша[а-я]*\s+не|запреща)[а-я]*\s+.{0,45}(?:претензи|требовани|иск|жалоб|обращ[а-я]*\s+в\s+суд|обращени[а-я]*\s+в\s+суд|подава[а-я]*\s+в\s+суд|судебн[а-я]*\s+защит|оспарива|обжалова|возмещени[а-я]*\s+(?:ущерб|вред|убытк))|(?:подавать|обращаться|идти)\s+в\s+суд\s+(?:нельзя|запрещено|не\s+вправе)|нельзя\s+(?:подавать\s+в\s+суд|жаловаться|предъявлять\s+претензии|требовать\s+возмещения)|(?:никаких\s+|любых\s+)?претензий\s+(?:не\s+имеет\s+и\s+не\s+(?:будет|предъявит)|предъявлять\s+не\s+(?:будет|вправе|мож[а-я]*))|не\s+предъявлять\s+.{0,20}(?:претензи|иск|требовани|жалоб)|(?:талап\s+қо[йю][а-яәғқңөұүһі]*|талап(?:тар)?(?:ынан|тан)|шағым|наразылық|(?<![а-яәғқңөұүһі])арыз|сотқа\s+(?:жүгіну|беру|шағымдану)|сотта\s+даулау|өтемақы)[а-яәғқңөұүһі,\s]*(?:бас\s+тарт|қоймайды|қоймауға|түсірмеуге|түсірмейді|бермейді|бермеуге|білдіруге\s+құқығы\s+жоқ|құқығы\s+жоқ|болмайды|тыйым\s+салынады)|(?:ешқандай|ешбір)\s+(?:талап|шағым|наразылық)[а-яәғқңөұүһі]*\s+(?:қоймайды|қоймауға|түсірмеуге|қоюға\s+құқығы\s+жоқ)|(?:waiv[a-z]*|relinquish[a-z]*|give[a-z]*\s+up|forfeit[a-z]*|surrender[a-z]*|agrees?\s+not\s+to|cannot|can't|shall\s+not|may\s+not|has\s+no\s+right\s+to)\s+.{0,45}(?:claims?|complaints?|disputes?|lawsuits?|legal\s+(?:action|proceedings)|sue|right\s+to\s+sue|go\s+to\s+court|appeal\s+to\s+court|damages|compensation|remedies)|no\s+claims?\s+(?:whatsoever|of\s+any\s+kind)\s+(?:may|shall|will)\s+be\s+(?:made|brought|filed))/;

const TOTAL_NO_LIABILITY =
  /(?:не\s+несет\s+(?:никакой\s+|любой\s+)?ответственности\s+(?:ни\s+за\s+какие|за\s+любой|за\s+любые|за\s+ущерб|за\s+вред|за\s+травм|за\s+убытк|за\s+сохранност|даже\s+при|в\s+любом\s+случае)|(?:не\s+отвеча[а-я]*|ответственности\s+не\s+нес[а-я]*)\s+за\s+(?:любой|любые|никакой|ущерб|вред|травм|убытк|пропаж|краж|порч|сохранност)|полностью\s+освобожда[а-я]*\s+от\s+(?:любой\s+|всякой\s+)?ответственности|(?:ешқандай|ешбір|кез\s+келген)\s+жауапкершілік\s+(?:көтермейді|алмайды|жүктелмейді)|жауапкершіліктен\s+толық\s+босатылады|(?<!жанама\s+)(?:зиян|залал)\s+үшін\s+жауап\s+бермейді|ештеңеге\s+жауап\s+бермей|(?:bears?|assumes?|accepts?|has)\s+no\s+(?:liability|responsibility)\s+(?:whatsoever|of\s+any\s+kind|for\s+any\s+(?:damage|injury|loss|harm|theft|failure))|(?:is|are|shall|will)\s+(?:not|never)\s+(?:be\s+held\s+)?(?:liable|responsible)\s+(?:under\s+any\s+circumstances|for\s+(?:any\s+(?:damage|injury|loss|harm|theft|failure)|anything))|(?:fully|completely)\s+(?:exempt|released|discharged)\s+from\s+(?:all\s+|any\s+)?liability)/;

const WAIVER_FAIR_GUARD =
  /(?:форс-мажор|непреодолим[а-я]*\s+сил|не\s+ограничива[а-я]*\s+право|сохраня[а-я]*\s+право\s+на|еңсерілмес\s+күш|құқығы\s+сақталады|құқығын\s+шектемейді|force\s+majeure|acts?\s+of\s+god|does\s+not\s+(?:waive|limit|restrict)|retains?\s+(?:all\s+|the\s+)?rights?|rights?\s+remain\s+intact)/;

function hasWaiverOfClaims(s) {
  if (WAIVER_FAIR_GUARD.test(s)) return false;
  return WAIVER_DIRECT.test(s) || TOTAL_NO_LIABILITY.test(s);
}

// ---- 10. Auto-renewal (silent, auto-billed, or opt-out lock-in) ----

const AUTO_RENEW_ACT =
  /(?:автоматическ[а-я]*\s+(?:продлева|продл|пролонгир|возобновля)|автопродлени|автопролонгац|счита[а-я]*\s+продленн|(?:продлева|продл|пролонгир)[а-я]*\s+(?:автоматически|по\s+умолчанию|сам[ао]?(?![a-zа-яәғқңөұүһі])|(?:еще\s+)?на\s+(?:новый\s+|следующий\s+|тот\s+же\s+|аналогичный\s+)?(?:год|срок|период|12\s+месяцев|6\s+месяцев))|автоматты\s+(?:түрде\s+)?.{0,30}(?:ұзарт|ұзар[аы]|жалғас|созыл)|өздігінен\s+.{0,30}(?:ұзарт|ұзар[аы]|жалғас|созыл)|тағы\s+бір\s+жылға\s+(?:ұзарт|ұзар[аы]|созыл|жалғас)|автоұзарту|ұзартылған\s+(?:болып\s+)?(?:есептеледі|саналады)|(?:automatically|auto[- ]?)(?:renews?|renewed|renewal|extends?|extended|extension|rolls?\s+over)|(?:renews?|extends?|rolls?\s+over)\s+(?:it\s+)?(?:automatically|for\s+(?:another|a\s+new|the\s+same)\s+(?:full\s+)?(?:year|term|12\s+months|6\s+months|period))|deemed\s+(?:renewed|extended)|tacit\s+renewal)/;

const AUTO_RENEW_TRAP =
  /(?:без\s+(?:предварительного\s+)?(?:уведомлени|предупреждени|согласи|подтверждени|заявлени|подписания)|списыва|спиш[а-я]*|списание|удержива[а-я]*\s+(?:с\s+карты|автоматически)|если\s+.{0,45}не\s+(?:подаст|пришлет|напиш|направит|уведомит|сообщит|откажется|отменит|расторгнет|заявит|получено)|на\s+(?:новый|следующий|тот\s+же|аналогичный)\s+(?:год|срок|период)|ескертусіз|хабарламай|келісім(?:ін)?сіз|растаусыз|картадан\s+(?:ақша\s+)?(?:алынады|шешіледі|ұсталады)|төлем\s+(?:автоматты\s+)?(?:алынады|шешіледі)|(?:бас\s+тартпаса|хабарламаса|жазбаса|айтпаса|өтініш\s+бермесе|жазбаша\s+ескертпесе)|тағы\s+бір\s+жылға|жаңа\s+(?:жылға|мерзімге)|сол\s+мерзімге|without\s+(?:prior\s+|advance\s+)?(?:notice|warning|consent|confirmation|approval)|charg(?:ed|es|ing|e\s+your)|bill(?:ed|s|ing)|debit(?:ed|s|ing)|deduct(?:ed|s|ing)|card\s+on\s+file|unless\s+.{0,45}(?:cancels?|cancelled|canceled|notifies?|gives?\s+(?:written\s+)?notice|opts?\s+out)|if\s+you\s+(?:do\s+not|don't)\s+cancel|for\s+(?:another|a\s+new|an\s+additional|the\s+same)\s+(?:full\s+)?(?:year|term|12\s+months|6\s+months|period))/;

const AUTO_RENEW_FAIR =
  /(?:не\s+продлева[а-я]*\s+автоматически|автоматически\s+не\s+продлева|автопродлени[а-я]*\s+(?:не\s+применяется|отсутствует|нет)|без\s+автоматического\s+продления|продление\s+только\s+(?:по|с)\s+(?:письменному\s+)?(?:согласию|соглашению)|отменить\s+в\s+любой\s+момент|отключить\s+в\s+любой\s+момент|предварительн[а-я]*\s+напоминани|напоминает\s+за\s+\d+|автоматты\s+түрде\s+ұзартылмайды|ұзарту\s+тек\s+(?:жазбаша\s+)?келісіммен|кез\s+келген\s+уақытта\s+бас\s+тарта\s+алады|does\s+not\s+(?:automatically\s+)?renew|no\s+auto(?:matic)?[- ]?renewal|renews?\s+only\s+(?:with|by)\s+(?:written\s+)?(?:consent|agreement)|cancel\s+at\s+any\s+time(?:\s+without\s+penalty)?|reminder\s+before\s+renewal|free\s+cancellation)/;

// A paid extra folded into the renewal ("insurance for 30 000 a year, added to the payments").
const PAID_EXTRA =
  /(?:(?<!\d)\d[\d\s]*\s*(?:тенге|теңге|тг|₸|tenge|kzt|\$)\s*(?:в|за|per|a|жылына|айына)\s*(?:год|месяц|year|month)|включа[а-я]*\s+в\s+(?:платеж|ежемесячн|стоимост|сумм)|төлемге\s+қосыла|added\s+to\s+(?:the\s+)?(?:payments?|bill|price))/;

// Monthly charges that only stop by a letter brought to the office: the same trap without the word "renewal".
const AUTO_DEBIT =
  /(?:автоматическ[а-я]*\s+(?:ежемесячн[а-я]*\s+)?списани|ежемесячн[а-я]*\s+автоматическ[а-я]*\s+списани|автоматты\s+түрде\s+(?:ай\s+сайын\s+)?(?:ақша\s+)?(?:шешіл|алын)|\b(?:debited|charged|withdrawn)\s+automatically|\bauto[- ]?debit|\bautomatic(?:ally)?\s+(?:monthly\s+)?(?:debit|charg))/;
const HARD_TO_STOP =
  /(?:(?:отказ|отмен|прекращени)[а-я]*\s+.{0,40}(?:только\s+)?(?:лично|в\s+офисе|в\s+отделении|письменн[а-я]*\s+.{0,20}в\s+офисе)|до\s+(?:письменного\s+)?отказа\s+.{0,30}в\s+офисе|кеңсесіне\s+(?:келіп|барып)|тек\s+кеңседе|(?:cancel|stop)[a-z]*\s+.{0,40}only\s+(?:in\s+person|at\s+(?:the|our)\s+office)|in\s+person\s+at\s+(?:the|our)\s+office)/;

function hasHardToStopDebit(s) {
  return AUTO_DEBIT.test(s) && HARD_TO_STOP.test(s);
}

function hasAutoRenewal(s) {
  if (hasHardToStopDebit(s)) return true;
  if (!AUTO_RENEW_ACT.test(s) || !(AUTO_RENEW_TRAP.test(s) || PAID_EXTRA.test(s))) return false;
  if (AUTO_RENEW_FAIR.test(s) || MUTUAL_CONSENT.test(s)) return false;
  if (!/(?:автомат|автопродл|автопролон|счита[а-я]*\s+продл|сам[ао]?(?![a-zа-яәғқңөұүһі])|по\s+умолчанию|өздігінен|автоұзарту|ұзартылған|auto|deemed|tacit|если\s+.{0,45}не\s+|бас\s+тартпаса|хабарламаса|жазбаса|unless|don't\s+cancel|do\s+not\s+cancel|списыва|спиш|картадан|charg|debit|без\s+уведомл|ескертусіз|without\s+notice)/.test(s)) {
    return false;
  }
  return true;
}

// ---- 11. Predatory loan interest (high monthly rate or compounding interest) ----

const INTEREST_OBJ =
  /(?:процент[а-я]*|вознагражден|ставк[а-я]*|займ|кредит|долг|сыйақы|пайыз|қарыз|несие|\binterest\b|\brate\b|\bloan\b|\bapr\b)/;

const MONTHLY_PERIOD =
  /(?:в\s+месяц|за\s+(?:каждый\s+)?месяц|ежемесячн|айына|ай\s+сайын|әр(?:бір)?\s+ай(?:да|ға|сайын)?|\bper\s+month\b|\bmonthly\b|each\s+month|every\s+month)/;

const COMPOUND_INTEREST =
  /(?:процент[а-я]*\s+(?:(?:начисля|взима)[а-я]*\s+)?на\s+(?:просроченн[а-я]*\s+|неуплаченн[а-я]*\s+|начисленн[а-я]*\s+)?процент|капитализаци[а-я]*\s+(?:процент|вознагражден|долг|задолженност)|сложн[а-я]*\s+процент|(?:неуплаченн|просроченн|начисленн)[а-я]*\s+(?:процент|вознагражден)[а-я]*\s+.{0,45}(?:прибавля|присоединя|добавля|включа|начисля[а-я]*\s+(?:процент|вознагражден))|пайыз(?:ға|дың\s+үстіне)\s+пайыз|(?:пайыз|сыйақы)[а-яәғқңөұүһі]*\s+.{0,35}(?:капиталдандыр|негізгі\s+(?:қарыз|борыш)(?:ға|қа)\s+қосыл|(?:кешіктірілген|төленбеген)\s+(?:пайыз|сыйақы))|күрделі\s+пайыз|\bcompound(?:s|ed|ing)?\s+(?:interest|monthly|daily|quarterly|annually)|interest\s+(?:(?:is|will\s+be|shall\s+be)\s+)?(?:accrues?|charged|accrued|calculated|computed|applied|levied)?\s*on\s+(?:any\s+)?(?:unpaid|accrued|overdue|capitalized)\s+interest|capitaliz(?:e|ed|es|ing|ation)\s+(?:of\s+)?(?:unpaid\s+|accrued\s+)?interest|(?:unpaid|accrued|overdue)\s+interest\s+.{0,35}(?:added\s+to\s+(?:the\s+)?principal|bears?\s+interest))/;

const INTEREST_FAIR_GUARD =
  /(?:не\s+начисляется|без\s+процент|без\s+капитализац|не\s+капитализир|скидк|бонус|кэшбэк|инфляц|пайызсыз|капиталдандырылмай|жеңілдік|interest[- ]free|simple\s+interest|no\s+compound|does\s+not\s+compound|not\s+compound|discount|cashback|inflation)/;

// A fee for moving the due date by days or weeks is interest under another name.
const EXTENSION_FEE = /(?:продлени|пролонгац|отсрочк|ұзарт|кейінге\s+қалдыр|\bextension\b|\broll(?:ing)?\s*over\b|\bdefer)/;
const SHORT_PERIOD = /(?:(?<!\d)(?:[1-9]|1[0-4])\s*(?:дн|день|дня|сут|күн|days?)|недел|апта|\bweeks?\b)/;

function hasPredatoryInterest(s) {
  if (INTEREST_FAIR_GUARD.test(s)) return false;
  if (EXTENSION_FEE.test(s) && SHORT_PERIOD.test(s) && /(?:комисси|плат|сыйақы|төлем|\bfee\b|\bcharge\b)/.test(s) &&
      !/(?:без\s+комисси|комиссиясыз|бесплатн|тегін|\bwithout\s+(?:a\s+)?fee\b|\bfree\s+of\s+charge\b)/.test(s) &&
      extractUncappedPercents(s).some((p) => p.value >= 5)) return true;
  if (COMPOUND_INTEREST.test(s)) return true;
  if (INTEREST_OBJ.test(s) && MONTHLY_PERIOD.test(s)) {
    if (extractUncappedPercents(s).some((p) => p.value >= 3)) return true;
  }
  return false;
}

// ---- 12. Out-of-court seizure / foreclosure of pledged property ----

const COLLATERAL_OBJ =
  /(?:залог|заложенн|ипотек|имуществ|квартир|жиль|дом[аеу]?(?![а-я])|автомобил|машин|транспорт|кепіл|мүлік|пәтер|тұрғын\s+үй|көлі[кг]|автокөлі[кг]|\bcollateral\b|\bpledg|\bmortgag|\bproperty\b|\bapartment\b|\bhouse\b|\bhome\b|\bvehicle\b|\bcar\b|\basset\b|\bsecurity\s+interest\b)/;

const SEIZURE_ACT =
  /(?:обращ[а-я]*\s+взыскан|взыскан|изъят|изыма|реализ|продать|продаж|(?:переход|станов)[а-я]*\s+(?:в\s+)?собственност|отчужд|өндіріп\s+ал|сату|сатыл|сатып\s+жібер|тартып\s+ал|меншіг?і?н?е\s+өтеді|иеліктен\s+шығар|\bseiz|\bforeclos|\brepossess|\bsell\b|\bliquidat|\btake\s+(?:possession|ownership|title)\b|becomes?\s+(?:the\s+)?property\s+of)/;

const OUT_OF_COURT =
  /(?:внесудебн|без\s+(?:решения\s+)?суда|без\s+обращения\s+в\s+суд|сотсыз|сот\s+шешімінсіз|сотқа\s+жүгінбей|out[- ]of[- ]court|without\s+(?:a\s+)?court(?:\s+order)?|non[- ]judicial|without\s+judicial)/;

const SEIZURE_FAIR_GUARD =
  /(?:запрещ|не\s+допускается|только\s+(?:по\s+решению\s+суда|в\s+судебном\s+порядке)|тек\s+сот\s+шешімімен|тыйым\s+салынады|only\s+(?:by|through)\s+(?:a\s+)?court|prohibited|(?:may|shall|can)\s*not\s+(?:seize|foreclose|sell\s+without))/;

function hasOutOfCourtSeizure(s) {
  if (SEIZURE_FAIR_GUARD.test(s)) return false;
  return COLLATERAL_OBJ.test(s) && SEIZURE_ACT.test(s) && OUT_OF_COURT.test(s);
}

// ---- 13. Unlimited liability / uncapped consequential damages (order-independent) ----

const LIAB_OBJ =
  /(?:ответственност|убытк|ущерб|вред|возмещ|жауапкершілік|залал|шығын|өте[уй]|\bliabilit|\bliable\b|\bdamages\b|\blosses\b|\bindemnif)/;

const LIAB_NO_CAP =
  /(?:неограниченн|без\s+(?:какого-либо\s+|всякого\s+)?ограничени|вне\s+зависимости\s+от\s+(?:цены|стоимости|суммы)|в\s+полном\s+объеме\s+сверх|шектеусіз|шексіз|мөлшеріне\s+(?:шектеусіз|қарамастан)|\bunlimited\b|without\s+(?:any\s+)?(?:cap|limit|limitation)|no\s+(?:cap|limit|limitation)|exceed(?:ing)?\s+the\s+(?:contract\s+)?(?:price|fees?|value))/;

const LIAB_CONSEQUENTIAL =
  /(?:упущенн[а-я]*\s+выгод|косвенн[а-я]*\s+убытк|репутационн[а-я]*\s+(?:ущерб|вред)|жанама\s+(?:залал|шығын)|(?:алынбаған|жоғалған)\s+пайда|\bconsequential\b|\bindirect\s+(?:damages|losses)\b|\blost\s+profits?\b)/;

const LIABILITY_FAIR_GUARD =
  /(?:не\s+несет\s+ответственности\s+за\s+(?:косвенн|упущенн)|(?:упущенн[а-я]*\s+выгод|косвенн[а-я]*\s+убытк)[а-я\s]*не\s+(?:возмеща|подлеж)|ограничива[а-я]*\s+(?:суммой|стоимостью|размером)|не\s+превыша[а-я]*\s+(?:сумму|стоимость|размер)|жанама\s+(?:залал|шығын)\s+үшін\s+жауап\s+бермейді|шарт\s+сомасымен\s+шектеледі|(?:not|never|no)\s+(?:be\s+)?liable\s+for\s+(?:any\s+)?(?:indirect|consequential|incidental|lost\s+profits?)|excludes?\s+(?:indirect|consequential|lost\s+profits?)|(?:liability|damages)\s+(?:is|are|shall\s+be)\s+(?:limited|capped)\s+(?:to|at)|neither\s+party\s+(?:is|shall\s+be)\s+liable\s+for\s+(?:indirect|consequential)|форс-мажор|force\s+majeure)/;

function hasUnlimitedLiability(s) {
  if (LIABILITY_FAIR_GUARD.test(s)) return false;
  return LIAB_OBJ.test(s) && (LIAB_NO_CAP.test(s) || LIAB_CONSEQUENTIAL.test(s));
}

// ---- 14. Deemed / silent acceptance of services or work ----

const ACCEPTANCE_OBJ =
  /(?:услуг|работ|акт[а-я]*\s+(?:выполненных|оказанных|прием|сдачи)|результат|қызмет|жұмыс|қабылдау\s+акті|нәтиже|\bservices?\b|\bwork\b|\bdeliverables?\b|\bacceptance\b)/;

const DEEMED_ACCEPTED =
  /(?:(?:счита[а-я]*|призна[а-я]*)\s+(?:принят|оказанн|выполненн|подписанн|согласованн)|автоматическ[а-я]*\s+приемк|принят[а-я]*\s+по\s+умолчанию|(?:қабылданған|орындалған|көрсетілген|қол\s+қойылған)\s+(?:болып\s+)?(?:есептеледі|саналады|танылады)|(?:қабылданды|орындалды|көрсетілді)\s+деп\s+(?:есептеледі|саналады|танылады)|автоматты\s+түрде\s+қабылдан|(?:deemed|considered|treated\s+as)\s+(?:fully\s+|automatically\s+)?(?:accepted|approved|completed|delivered|satisfactory)|automatic(?:ally)?\s+(?:accepted|approved|acceptance))/;

const SILENT_ACCEPT_COND =
  /(?:если\s+.{0,45}(?:не\s+(?:направит|поступит|представит|предоставит|заявит|подпишет|возразит)|мотивированн[а-я]*\s+отказ)|при\s+отсутствии\s+(?:письменн[а-я]*\s+)?(?:возражен|замечан|претенз|отказа)|по\s+умолчанию|без\s+подписания\s+акта|(?:наразылық|ескерту|бас\s+тарту|шағым)[а-яәғқңөұүһі]*\s+(?:білдірмесе|түспесе|жібермесе|болмаса)|(?:қабылдамаса|қол\s+қоймаса|келіспесе)(?:\s+да|\s+де)?|актіге\s+қол\s+қоймаса|unless\s+.{0,45}(?:objects?|objection|rejects?|notifies?|written\s+notice|disputes?)|if\s+(?:the\s+)?(?:client|customer|buyer)\s+(?:does\s+not|fails\s+to)\s+(?:object|reject|respond|notify|sign)|by\s+default|without\s+(?:a\s+)?signed\s+acceptance)/;

const ACCEPT_FAIR_GUARD =
  /(?:не\s+счита[а-я]*\s+принят|только\s+после\s+подписания\s+акта|қабылданған\s+болып\s+есептелмейді|тек\s+актіге\s+қол\s+қойылған\s+соң|not\s+(?:be\s+)?deemed\s+accepted|only\s+upon\s+(?:signed\s+|written\s+)?acceptance)/;

function hasDeemedAcceptance(s) {
  if (ACCEPT_FAIR_GUARD.test(s)) return false;
  if (!ACCEPTANCE_OBJ.test(s) || !DEEMED_ACCEPTED.test(s)) return false;
  if (!SILENT_ACCEPT_COND.test(s) && !hasShortDuration(s)) return false;
  // A generous 10+ day review window is normal in B2B unless paired with "without signed act".
  const longWindow = /(?<!\d)(?:1\d|[2-9]\d)\s*(?:календарн[а-я]*\s+|рабоч[а-я]*\s+|күнтізбелік\s+|жұмыс\s+|calendar\s+|business\s+|working\s+)?(?:дн|күн|days?)/.test(s);
  if (longWindow && !/(?:без\s+подписания|without\s+(?:a\s+)?signed)/.test(s)) return false;
  return true;
}

// ---- 15. Debt acceleration / callable on demand (order-independent) ----

const LOAN_OBJ =
  /(?:займ|кредит|долг|задолженност|қарыз|несие|берешек|\bloan\b|\bdebt\b|\bprincipal\b|\bbalance\b|\boutstanding\s+(?:amount|sum|balance|debt|loan)\b)/;

const WHOLE_DEBT_OBJ =
  /(?:(?:вс(?:ю|е|ей|я)|весь)\s+(?:оставш[а-я]*\s+)?(?:сумм|долг|задолженност|остат|займ|кредит)|полн[а-я]*\s+(?:сумм|возврат|погашен|долг)|бүкіл\s+(?:сома|қарыз|берешек)|толық\s+(?:сома|қарыз|қайтар|өте)|\b(?:entire|whole|full|all|remaining|total)\s+(?:outstanding\s+)?(?:sum|amount|balance|loan|debt|principal)\b|\bcall\s+in\s+(?:the\s+)?(?:whole\s+|entire\s+|full\s+)?loan\b)/;

const RECALL_ACT =
  /(?:потребова|требова|возврат|вернуть|погашен|погасить|қайтаруды\s+талап|өтеуді\s+талап|талап\s+ете|талап\s+қою|\bdemand\b|\brepay|\brecall\b|\bcall\s+in\b|due\s+and\s+payable|\baccelerat)/;

const DELAY_TRIGGER = /(?:просрочк|задержк|кешіктір|кешіксе|\boverdue\b|late\s+payment|\bis\s+late\b|\bpaid\s+late\b|\bdelay\b|\bdefault\b)/;

const URGENT_OR_EARLY =
  /(?:немедленн|досрочн|в\s+течение\s+(?:сут|одного|двух|трех|\d+\s*(?:сут|дн|час))|дереу|мерзімінен\s+бұрын|\d+\s*(?:күн|сағат)\s+ішінде|\bimmediately\b|\bforthwith\b|\bearly\b|due\s+and\s+payable|\bwithin\s+(?:\d{1,2}|one|two|three|a)\s+(?:hours?|days?)\b)/;

const ARBITRARY_RECALL =
  /(?:по\s+первому\s+требовани|в\s+любой\s+(?:день|момент)|в\s+любое\s+время|по\s+(?:своему|собственному)\s+усмотрению|без\s+объяснения\s+причин|когда\s+(?:пожела|захоч)|кез\s+келген\s+(?:уақытта|сәтте|күні)|бірінші\s+талаппен|өз\s+қалауынша|\bon\s+demand\b|\bupon\s+demand\b|at\s+any\s+(?:time|moment|day)|whenever\s+(?:it|he|she|the\s+lender)\s+(?:wishes|chooses|wants|decides)|for\s+any\s+reason|at\s+(?:its|the\s+lender'?s)\s+(?:sole\s+)?discretion)/;

const ACCEL_FAIR_GUARD =
  /(?:не\s+вправе\s+требовать\s+досрочн|только\s+в\s+судебном\s+порядке|по\s+графику|талап\s+етуге\s+құқығы\s+жоқ|кесте\s+бойынша|(?:may|shall|can)\s*not\s+(?:demand|call|accelerate)|only\s+(?:after|upon)\s+(?:60|90)\s+days|according\s+to\s+the\s+schedule)/;

function hasDebtAcceleration(s) {
  if (ACCEL_FAIR_GUARD.test(s)) return false;
  if (!WHOLE_DEBT_OBJ.test(s) || !RECALL_ACT.test(s)) return false;
  if (DELAY_TRIGGER.test(s) && URGENT_OR_EARLY.test(s)) return true;
  return LOAN_OBJ.test(s) && ARBITRARY_RECALL.test(s);
}

// ---- 16. Salary / wage assignment as collateral ----

const SALARY_ASSIGN_OBJ = /(?:зарплат|заработн[а-я]*\s+плат|оклад|доход[а-я]*|жалақы|еңбекақы|табыс|\bsalar(?:y|ies)\b|\bwages?\b|\bearnings?\b|\bincome\b)/;
const SALARY_ASSIGN_ACT = /(?:уступа|переда[а-я]*\s+(?:право\s+на|в\s+залог|в\s+обеспечение)|закладыва|в\s+залог|удержива[а-я]*\s+(?:всю|100\s*%)|кепілге\s+(?:қояды|береді)|беріп\s+қояды|толық\s+ұстап\s+қалады|\bassigns?\b|\bassignment\s+of\b|\bpledges?\b|\bgarnish)/;
const SALARY_ALL_OR_FUTURE = /(?:всю|весь|100\s*%|будущ[а-я]*|текущ[а-я]*\s+и\s+будущ|барлық|болашақ|қазіргі\s+және\s+болашақ|\ball\b|\bentire\b|\bfull\b|\bfuture\b|present\s+and\s+future)/;
const SALARY_ASSIGN_FAIR = /(?:не\s+может\s+быть\s+передан|не\s+более\s+(?:20|50)\s*%|по\s+решению\s+суда|сот\s+шешімімен|not\s+assign|prohibited|only\s+by\s+court\s+order|up\s+to\s+(?:10|20|25)%)/;

function hasSalaryAssignment(s) {
  if (SALARY_ASSIGN_FAIR.test(s)) return false;
  return SALARY_ASSIGN_OBJ.test(s) && SALARY_ASSIGN_ACT.test(s) && SALARY_ALL_OR_FUTURE.test(s);
}

// ---- 17. Unilateral terms / deadline extension (order-independent) ----

const TERMS_OBJ =
  /(?:программ|условия\s+договора|обязанност|график|часы\s+работы|расписани|перечень\s+(?:услуг|занятий)|жұмыс\s+уақыты|сабақ\s+кестесі|\bopening\s+hours\b|\b(?:list\s+of\s+)?classes\b|срок[а-я]*\s+(?:выполнени|оказани|действи|работ|услуг)|преподавател|шарт\s+талап|мерзім|бағдарлама|кесте|\bterms\b|\bscope\b|\bschedule\b|\bdeadlines?\b|\btimeline\b|\bprogram\b)/;

const TERMS_CHANGE_ACT =
  /(?:замен|измен|меня[а-я]*|продл|перенос|өзгерт|ұзарт|ауыстыр|кейінге\s+қалдыр|\breplace\b|\bchang[a-z]*|\bmodif[a-z]*|\balter[a-z]*|\bextend[a-z]*|\bpostpon[a-z]*)/;

const TERMS_FAIR_GUARD =
  /(?:по\s+вине\s+заказчика|при\s+задержке\s+(?:со\s+стороны\s+)?заказчик|тапсырыс\s+берушінің\s+кінәсінен|due\s+to\s+(?:the\s+)?client'?s\s+delay|форс-мажор|force\s+majeure)/;

// Swapping a teacher after warning the customer is ordinary; changing the program or the
// terms is not, and neither is a swap made "at its discretion" or "without notice".
const TEACHER_ONLY_OBJ = /(?:преподавател|учител|тренер|оқытушы|мұғалім|жаттықтырушы|\bteachers?\b|\binstructors?\b|\btutors?\b|\bcoach(?:es)?\b)/;
const OTHER_TERMS_OBJ =
  /(?:программ|условия\s+договора|обязанност|график|срок[а-я]*\s+(?:выполнени|оказани|действи|работ|услуг)|шарт\s+талап|мерзім|бағдарлама|кесте|\bterms\b|\bscope\b|\bschedule\b|\bdeadlines?\b|\btimeline\b|\bprogram\b|\btopics?\b|\bdates?\b|тем[аыу]|дат[аыу])/;
const ONE_SIDED_WITHOUT_WARNING =
  /(?:односторонн|без\s+(?:предварительного\s+)?(?:согласи|уведомлени|предупреждени)|по\s+(?:своему|собственному)\s+усмотрению|в\s+любое\s+время|біржақты|ескертусіз|кез\s+келген|өз\s+қалауынша|unilateral|without\s+(?:prior\s+)?(?:consent|notice|warning)|at\s+any\s+time|discretion)/;

function hasUnilateralTerms(s) {
  if (MUTUAL_CONSENT.test(s) || PRICE_NEGATED_OR_FIXED.test(s) || TERMS_FAIR_GUARD.test(s)) return false;
  if (!TERMS_OBJ.test(s) || !TERMS_CHANGE_ACT.test(s) || !UNILATERAL_MARKER.test(s)) return false;
  if (TEACHER_ONLY_OBJ.test(s) && !OTHER_TERMS_OBJ.test(s) && !ONE_SIDED_WITHOUT_WARNING.test(s)) return false;
  return true;
}

// ---- 18. Debt told to people around the borrower ----
// Who learns about the debt matters, not the exact verb: relatives, the employer, friends.

const DEBT_WORD = /(?:долг|задолженност|просрочк|займ|қарыз|берешек|\bdebts?\b|\barrears\b|\boverdue\b|\bloan\b)/;
const PEOPLE_AROUND =
  /(?:родственник|родн(?:ым|ых)|семь[еиюя]|членам\s+семьи|супруг|работодател|по\s+месту\s+работы|коллег|друз[ья]|знакомы|сосед|туыс|туған|отба(?:сы|сын)|жұмыс\s+беруші|әріптес|достар|көрші|\bfamily\b|\brelatives?\b|\bfriends?\b|\bemployers?\b|\bcolleagues?\b|\bneighbou?rs?\b)/;
const TELL_ACT =
  /(?:переда|сообщ|раскры|разглаш|информир|уведомл|звон|связ[а-я]*\s+с|обраща[а-я]*\s+к|хабарла|айт(?:а|у|ып)|жеткіз|беруге|береді|\bcontact|\bdisclos|\binform|\bnotif|\btell|\bshar|\bcall|\breach\s+out)/;
const TELL_FAIR_GUARD =
  /(?:не\s+(?:переда|сообща|раскрыва|разглаша|связыва|звон|обраща)|не\s+вправе|запреща|только\s+(?:с\s+(?:письменного\s+)?согласия|по\s+решению\s+суда)|берілмейді|хабарланбайды|айтылмайды|құқығы\s+жоқ|тыйым|(?:will|shall|may|must|does)\s+not\s+(?:\w+\s+)?(?:contact|disclose|share|tell|inform|notify|call)|never\s+(?:contacts?|discloses?|tells?)|not\s+(?:passed|sold|disclosed)\s+to\s+third|only\s+with\s+(?:the\s+)?(?:borrower'?s\s+)?(?:written\s+)?consent)/;

function hasDebtToolsAroundBorrower(s) {
  if (TELL_FAIR_GUARD.test(s)) return false;
  return DEBT_WORD.test(s) && PEOPLE_AROUND.test(s) && TELL_ACT.test(s);
}

// ---- 19. Ban on working for others after the contract ends ----
// Three parts must meet: after the end, a ban or a promise not to, and work for someone else.

const AFTER_END =
  /(?:после\s+(?:увольнени|расторжени|окончани|прекращени|истечени)|в\s+течение\s+.{0,25}после|аяқталғаннан\s+(?:кейін|соң)|шыққаннан\s+(?:кейін|соң)|бұзылғаннан\s+(?:кейін|соң)|after\s+(?:leaving|termination|the\s+(?:end|termination|expiry)|this\s+(?:agreement|contract)\s+ends|employment\s+ends|the\s+(?:agreement|contract)\s+ends)|following\s+(?:termination|the\s+end))/;
const BAN_OR_PROMISE =
  /(?:не\s+вправе|запреща|не\s+может|обязу[а-я]*\s+не|не\s+будет|құқығы\s+жоқ|тыйым|болмайды|(?:көрсет|істе|жаса|ал)(?:пейді|мейді|байды)|(?:көрсет|істе|жаса)(?:пеуге|меуге)|shall\s+not|may\s+not|must\s+not|will\s+not|agrees?\s+not\s+to|is\s+prohibited|cannot)/;
const WORK_FOR_OTHERS =
  /(?:работ[а-я]*\s+(?:у|в|на)\s+(?:других|друг[а-я]*|ин[а-я]*|конкурент|сторонн)|трудоустр|оказыва[а-я]*\s+(?:аналогичн|подобн|такие)|сотруднича[а-я]*\s+с\s+(?:другими|конкурент)|конкурент|бәсекелес\s+(?:компания|ұйым|фирма)|басқа\s+(?:тапсырыс\s+беруші|жұмыс\s+беруші|компания|ұйым)|(?:осындай|ұқсас)\s+қызмет|жұмыс\s+істе|\bcompet(?:e|itor|ing)|\bwork\s+for\s+(?:any\s+)?(?:other|another|a\s+competitor)|\bsimilar\s+services\b|\bother\s+(?:clients|employers|companies)\b)/;
const NON_COMPETE_FAIR =
  /(?:вправе\s+работать|может\s+работать|жұмыс\s+істей\s+алады|құқылы|may\s+work|is\s+free\s+to|confidential|конфиденциал|құпия)/;

function hasBroadNonCompete(s) {
  if (NON_COMPETE_FAIR.test(s)) return false;
  return AFTER_END.test(s) && BAN_OR_PROMISE.test(s) && WORK_FOR_OTHERS.test(s);
}

// ---- 20. Full price owed after being sent away from a course or service ----

const SENT_AWAY =
  /(?:отчисл|исключ[а-я]*\s+из|снима[а-я]*\s+с\s+(?:обучени|курс)|шығарыл|шығарып\s+жібер|оқудан\s+шығар|\bexpell?ed\b|\bdismissed\s+from\s+the\s+(?:course|program)|\bremoved\s+from\s+the\s+(?:course|program))/;
const FULL_PRICE_OWED =
  /(?:полн[а-я]*\s+стоимост|всю\s+стоимост|стоимост[а-я]*\s+(?:всего|полного)\s+(?:курс|обучени)|толық\s+құн|бүкіл\s+құн|(?:full|entire|whole)\s+(?:price|fee|cost|tuition))/;

function hasFullPriceAfterExpulsion(s) {
  return SENT_AWAY.test(s) && FULL_PRICE_OWED.test(s) &&
    /(?:обязан|оплачива|уплачива|выплачива|төлеуге|төлейді|\bpay|\bowes?\b)/.test(s) &&
    !/(?:не\s+обязан|не\s+(?:взима|оплачива)|возвраща|қайтарылады|міндетті\s+емес|not\s+(?:required|obliged)|refunded)/.test(s);
}

// ---- 21. Leaving early means paying every month that is left ----

const REMAINING_PERIOD =
  /(?:(?:оставш[а-я]*|остальн[а-я]*)\s+(?:\S+\s+){0,2}(?:срок|месяц|период)|(?:весь|всего|все)\s+(?:оставш[а-я]*\s+)?(?:срок|месяц)[а-я]*\s+(?:аренды|договора|найма|до\s+конца)|қалған\s+(?:\S+\s+){0,2}(?:ай|мерзім)|(?:remaining|rest\s+of\s+the|balance\s+of\s+the)\s+(?:\S+\s+){0,2}(?:months?|term|lease|period))/;
const LEAVES_EARLY =
  /(?:досрочн|ранее\s+срока|раньше\s+срока|до\s+окончания\s+срока|мерзімінен\s+бұрын|ерте\s+шықса|\bearly\b|before\s+the\s+(?:end|term\s+ends))/;

function hasPayRemainingTerm(s) {
  if (!LEAVES_EARLY.test(s) || !REMAINING_PERIOD.test(s)) return false;
  if (/(?:возвраща|верн[её]т|қайтарады|қайтарылады|\breturns?\b|\brefund)/.test(s)) return false; // The money goes back.
  if (!/(?:оплачива|оплат|уплачива|выплачива|плат[ия]т|төлей|төлеу|ақы|\bpays?\b|\bowes?\b|\brent\b)/.test(s)) return false;
  return !/(?:только\s+за\s+(?:фактическ|время\s+проживания)|нақты\s+тұрған|only\s+for\s+(?:the\s+)?(?:time|days)\s+stayed|не\s+обязан|не\s+выплачива|не\s+взыскива|міндетті\s+емес|төлемейді|not\s+(?:required|obliged|obligated)\s+to\s+pay|no\s+(?:further\s+)?rent|до\s+заселения\s+нового|until\s+a\s+new\s+tenant|жаңа\s+жалға\s+алушы)/.test(s);
}

// ---- 22. The lender may take money from any account without asking ----

const ANY_ACCOUNT =
  /(?:(?:любых|любого|всех|любой|любые|всех\s+своих|любых\s+своих)\s+(?:своих\s+)?(?:банковск[а-я]*\s+)?(?:сч[её]т|карт)|кез\s+келген\s+(?:банк\s+)?(?:шот|карта)|барлық\s+(?:банк\s+)?(?:шот|карта)|\bany\s+(?:of\s+(?:the\s+)?\w+'?s?\s+)?(?:bank\s+)?(?:accounts?|cards?)\b|\ball\s+(?:\w+'?s?\s+)?(?:bank\s+)?accounts\b)/;
const TAKE_MONEY = /(?:списыва|списан|списат|безакцепт|взыскива|изыма|шеш(?:у|іп|еді)|ұста(?:у|п)|есептен\s+шығар|\bdebit|\bwithdraw|\bcharge|\bdeduct|\bcollect)/;
const NO_NEW_CONSENT =
  /(?:без\s+(?:дополнительного\s+|отдельного\s+|его\s+|ее\s+|какого-либо\s+)?(?:согласи|акцепт|распоряжени|разрешени)|безакцепт|келісім(?:ін)?сіз|рұқсат(?:ын)?сыз|without\s+(?:any\s+)?(?:further\s+|additional\s+|prior\s+|separate\s+)?(?:consent|authori[sz]ation|approval|permission|notice))/;
const DEBIT_FAIR_GUARD =
  /(?:не\s+вправе|не\s+может|запреща|только\s+(?:с|по)\s+(?:письменно|отдельно)|тек\s+.{0,30}келісім|құқығы\s+жоқ|(?:may|shall|can|will)\s*not|only\s+with\s+(?:the\s+)?(?:\w+'?s?\s+)?(?:written\s+)?consent)/;

function hasBlanketDebit(s) {
  if (DEBIT_FAIR_GUARD.test(s)) return false;
  return ANY_ACCOUNT.test(s) && TAKE_MONEY.test(s) && NO_NEW_CONSENT.test(s);
}

// ---- 23. Rights to the work pass before it is paid for ----

const WORK_RIGHTS =
  /(?:прав[аоу]?\s+(?:на\s+(?:результат|работ|дизайн|материал|ролик|произведени)|собственности)|исключительн[а-я]*\s+прав|авторск[а-я]*\s+прав|құқық(?:тар)?[ығ]?|\brights?\b|\bownership\b|\bcopyright\b|\bintellectual\s+property\b|\btitle\s+to\s+the\s+work\b)/;
const RIGHTS_MOVE = /(?:переход|переда|отчужда|өтеді|беріледі|\bpass(?:es)?\b|\btransfer|\bvest)/;
const BEFORE_PAY =
  /(?:до\s+(?:полной\s+|любой\s+|какой-либо\s+)?(?:оплаты|выплаты|получения\s+(?:оплаты|денег))|независимо\s+от\s+(?:оплаты|того,?\s+оплачен)|(?:ақы|төлем)\s+төленгенге\s+дейін|төлемге\s+дейін|төленгеніне\s+қарамастан|before\s+(?:any\s+|full\s+|the\s+)?payment|before\s+(?:the\s+)?(?:fee|invoice)\s+is\s+paid|regardless\s+of\s+(?:whether\s+)?(?:payment|it\s+is\s+paid)|regardless\s+of\s+whether\s+.{0,30}\bpaid\b|whether\s+or\s+not\s+.{0,30}paid)/;

function hasRightsBeforePayment(s) {
  return WORK_RIGHTS.test(s) && RIGHTS_MOVE.test(s) && BEFORE_PAY.test(s);
}

// ---- 24. Warranty lost over a late payment ----

const WARRANTY =
  /(?:гаранти(?:йн|я|и|ю)|кепілдік\s+(?:жөндеу|қызмет|міндеттеме|мерзім)|\bwarrant(?:y|ies)\b|\bguarantee\b)/;
const WARRANTY_GONE =
  /(?:утрачива|утрат|теря|прекраща|аннулир|не\s+действ|не\s+распростран|только\s+при\s+отсутствии|лиша|жойыл|күшін\s+жоя|тоқтатыла|\bvoid\b|\blost\b|\bforfeit|\bceases?\b|\bcancell?ed\b|\bonly\s+if\b|\bexpires?\b)/;
const PAYMENT_TROUBLE =
  /(?:задолженност|просрочк|неуплат|долг|берешек|кешік|төлемеу|\blate\s+payment|\boverdue\b|\bunpaid\b|\barrears\b|\bmissed\s+(?:a\s+)?payment|\bany\s+delay\s+in\s+payment)/;
const WARRANTY_FAIR_GUARD =
  /(?:не\s+утрачива|сохраня|независимо\s+от\s+(?:оплаты|задолженност)|сақталады|regardless\s+of|(?:is|remains)\s+(?:valid|in\s+force)\s+even)/;

function hasWarrantyLostOnDebt(s) {
  if (WARRANTY_FAIR_GUARD.test(s)) return false;
  return WARRANTY.test(s) && WARRANTY_GONE.test(s) && PAYMENT_TROUBLE.test(s);
}

// ---- 25. A student may not study anywhere else ----

const STUDY_ELSEWHERE =
  /(?:(?:учиться|обучаться|проходить\s+обучение|посещать\s+(?:курсы|занятия))\s+.{0,40}(?:други[хм]|ины[хм]|конкурент|сторонн)|(?:други[хм]|ины[хм]|конкурирующи[хм])\s+(?:школ|курс|учебн|образовательн|центр)[а-я]*|бәсекелес\s+(?:оқу|білім)|басқа\s+(?:оқу|білім\s+беру)\s+(?:орталы|мекеме|курс)|\b(?:study|enrol+|take\s+courses)\b.{0,40}\b(?:other|another|competing|rival)\b|\b(?:other|competing|rival)\s+(?:schools?|course\s+providers?|training\s+centers?|centres?|academies)\b)/;
const STUDY_WORD = /(?:уч(?:иться|ебн)|обуч|курс|оқу|оқуға|білім|\bstud|\bcourse|\benrol|\bschool|\btraining)/;
const STUDY_BAN = /(?:не\s+вправе|запреща|не\s+может|обязу[а-я]*\s+не|құқығы\s+жоқ|тыйым|болмайды|оқымай|\bshall\s+not\b|\bmay\s+not\b|\bmust\s+not\b|\bis\s+prohibited\b|\bagrees?\s+not\s+to\b)/;

function hasStudyBan(s) {
  return STUDY_WORD.test(s) && STUDY_ELSEWHERE.test(s) && STUDY_BAN.test(s);
}

// ---- 26. On call day and night, holidays included ----

const ALWAYS_REACHABLE =
  /(?:круглосуточно|в\s+любое\s+время\s+суток|24\s*\/\s*7|24\s+часа\s+в\s+сутки|тәулік\s+бойы|күндіз-түні|кез\s+келген\s+уақытта\s+(?:хабарласуға|байланыс)|\b24\s*\/\s*7\b|\bround\s+the\s+clock\b|\bday\s+and\s+night\b|\bat\s+all\s+times\b|\bany\s+time\s+of\s+(?:the\s+)?day\s+or\s+night\b)/;
const BE_ON_CALL =
  /(?:на\s+связи|отвечать\s+на\s+(?:звонки|сообщения)|выходить\s+на\s+работу\s+по\s+(?:первому\s+)?(?:вызову|требованию)|байланыста|қоңырауға\s+жауап|хабарламаға\s+жауап|\bavailable\b|\breachable\b|\bon\s+call\b|\banswer\s+(?:calls|messages|the\s+phone))/;
const REST_TIME = /(?:выходн|отпуск|праздни|демалыс|мереке|\bweekends?\b|\bholidays?\b|\bvacation\b|\bleave\b|\bdays?\s+off\b)/;
const ON_CALL_FAIR = /(?:оплачива|дополнительн[а-я]*\s+оплат|по\s+графику\s+дежурств|не\s+обязан|не\s+чаще|төленеді|міндетті\s+емес|\bpaid\b|\bnot\s+(?:required|obliged)\b|\brota\b|\bcompensat)/;

function hasAlwaysOnCall(s) {
  if (ON_CALL_FAIR.test(s)) return false;
  return ALWAYS_REACHABLE.test(s) && BE_ON_CALL.test(s) && (REST_TIME.test(s) || /(?:обязан|міндетті|\bmust\b|\bshall\b)/.test(s));
}

// ---- 27. Lessons count as given even when the student is ill ----

const LESSON = /(?:заняти|урок|сабақ|\blessons?\b|\bclass(?:es)?\b|\bsessions?\b)/;
const MISSED = /(?:пропущенн|пропуск|не\s+посещ|келмеген|өткізіп\s+алған|қатыспаған|\bmissed\b|\bnot\s+attended\b|\babsen)/;
const COUNTS_AS_GIVEN =
  /(?:считаются\s+(?:проведенн|оказанн|использованн)|сгора|не\s+переносятся|не\s+компенсиру|не\s+возмеща|өткізілген\s+(?:болып\s+)?(?:есептеледі|саналады)|ауыстырылмайды|күйіп\s+кетеді|\bcount(?:ed)?\s+as\s+(?:given|held|used|delivered|taken)\b|\bare\s+forfeited\b|\bforfeit\b|\bare\s+not\s+(?:rescheduled|refunded|made\s+up)\b|\bwill\s+not\s+be\s+(?:rescheduled|refunded|made\s+up)\b)/;
const EVEN_ILL = /(?:даже\s+при\s+болезни|в\s+том\s+числе\s+по\s+болезни|независимо\s+от\s+причин|по\s+любой\s+причине|ауырса\s+да|себебіне\s+қарамастан|кез\s+келген\s+себеппен|\beven\s+(?:if|when)\s+(?:the\s+\w+\s+is\s+)?(?:ill|sick)\b|\bfor\s+any\s+reason\b|\bregardless\s+of\s+(?:the\s+)?reason\b|\bincluding\s+(?:illness|sickness)\b)/;
const LESSON_FAIR = /(?:кроме\s+(?:болезни|случаев\s+болезни)|при\s+болезни\s+.{0,40}(?:переносятся|переносится|возмещ)|по\s+справке|анықтама|\bexcept\s+(?:for\s+)?(?:illness|sickness)\b|\bwith\s+a\s+(?:doctor'?s\s+)?note\b|\bmedical\s+certificate\b)/;

function hasLessonsLostWhenIll(s) {
  if (LESSON_FAIR.test(s)) return false;
  return LESSON.test(s) && MISSED.test(s) && COUNTS_AS_GIVEN.test(s) && EVEN_ILL.test(s);
}

// ---- Rule list (same exported IDs as public/i18n.js quickReasons) ----

const RULES = [
  { id: 'non_refundable', test: (s) => hasNonRefundableDeposit(s) || hasFullPriceAfterExpulsion(s) },
  { id: 'unilateral_price', test: hasUnilateralPrice },
  { id: 'short_termination', test: hasShortNoticeTermination },
  { id: 'excessive_penalty', test: hasExcessivePenalty },
  { id: 'predatory_interest', test: hasPredatoryInterest },
  {
    id: 'early_repayment_fee',
    test: (s) =>
      /(?:досрочн[а-я]*\s+(?:погашен|возврат|оплат)|ранее\s+срока|мерзімінен\s+бұрын\s+(?:өте|қайтар|жаб)|early\s+(?:repayment|payoff|settlement)|prepay(?:ment|ing)?\s+(?:the\s+)?(?:loan|debt|balance)|repa(?:y(?:s|ing)?|id)\s+early|pay(?:s|ing)?\s+off\s+early|ahead\s+of\s+schedule)/.test(s) &&
      !/(?:без\s+(?:комисси|штраф)|бесплатно|только\s+за\s+фактическ|пропорционально\s+фактическ|пересчитыва[а-я]*|комиссиясыз|айыппұлсыз|нақты\s+пайдаланған|without\s+(?:fee|penalty)|no\s+(?:fee|penalty)|only\s+for\s+(?:the\s+)?actual|accrued\s+to\s+date|prorated|recalculated|(?<!\d)0\s*%)/.test(s) &&
      ((/(?:комисси|штраф|айыппұл|\bfee\b|\bpenalty\b|\bcharge\b)/.test(s) &&
        extractUncappedPercents(s).some((p) => p.value >= 5)) ||
        (INTEREST_OBJ.test(s) &&
          /(?:весь|полн[а-я]*|всю|оставш[а-я]*|первоначальн[а-я]*|бүкіл|толық|қалған|\bfull\b|\ball\b|\bentire\b|\bwhole\b|\boriginal\b|\bremaining\b|\bscheduled\b)/.test(s) &&
          /(?:срок|период|мерзім|\bterm\b|\bperiod\b|(?:полн[а-я]*|всю)\s+(?:сумм[а-я]*\s+)?(?:процент|вознагражден)|(?:full|all|entire|total|scheduled)\s+interest)/.test(s)) ||
        /(?:запреща[а-я]*\s+досрочн|не\s+допускается\s+досрочн|тыйым\s+салынады|prohibited|not\s+permitted)/.test(s)),
  },
  { id: 'entry_without_notice', test: hasEntryWithoutNotice },
  { id: 'major_repairs', test: hasMajorRepairsOnTenant },
  {
    id: 'full_remaining_term',
    test: (s) =>
      hasPayRemainingTerm(s) ||
      /(?:досрочн|ранее\s+срока|мерзімінен\s+бұрын|moves?\s+out\s+early|leaves?\s+early|early\s+(?:termination|exit|departure))/.test(s) &&
      /(?:весь\s+оставш[а-я]*\s+срок|все\s+оставш[а-я]*\s+месяц|за\s+весь\s+срок|до\s+конца\s+срока|қалған\s+(?:мерзімнің|айлардың)\s+барлығы|бүкіл\s+қалған\s+мерзім|entire\s+remaining\s+term|full\s+remaining\s+term|all\s+remaining\s+months|balance\s+of\s+the\s+(?:term|lease))/.test(s) &&
      !/(?:только\s+за\s+(?:фактическ|время\s+проживания)|нақты\s+тұрған|only\s+for\s+(?:the\s+)?(?:time|days)\s+stayed|не\s+обязан|не\s+выплачива|міндетті\s+емес|not\s+(?:required|obliged|obligated)\s+to\s+pay)/.test(s),
  },
  { id: 'unpaid_probation', test: hasUnpaidProbation },
  { id: 'unpaid_overtime', test: hasUnpaidOvertime },
  {
    id: 'delay_salary',
    test: (s) =>
      /(?:зарплат|заработн[а-я]*\s+плат|работодател[а-я]*\s+.{0,35}выплат|выплат[а-я]*\s+заработ|оплат[а-я]*\s+труда|жалақы|еңбекақы|\bsalary\b|\bwages?\b)/.test(s) &&
      /(?:вправе\s+(?:задерж|отлож|приостанов|перенос)|может\s+(?:задерж|отлож|приостанов)|задерживать\s+выплату|кешіктіруге\s+(?:құқылы|алады)|кейінге\s+қалдыруға|(?:may|can|reserves?\s+the\s+right\s+to)\s+(?:delay|postpone|defer|withhold)\s+(?:payment|salary|wages?))/.test(s) &&
      !/(?:пен[яию]|штраф|өсімпұл|айыппұл|penalty\s+required\s+by\s+law|не\s+вправе\s+задерж|запреща)/.test(s),
  },
  {
    id: 'exit_penalty',
    test: (s) =>
      // What the employer pays on leaving is the employee's right, not a trap.
      !/(?:работодател[а-я]*\s+(?:обязан[а-я]*\s+)?(?:выплачива|выплатить|возмеща|возмест|возвраща)|жұмыс\s+беруші\s+.{0,40}(?:төлейді|өтейді|қайтарады)|employer\s+(?:shall\s+|must\s+|will\s+)?(?:pays?|reimburs|repay))/.test(s) &&
      /(?:при\s+увольнении|уволится|увольняется|ранее\s+\d+\s+лет|до\s+окончания\s+срока|жұмыстан\s+шыққан|жұмыстан\s+(?:шықса|кетсе|босаса)|жұмыстан\s+шығып\s+кетсе|мерзімінен\s+бұрын\s+шықса|upon\s+resignation|if\s+the\s+employee\s+(?:leaves|resigns|quits)|(?:resigns|leaves|quits)\s+(?:the\s+company\s+)?within)/.test(s) &&
      /(?:выплачива|возмеща|верн[а-я]*|возвраща|штраф|төлейді|өтейді|қайтарады|айыппұл|must\s+pay|shall\s+pay|pays?\s+a\s+penalty|reimburs|\brepay|pay\s+back)/.test(s) &&
      /(?:\d{2,3}[ ,]?\d{3}|обучени|оқыту|training|penalty|штраф|айыппұл)/.test(s) &&
      !/(?:пропорционально|pro-?rated|proportional|не\s+обязан|не\s+выплачива|не\s+взыскива|штраф\s+не\s+(?:взимается|применяется)|міндетті\s+емес|өтелмейді|салынбайды|төленбейді|өндірілмейді|талап\s+етілмейді|not\s+(?:required|obliged|obligated)\s+to\s+pay|\bno\s+(?:penalty|fine)\b|\bwaived\b)/.test(s),
  },
  {
    id: 'non_compete',
    test: (s) =>
      hasBroadNonCompete(s) ||
      /(?:после\s+(?:увольнения|расторжения|окончания)|жұмыстан\s+шыққаннан\s+кейін|шарт\s+аяқталғаннан\s+кейін|after\s+(?:leaving|termination|employment\s+ends))/.test(s) &&
      /(?:не\s+вправе\s+(?:работать|трудоустраиваться)|запрещается\s+работать|не\s+может\s+работать|жұмыс\s+істеуге\s+(?:құқығы\s+жоқ|тыйым)|жұмыс\s+істемеуге|may\s+not\s+work|shall\s+not\s+(?:work|compete)|prohibited\s+from\s+working|not\s+compete)/.test(s),
  },
  {
    id: 'no_fault_liability',
    test: (s) =>
      /(?:независимо\s+от\s+вины|вне\s+зависимости\s+от\s+вины|без\s+учета\s+вины|поровну\s+.{0,30}зарплат|кінәсіне\s+қарамастан|кінәсі\s+болмаса\s+да|себебіне\s+қарамастан\s+.{0,25}(?:төлейді|өтейді)|без\s+(?:доказательства|подтверждения|установления)\s+(?:его\s+|ее\s+)?вины|кінәсі\s+(?:дәлелденбесе|анықталмаса)|regardless\s+of\s+(?:\S+\s+)?fault|irrespective\s+of\s+(?:\S+\s+)?fault|without\s+(?:any\s+)?(?:proof|evidence|establishing|showing)\s+of\s+(?:the\s+)?(?:\S+\s+)?fault|without\s+fault)/.test(s) &&
      !/(?:только\s+(?:при|за)\s+.{0,20}вин|only\s+for\s+.{0,20}fault|тек\s+кінәсі)/.test(s),
  },
  {
    id: 'sole_home_collateral',
    test: (s) =>
      /(?:залог|кепіл|collateral|security|mortgage|pledg)/.test(s) &&
      /(?:единственн[а-я]*\s+(?:квартир|жиль|дом)|жалғыз\s+(?:пәтер|баспана|үй)|only\s+(?:home|apartment|residence)|sole\s+residence)/.test(s),
  },
  { id: 'out_of_court_seizure', test: hasOutOfCourtSeizure },
  { id: 'salary_assignment', test: hasSalaryAssignment },
  { id: 'debt_acceleration', test: hasDebtAcceleration },
  { id: 'unlimited_liability', test: hasUnlimitedLiability },
  { id: 'deemed_acceptance', test: hasDeemedAcceptance },
  { id: 'auto_renewal', test: hasAutoRenewal },
  { id: 'waiver_of_claims', test: hasWaiverOfClaims },
  {
    id: 'privacy_abuse',
    test: (s) =>
      hasDebtToolsAroundBorrower(s) ||
      /(?:сообщать\s+о\s+долге|передавать\s+сведения\s+о\s+долге|туыстарына|көршілеріне|продавать\s+.{0,30}(?:контакт|данн)|сатуға\s+құқылы|sell\s+.{0,30}(?:contact|personal\s+data|details)|disclose\s+.{0,25}debt\s+.{0,25}(?:relatives|employer|neighbours|neighbors))/.test(s) &&
      !/(?:не\s+передаются\s+третьим|не\s+продаются|үшінші\s+тұлғаларға\s+берілмейді|not\s+(?:passed|sold|disclosed)\s+to\s+third)/.test(s),
  },
  { id: 'unilateral_terms', test: hasUnilateralTerms },
  { id: 'unpaid_rejection', test: hasUnpaidRejectionOrWork },
  { id: 'unlimited_revisions', test: hasUnlimitedRevisions },
  {
    id: 'distant_court',
    test: (s) =>
      /(?:суд|арбитраж|сот|court|arbitration)/.test(s) &&
      /(?:сейшел|кипр|панам|кайман|делавэр|виргинск|seychelles|cyprus|panama|cayman|delaware|virgin\s+islands)/.test(s),
  },
  { id: 'withhold_documents', test: hasWithholdDocuments },
  { id: 'blanket_debit', test: hasBlanketDebit },
  { id: 'rights_before_payment', test: hasRightsBeforePayment },
  { id: 'warranty_lost', test: hasWarrantyLostOnDebt },
  { id: 'study_ban', test: hasStudyBan },
  { id: 'always_on_call', test: hasAlwaysOnCall },
  { id: 'lessons_lost', test: hasLessonsLostWhenIll },
];

// Scans contract text locally and returns exact-quote findings: [{ id, quote }].
// Caps at 3 distinct clauses per rule by default so Step 1 stays readable; callers
// such as version diff pass maxPerRule: Infinity to compare every match.
export function quickCheck(source, { maxPerRule = 3 } = {}) {
  if (typeof source !== 'string' || source.trim().length < MIN_CLAUSE_CHARS) return [];
  const clauses = splitClauses(source);
  const findings = [];
  const counts = new Map();
  const seenPerRule = new Map();

  for (const { quote, norm } of clauses) {
    for (const rule of RULES) {
      const used = counts.get(rule.id) ?? 0;
      if (used >= maxPerRule) continue;
      if (rule.test(norm)) {
        let seenQuotes = seenPerRule.get(rule.id);
        if (!seenQuotes) {
          seenQuotes = new Set();
          seenPerRule.set(rule.id, seenQuotes);
        }
        if (Number.isFinite(maxPerRule) && seenQuotes.has(norm)) continue;
        seenQuotes.add(norm);
        counts.set(rule.id, used + 1);
        findings.push({ id: rule.id, quote });
      }
    }
  }
  return findings;
}

export const QUICK_RULE_IDS = RULES.map((rule) => rule.id);
