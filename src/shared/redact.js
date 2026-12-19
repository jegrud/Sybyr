// Hides personal data in the browser before a contract is encrypted and sent.
// Each value becomes a placeholder such as [ИИН_1]. The list of real values
// never leaves the browser, which puts them back into the finished answer.
//
// This is pattern matching, not a guarantee. Names are found by a patronymic,
// by initials, by a list of common first names next to a word shaped like a
// surname, and by their place in the contract ("в лице", "деп аталатын",
// before "ИИН"). A rare name with none of these is missed. The page must show
// the result and let the customer add words of their own (`extraTerms`).
// test/redaction-quality.test.js measures how much is found.

const START = '(?<![\\p{L}\\d])';
const END = '(?![\\p{L}\\d])';
const NAME = '\\p{Lu}\\p{L}+(?:-\\p{Lu}\\p{L}+)?';
// Both cases of every letter, so a name in capitals is matched as well.
const anyCase = (text) =>
  [...text].map((c) => (c.toLowerCase() === c.toUpperCase() ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`)).join('');
const PATRONYMIC =
  `\\p{Lu}\\p{L}*(?:${anyCase('вич')}(?:${['а', 'у', 'ем', 'е'].map(anyCase).join('|')})?|` +
  `(?:${anyCase('вн')}|${anyCase('ичн')})(?:${['а', 'ы', 'е', 'у', 'ой'].map(anyCase).join('|')})|` +
  `(?:${['ұлы', 'улы', 'қызы', 'кызы'].map(anyCase).join('|')})\\p{L}{0,5})`;
const STREET_WORD = '(?:[\\p{Lu}\\d][\\p{L}\\d\\/-]*|батыра?|би|хана?|ана)';

// Common Kazakh and Russian first names, in the nominative.
const FIRST_NAMES = new Set(
  `асқар аскар ержан нұрлан нурлан серік серик бауыржан талғат талгат дәулет даулет марат ерлан арман алмас
  болат бақыт бахыт ғалымжан галымжан нұрсұлтан нурсултан ерболат ермек жандос айдос әлібек алибек азамат асхат
  бекзат дархан дәурен даурен ерғали ергали ербол жанболат қайрат кайрат мұрат мурат нұржан нуржан олжас руслан
  рустам самат санжар тимур ұлан улан шыңғыс чингиз әділ адиль ақжол акжол абылай айбек айбол әлішер алишер
  бағдат багдат берік берик даниял еркін еркин қанат канат мағжан магжан мейрам нұрбол нурбол рахат ринат сайран
  темірлан темирлан ілияс ильяс ислам әсет асет ерасыл мирас арсен алихан әмір амир ерік ерик жасұлан жасулан
  мақсат максат нұрым нурым ерназар бекжан ғани гани жақсылық жаксылык
  әсем асем гүлмира гульмира динара айгерім айгерим айжан гүлнар гульнар гүлнәр әйгүл айгүл айгуль жанар жансая
  камила мадина мәдина меруерт назерке аружан ақбота акбота балжан гаухар гауһар жұлдыз жулдыз зарина индира
  қарлығаш карлыгаш ләззат ляззат мөлдір молдир перизат сабина салтанат сәуле сауле томирис үміт умит шолпан
  шырын әлия алия анар асель әсел айнұр айнур бибігүл бибигуль гүлжан гульжан дильназ жаннат жібек жибек камшат
  майра нұргүл нургуль райхан сандуғаш сандугаш тоғжан тогжан ұлжан улжан фариза аида айым ақмарал акмарал
  александр алексей андрей антон артём артем борис вадим валерий василий виктор виталий владимир владислав
  вячеслав геннадий георгий глеб григорий даниил денис дмитрий евгений егор иван игорь илья кирилл константин
  леонид максим михаил никита николай олег павел пётр петр роман семён семен сергей станислав степан тимофей
  фёдор федор юрий ярослав анатолий аркадий эдуард
  александра алина алла анастасия анна валентина валерия виктория галина дарья диана евгения екатерина елена
  елизавета жанна зоя инна ирина карина кристина ксения лариса людмила маргарита марина мария наталья нина оксана
  ольга полина светлана софья софия тамара татьяна ульяна юлия яна лидия алёна алена вероника эльвира регина`.split(/\s+/),
);
// Russian and Kazakh case endings a first name or surname may carry.
const ENDINGS = `ның нің дың дің тың тің ға ге қа ке ны ні ды ді ты ті мен бен пен да де та те дан ден тан тен
  нан нен ым ім ом ем ой ей а я у ю ы и е`.split(/\s+/);
const SURNAME =
  /^\p{L}{2,}(?:ов|ев|ёв|ин|ын|ский|цкий|ская|цкая|енко|ук|юк|ян|ұлы|улы|қызы|кызы)(?:а|у|ым|ой|ом|е|ых|ы|ого|ому|ую)?(?:ның|нің|дың|дің|тың|тің|ға|ге|қа|ке|ны|ні|ды|ді|ты|ті|мен|бен|пен|да|де|та|те|дан|ден|тан|тен|нан|нен)?$/u;
const SHORT_SURNAMES = new Set(['ким', 'пак', 'цой', 'тен', 'тян', 'шин', 'югай', 'хегай', 'ли']);

const isCapital = (word) => /^\p{Lu}/u.test(word);

function isFirstName(word) {
  if (!isCapital(word)) return false;
  const lower = word.toLowerCase();
  if (FIRST_NAMES.has(lower)) return true;
  return ENDINGS.some((ending) => {
    if (!lower.endsWith(ending) || lower.length - ending.length < 3) return false;
    const stem = lower.slice(0, -ending.length);
    return [stem, `${stem}а`, `${stem}я`, `${stem}й`, `${stem}ь`].some((form) => FIRST_NAMES.has(form));
  });
}

function isSurname(word) {
  if (!isCapital(word)) return false;
  const lower = word.toLowerCase();
  return SURNAME.test(lower) || SHORT_SURNAMES.has(lower.replace(/(?:а|у|ом|е|ға|ке|тің|нің)$/u, '')) || SHORT_SURNAMES.has(lower);
}

// Names without a patronymic: "Сериков Алмас", "ИВАНОВ СЕРГЕЙ", "Алмасқа
// Серикову", and a surname with one initial: "Сериков А.".
function findNamePairs(text) {
  const found = [];
  const words = [...text.matchAll(/\p{L}+(?:-\p{L}+)?/gu)];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const next = words[i + 1];
    const end = word.index + word[0].length;
    const together = next && /^ {1,2}$/.test(text.slice(end, next.index));
    if (together && ((isSurname(word[0]) && isFirstName(next[0])) || (isFirstName(word[0]) && isSurname(next[0])))) {
      const value = text.slice(word.index, next.index + next[0].length);
      found.push({ index: word.index, 0: value });
      i += 1;
      continue;
    }
    const initial = /^ ?\p{Lu}\.(?! ?\p{Lu}\.)/u.exec(text.slice(end, end + 4));
    if (initial && isSurname(word[0]) && word[0].length > 2) {
      found.push({ index: word.index, 0: text.slice(word.index, end + initial[0].length) });
    }
  }
  return found;
}

// Two or three capitalised words in the place where a contract names a party.
const PERSON = `${NAME}(?: +${NAME}){1,2}`;
const BEFORE_NAME =
  '(?:[Вв] лице(?: \\p{Ll}+){0,2}|[Гг]ражданин(?:ка)?|[Ии]ндивидуальный предприниматель|ИП|' +
  '[Жж]еке кәсіпкер|ЖК|деп аталатын|атынан(?: \\p{Ll}+){0,4}) +';
const AFTER_NAME = '(?=,? *(?:ИИН|ЖСН|именуем|бұдан әрі|далее))';

// Contracts also write roles and titles with capitals in the same places:
// "Договор Займа, далее Договор", "Жалға Беруші, бұдан әрі". Taken for a name,
// such a word would be hidden in the whole text.
const CONTRACT_WORD = new RegExp(
  `^(?:${`договор контракт соглашени акт приложени услуг работ аренд наймодател нанимател наём найм займ заём
  заем кредит ссуд подряд поставк покупател продавец продавц продаж купл заказчик исполнител страх агент клиент
  сторон общество обществ товариществ компани предприяти организаци учреждени банк филиал фонд тоо ао ип чп
  республик казахстан закон кодекс устав директор шарт келісім қосымша қызмет жұмыс жалға жалда беруші алушы
  тапсырыс орындаушы қарыз несие сатушы сатып тарап қоғам серіктестік мекеме ұйым жшс ақ жк қазақстан заң жарғы
  залогодат залогодерж лизингодат лизингополуч грузоотправ грузополуч перевозчик экспедитор хранител поклажедат поручител гарант
  принципал доверител поверенн комиссионер комитент цедент цессионари кредитор должник дарител одаряем участник
  учредител акционер партнёр партнер предпринимател председател правлени руководител нотариус нотариальн центр
  учебн медицинск клиник университет колледж институт департамент министерств акимат
  кепілгер кепіл мердігер жеткізуші тасымалдаушы сақтаушы басқарма төраға орталы мектеп медицина клиника бөлім
  министрлік әкімдік құрылтайшы қатысушы серіктес`
    .split(/\s+/)
    .join('|')})\\p{L}{0,6}$`,
  'u',
);

function findPersons(pattern) {
  return (text) =>
    [...text.matchAll(pattern)].filter(
      ([person]) => !person.split(/ +/).some((word) => CONTRACT_WORD.test(word.toLowerCase())),
    );
}

// Order is priority: where two matches overlap, the earlier rule wins.
const RULES = [
  ['EMAIL', /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu],
  ['СЧЁТ', /(?<![\p{L}\d])KZ ?\d{2}(?: ?[A-Z\d]){16}(?![\p{L}\d])/gu],
  ['КАРТА', /(?<!\d)(?:\d{4}[ -]?){3}\d{4}(?!\d)/gu],
  ['ИИН', /(?<!\d)\d{6} ?\d{6}(?!\d)/gu],
  // +7 or 8 and ten digits, with a city code of three, four or five digits.
  ['ТЕЛЕФОН', /(?<![\d+])(?:\+7|8)(?:[ ()-]{0,2}\d){10}(?!\d)/gu],
  ['ДОКУМЕНТ', /(?<=(?:№|[Уу]достоверени\p{L}*(?: личности)?|[Кк]уәлі\p{L}*|[Пп]аспорт\p{L}*) ?(?:№ ?)?)\d{9}(?!\d)/gu],
  ['ДОКУМЕНТ', /(?<![\p{L}\d])N\d{8}(?!\d)/gu],
  [
    'АДРЕС',
    new RegExp(
      `${START}(?:[Уу]л\\.|[Уу]лиц[аеы]|[Пп]р(?:осп)?\\.|[Пп]роспекте?|[Мм]кр\\.?|[Мм]икрорайоне?) *` +
        `(?:\\p{Lu}\\. ?)?[«"]?[\\p{Lu}\\d][\\p{L}\\d\\/-]*[»"]?(?: ${STREET_WORD})*` +
        `(?:,? *(?:д\\.|дом) *\\d[\\p{L}\\d\\/-]*|, *\\d[\\p{L}\\d\\/-]*)?` +
        `(?:,? *(?:кв\\.|квартира) *\\d+)?${END}`,
      'gu',
    ),
  ],
  [
    'АДРЕС',
    new RegExp(
      `${START}${NAME}(?: \\p{L}+)? (?:көшесі|даңғылы)(?:,? *\\d+[\\p{L}\\/]*(?: ?-? ?үй)?)?` +
        `(?:,? *\\d+ ?-? ?пәтер)?${END}`,
      'gu',
    ),
  ],
  ['ИМЯ', new RegExp(`${START}${NAME} +${NAME} +${PATRONYMIC}${END}`, 'gu')],
  ['ИМЯ', new RegExp(`${START}${NAME} +${PATRONYMIC}(?: +${NAME})?${END}`, 'gu')],
  ['ИМЯ', new RegExp(`${START}${NAME} +\\p{Lu}\\. ?\\p{Lu}\\.`, 'gu')],
  ['ИМЯ', new RegExp(`${START}\\p{Lu}\\. ?\\p{Lu}\\. ?${NAME}${END}`, 'gu')],
  ['ИМЯ', findNamePairs],
  ['ИМЯ', findPersons(new RegExp(`(?<=${BEFORE_NAME})${PERSON}${END}`, 'gu'))],
  ['ИМЯ', findPersons(new RegExp(`${START}${PERSON}${AFTER_NAME}`, 'gu'))],
];

// ---- contracts in English ----
// Names are transliterated in many ways (Sergey, Sergei, Serikbayev, Serikbaev),
// so they are found by their place, by common endings of surnames, and by title.
const LATIN_NAME = "[A-Z][A-Za-z'’-]+";
const LATIN_SURNAME =
  "[A-Z][A-Za-z'’-]*(?:ov|ev|yev|ova|eva|yeva|in|ina|yn|yna|sky|skiy|skaya|enko|chuk|uly|kyzy|OV|EV|OVA|EVA|IN|INA|SKY|SKAYA|ENKO|ULY|KYZY)";
const LATIN_PERSON = `${LATIN_NAME}(?: ${LATIN_NAME}){1,2}`;
const STREET = '(?:Street|St\\.?|Avenue|Ave\\.?|Road|Rd\\.?|Lane|Boulevard|Blvd\\.?)';
const FLAT = '(?:,? *(?:apt\\.?|apartment|flat|room|No\\.?) *\\d+[A-Za-z]?)?';
const ENGLISH_CONTRACT_WORD =
  /^(?:agreement|contract|annex|appendix|schedule|landlord|tenant|lessor|lessee|employer|employee|lender|borrower|seller|buyer|purchaser|customer|client|contractor|provider|supplier|agent|party|parties|company|limited|liability|llp|llc|ltd|inc|jsc|bank|republic|kazakhstan|civil|labou?r|code|law|court|service|services|rental|lease|loan|sale|work|the|this|and|of|in|general|director|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|iin|bin|iban|apartment|street|section|article|clause)$/i;

function findEnglishPersons(source) {
  const pattern = new RegExp(source, 'gu');
  return (text) =>
    [...text.matchAll(pattern)].filter(
      ([person]) => !person.split(' ').some((word) => ENGLISH_CONTRACT_WORD.test(word)),
    );
}

const ENGLISH_RULES = [
  ['АДРЕС', new RegExp(`${START}\\d+[A-Za-z]?,? (?:[A-Z][A-Za-z'’-]+ ){1,3}${STREET}${FLAT}`, 'gu')],
  ['АДРЕС', new RegExp(`${START}(?:[A-Z][A-Za-z'’-]+ ){1,3}${STREET},? *\\d+[A-Za-z]?${FLAT}`, 'gu')],
  ['ДОКУМЕНТ', /(?<=(?:passport|identity card|ID card|ID)(?: number)?:? ?(?:No\.? ?)?)[A-Z]?\d{8,9}(?!\d)/giu],
  ['ИМЯ', findEnglishPersons(`(?<=\\b(?:Mr|Mrs|Ms|Miss|Dr)\\.? )${LATIN_NAME}(?: ${LATIN_NAME}){0,2}`)],
  ['ИМЯ', findEnglishPersons(`(?<=(?:represented by|on behalf of|between|I,) )${LATIN_PERSON}${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_PERSON}(?=,? *\\(?(?:IIN|ID\\b|born|passport|hereinafter|the [“"]|[“"]))`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_NAME} ${LATIN_SURNAME}(?: ${LATIN_SURNAME})?${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_SURNAME} ${LATIN_NAME}${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}(?:[A-Z]\\. ?){1,2}[A-Z][a-z'’-]{2,}${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_SURNAME} (?:[A-Z]\\. ?){1,2}(?![a-z])`)],
];

// Latin words also occur in Russian and Kazakh contracts, mostly in names of
// companies and products, so these rules run only on mostly Latin text.
function isEnglish(text) {
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  return latin > cyrillic;
}

function escapeRegExp(text) {
  return text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
}

function rulesWith(text, extraTerms) {
  const rules = isEnglish(text) ? [...RULES, ...ENGLISH_RULES] : RULES;
  const terms = extraTerms.map((term) => term.trim()).filter((term) => term.length > 1);
  terms.sort((a, b) => b.length - a.length);
  if (terms.length === 0) return rules;
  const pattern = new RegExp(`${START}(?:${terms.map(escapeRegExp).join('|')})${END}`, 'giu');
  return [['СКРЫТО', pattern], ...rules];
}

// A surname or first name found once is hidden wherever else it appears, also
// alone and in another case: "Ахметова" makes "Ахметоваға" and "Ахметовой".
function sameNames(spans) {
  const stems = new Set();
  for (const span of spans) {
    if (span.kind !== 'ИМЯ') continue;
    for (const [word] of span.value.matchAll(/\p{L}{3,}/gu)) {
      if (!isCapital(word)) continue;
      const lower = word.toLowerCase();
      const ending = ENDINGS.find((end) => lower.endsWith(end) && lower.length - end.length >= 3) ?? '';
      const stem = word.slice(0, word.length - ending.length);
      stems.add(stem[0] + anyCase(stem.slice(1)));
    }
  }
  if (stems.size === 0) return null;
  return new RegExp(`${START}(?:${[...stems].join('|')})\\p{L}{0,4}${END}`, 'gu');
}

// The pieces of [start, end) that lie outside every shown range.
function visibleParts(start, end, shown) {
  let parts = [[start, end]];
  for (const [from, to] of shown) {
    parts = parts.flatMap(([a, b]) =>
      to <= a || from >= b ? [[a, b]] : [[a, from], [to, b]].filter(([x, y]) => y > x),
    );
  }
  return parts;
}

function findSpans(text, rules, keep) {
  // A value the customer chose to show stays visible, also inside a longer match.
  const shown = [];
  for (const value of keep) {
    for (let at = text.indexOf(value); value && at !== -1; at = text.indexOf(value, at + 1)) {
      shown.push([at, at + value.length]);
    }
  }
  const taken = new Uint8Array(text.length);
  const spans = [];
  for (const [kind, pattern] of rules) {
    const matches = typeof pattern === 'function' ? pattern(text) : text.matchAll(pattern);
    for (const match of matches) {
      const start = match.index;
      const end = start + match[0].length;
      if (keep.has(match[0])) continue;
      for (const [from, to] of visibleParts(start, end, shown)) {
        // Only the shown words become visible: "Сериков" shown leaves "Алмас"
        // hidden. A piece left over is trimmed to its letters and digits.
        const whole = from === start && to === end;
        const part = whole ? { index: 0, 0: match[0] } : /[\p{L}\d](?:.*[\p{L}\d])?/su.exec(text.slice(from, to));
        if (!part) continue;
        const partStart = from + part.index;
        const partEnd = partStart + part[0].length;
        if (taken.subarray(partStart, partEnd).some(Boolean) || keep.has(part[0])) continue;
        taken.fill(1, partStart, partEnd);
        spans.push({ kind, start: partStart, end: partEnd, value: part[0] });
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

function findAllSpans(text, rules, keep) {
  const spans = findSpans(text, rules, keep);
  const names = sameNames(spans);
  return names ? findSpans(text, [...rules, ['ИМЯ', names]], keep) : spans;
}

// Returns { text, entries }, where entries is [{ token, kind, value }].
// `extraTerms` are words to hide as well, `keep` are found values to leave.
export function redact(text, { extraTerms = [], keep = [] } = {}) {
  const tokens = new Map();
  const counters = new Map();

  const tokenFor = ({ kind, value }) => {
    const id = `${kind}:${value}`;
    if (!tokens.has(id)) {
      let number = counters.get(kind) ?? 0;
      let token;
      // Skip a placeholder the document already contains word for word.
      do token = `[${kind}_${++number}]`;
      while (text.includes(token));
      counters.set(kind, number);
      tokens.set(id, { token, kind, value });
    }
    return tokens.get(id).token;
  };

  let output = '';
  let position = 0;
  for (const span of findAllSpans(text, rulesWith(text, extraTerms), new Set(keep))) {
    output += text.slice(position, span.start) + tokenFor(span);
    position = span.end;
  }
  return { text: output + text.slice(position), entries: [...tokens.values()] };
}

export function restore(text, entries) {
  const values = new Map(entries.map(({ token, value }) => [token, value]));
  return text.replace(/\[[\p{L}]+_\d+\]/gu, (token) => values.get(token) ?? token);
}
