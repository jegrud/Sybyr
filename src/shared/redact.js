// Hides personal data in the browser before a contract is encrypted and sent.
// Each value becomes a placeholder such as [ИИН_1]. The list of real values
// never leaves the browser, which puts them back into the finished answer.
//
// This is pattern matching, not a guarantee. Names are found by a patronymic,
// by initials, by a list of common first names next to a word shaped like a
// surname, and by their place in the contract ("Арендатор:", "в лице", "деп
// аталатын", before "ИИН"). A rare name with none of these is missed. The page must show
// the result and let the customer add words of their own (`extraTerms`).
// test/redaction-quality.test.js measures how much is found.

const START = '(?<![\\p{L}\\d])';
const END = '(?![\\p{L}\\d])';
const NAME = "\\p{Lu}\\p{L}+(?:(?:-|['’])\\p{Lu}\\p{L}+)?";
// Both cases of every letter, so a name in capitals is matched as well.
const anyCase = (text) =>
  [...text].map((c) => (c.toLowerCase() === c.toUpperCase() ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`)).join('');
const PATRONYMIC =
  `\\p{Lu}\\p{L}*(?:${anyCase('вич')}(?:${['а', 'у', 'ем', 'е'].map(anyCase).join('|')})?|` +
  `(?:${anyCase('вн')}|${anyCase('ичн')})(?:${['а', 'ы', 'е', 'у', 'ой'].map(anyCase).join('|')})|` +
  `(?<=\\p{L}{3})(?:${['ұлы', 'улы', 'қызы', 'кызы'].map(anyCase).join('|')})\\p{L}{0,5})`;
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
  ольга полина светлана софья софия тамара татьяна ульяна юлия яна лидия алёна алена вероника эльвира регина
  ақтоты актоты алуа арайлым әйгерім баян бақытгүл бахытгуль венера гүлсім гульсим гүлшат гульшат дана дария
  ділназ еңлік енлик жазира зарема зере зухра кәмшат күләш куляш лаура ләйла лейла мәншүк маншук мейірім нұрсәуле
  нурсауле нұрай нурай рабиға рабига раушан роза сара сәния сания толқын толкын фатима хадиша шұғыла шугыла эльмира
  абдолла абдулла ақан аман амангелді амангельды асылбек байтас бауыр бейбіт бейбит бержан дидар досжан дулат еділ
  едиль елдос еркебұлан еркебулан жақсыбек жанат жомарт заманбек исатай қабдолла қасым касым құаныш куаныш марлен
  меирбек мәди мади нариман нұрлыбек нурлыбек оразбек орынбек рамазан рүстем саят серікбай серикбай сұлтан султан
  талап темірхан темирхан төлеген толеген ғабит габит халел шалқар шалкар эльдар ярослава любовь надежда вера раиса
  таисия богдан валентин виталина герман захар игнат лев марк матвей мирон назар платон родион тарас эмиль`.split(/\s+/),
);
// Russian and Kazakh case endings a first name or surname may carry.
const ENDINGS = `ның нің дың дің тың тің ға ге қа ке ны ні ды ді ты ті мен бен пен да де та те дан ден тан тен
  нан нен ым ім ом ем ой ей а я у ю ы и е`.split(/\s+/);
const SURNAME =
  /^\p{L}{2,}(?:ов|ев|ёв|ин|ын|ский|цкий|ская|цкая|енко|ук|юк|ян|ұлы|улы|қызы|кызы)(?:а|у|ым|ой|ом|е|ых|ы|ого|ому|ую)?(?:ның|нің|дың|дің|тың|тің|ға|ге|қа|ке|ны|ні|ды|ді|ты|ті|мен|бен|пен|да|де|та|те|дан|ден|тан|тен|нан|нен)?$/u;
// Endings that only surnames have. Words in -ов and -ев alone prove nothing:
// "РАСЧЁТОВ" and "случаев" end like that too.
const SURNAME_ONLY =
  /^\p{L}{2,}(?:баев|беков|бетов|галиев|ғалиев|диев|жанов|ханов|муратов|мұратов|гельдин|гелдин|кулов|құлов)(?:а|у|ым|ой|ом|е|ы)?(?:ның|нің|дың|дің|тың|тің|ға|ге|қа|ке|ны|ні|ды|ді|ты|ті|мен|бен|пен)?$/u;
const SHORT_SURNAMES = new Set(['ким', 'пак', 'цой', 'тен', 'тян', 'шин', 'югай', 'хегай', 'ли']);

// Names that lose a vowel in other cases: Павел, but Павлу.
const SHORT_STEMS = new Set(['павл', 'льв', 'петр']);

// First names that are also ordinary words or parts of company names: "Шарттың
// Мақсаты", "БЦ «Султан Плаза»". Next to them a surname has to be certain.
const WORD_NAMES = new Set(
  `мақсат максат азамат бақыт бахыт рахат арман әділ адиль берік берик болат еркін еркин ерік ерик қайрат кайрат
  мұрат мурат серік серик бейбіт бейбит бауыр дархан дидар толқын толкын гаухар гауһар жұлдыз жулдыз меруерт перизат
  салтанат сәуле сауле үміт умит шолпан жақсылық жаксылык жомарт талап аман мәди мади саят ислам султан сұлтан дана
  дария роза вера надежда любовь лев марк роман баян жазира назар қанат канат нұр сара зара мирас`.split(/\s+/),
);
// Russian names that mean nothing else, so they count even when they stand alone.
const LONE_NAMES = new Set(
  `александр алексей андрей антон артём артем борис вадим валерий василий виктор виталий владимир владислав вячеслав
  геннадий георгий григорий даниил денис дмитрий евгений егор иван игорь илья кирилл константин леонид максим михаил
  никита николай олег павел пётр петр сергей станислав степан тимофей фёдор федор юрий анатолий александра алина
  анастасия анна валентина валерия виктория галина диана евгения екатерина елена елизавета ирина карина кристина
  ксения лариса людмила маргарита марина мария наталья нина оксана ольга полина светлана софья татьяна ульяна юлия`
    .split(/\s+/),
);

const isCapital = (word) => /^\p{Lu}/u.test(word);

// Double names, "Анна-Мария Иванова-Петрова": every part has to fit.
const everyPart = (word, test) => word.split('-').every(test);

// The first name of `names` this word is a form of, or null.
function firstNameIn(word, names = FIRST_NAMES) {
  if (!isCapital(word)) return null;
  const lower = word.toLowerCase();
  if (names.has(lower)) return lower;
  for (const ending of ENDINGS) {
    if (!lower.endsWith(ending) || lower.length - ending.length < 3) continue;
    const stem = lower.slice(0, -ending.length);
    if (SHORT_STEMS.has(stem)) return stem;
    const found = [stem, `${stem}а`, `${stem}я`, `${stem}й`, `${stem}ь`].find((form) => names.has(form));
    if (found) return found;
  }
  return null;
}

function isFirstName(word) {
  return word.includes('-') ? everyPart(word, isFirstName) : firstNameIn(word) !== null;
}

function isSurname(word) {
  if (word.includes('-')) return everyPart(word, isSurname);
  if (!isCapital(word)) return false;
  const lower = word.toLowerCase();
  return SURNAME.test(lower) || SHORT_SURNAMES.has(lower.replace(/(?:а|у|ом|е|ға|ке|тің|нің)$/u, '')) || SHORT_SURNAMES.has(lower);
}

// A capitalised word that is neither a part of the contract nor the usual start
// of a sentence.
function isNameWord(word) {
  const lower = word.toLowerCase();
  const verb = /(?:ть|ться|ся)$/.test(lower); // "Оплатить Петру"
  return isCapital(word) && word.length > 2 && !verb && !CONTRACT_WORD.test(lower) && !SENTENCE_START.has(lower);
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
    const pair = together ? [word[0], next[0]] : [];
    // A first name and a surname, in two words. "Алины" looks like both by itself, so its
    // neighbour has to look like a name too, or "Депозит Алины" would lose the deposit.
    const [a, b] = pair;
    const certain =
      together &&
      ((isFirstName(a) && isSurname(b)) ||
        (isSurname(a) && isFirstName(b)) ||
        (pair.some((part) => isFirstName(part) && isSurname(part)) && pair.every((part) => isNameWord(part) || isFirstName(part))));
    // Many Kazakh surnames have no ending of their own: "Нұрлан Қасым". Then the
    // first name must be no ordinary word and stand in its basic form, or
    // "Депозит Павлу" would take the deposit out of the contract. Names of
    // buildings and companies stand in quotation marks.
    const plain = pair.some((part) => FIRST_NAMES.has(part.toLowerCase()) && !WORD_NAMES.has(part.toLowerCase()));
    const quoted = /[«"“]$/.test(text.slice(0, word.index).slice(-1));
    if (certain || (plain && !quoted && pair.every((part) => isNameWord(part) || isFirstName(part)))) {
      const value = text.slice(word.index, next.index + next[0].length);
      found.push({ index: word.index, 0: value });
      i += 1;
      continue;
    }
    // A first name alone, in the middle of a sentence.
    const inside = /[\p{Ll},:] {1,2}$/u.test(text.slice(Math.max(0, word.index - 4), word.index));
    if (inside && firstNameIn(word[0], LONE_NAMES)) {
      found.push({ index: word.index, 0: word[0] });
      continue;
    }
    const initial = /^ ?\p{Lu}\.(?! ?\p{Lu}\.)/u.exec(text.slice(end, end + 4));
    if (initial && isSurname(word[0]) && word[0].length > 2) {
      found.push({ index: word.index, 0: text.slice(word.index, end + initial[0].length) });
      continue;
    }
    if (isCapital(word[0]) && SURNAME_ONLY.test(word[0].toLowerCase())) {
      // Its neighbour is the first name, if it looks like one.
      const name = [words[i - 1], next].find(
        (other) =>
          other &&
          isNameWord(other[0]) &&
          /^ {1,2}$/.test(text.slice(...(other.index < word.index ? [other.index + other[0].length, word.index] : [end, other.index]))),
      );
      const from = Math.min(word.index, name?.index ?? word.index);
      found.push({ index: from, 0: text.slice(from, Math.max(end, name ? name.index + name[0].length : end)) });
    }
  }
  return found;
}

const SENTENCE_START = new Set(
  `при если когда также однако для после перед между или так как этот эта все стороны господин госпожа гражданин
  гражданка гр егер бұл осы және мырза ханым азамат азаматша`.split(/\s+/),
);

// Values that are found by the words before them: `lead` matches in any case,
// `value` is tried right where the lead ends.
function after(lead, value, accept = (found) => found) {
  const before = new RegExp(lead, 'giu');
  const here = new RegExp(value, 'uy');
  return (text) => {
    const found = [];
    for (const match of text.matchAll(before)) {
      here.lastIndex = match.index + match[0].length;
      const hit = here.exec(text);
      const accepted = hit && accept(hit[0]);
      if (accepted) found.push({ index: hit.index, 0: accepted });
    }
    return found;
  };
}

// Two or three capitalised words in the place where a contract names a party.
const PERSON = `${NAME}(?: {1,2}${NAME}){1,2}`;
const BEFORE_NAME =
  `${START}(?:[Вв] лице(?: \\p{Ll}+){0,2}|[Гг]раждан(?:ина?|ину|ином|ка|ки|ке|кой|ку)|[Ии]ндивидуальный предприниматель|ИП|` +
  '[Жж]еке кәсіпкер|ЖК|деп аталатын|атынан(?: \\p{Ll}+){0,4}) {1,3}';
const AFTER_NAME = '(?=,? {0,2}\\(?(?:ИИН|ЖСН|именуем|бұдан әрі|далее))';

// Contracts also write roles and titles with capitals in the same places:
// "Договор Займа, далее Договор", "Жалға Беруші, бұдан әрі". Taken for a name,
// such a word would be hidden in the whole text.
const CONTRACT_WORD = new RegExp(
  `^(?:${`арендодател работодател займодател заимодател ссудодател договор контракт соглашени акт приложени услуг работ аренд наймодател нанимател наём найм займ заём
  заем кредит ссуд подряд поставк покупател продавец продавц продаж купл заказчик исполнител страх агент клиент
  сторон общество обществ товариществ компани предприяти организаци учреждени банк филиал фонд тоо ао ип чп
  республик казахстан закон кодекс устав директор шарт келісім қосымша қызмет жұмыс жалға жалда беруші алушы
  тапсырыс орындаушы қарыз несие сатушы сатып тарап қоғам серіктестік мекеме ұйым жшс ақ жк қазақстан заң жарғы
  залогодат залогодерж лизингодат лизингополуч грузоотправ грузополуч перевозчик экспедитор хранител поклажедат поручител гарант
  принципал доверител поверенн комиссионер комитент цедент цессионари кредитор должник дарител одаряем участник
  учредител акционер партнёр партнер предпринимател председател правлени руководител нотариус нотариальн центр
  обяз вправ имеет имеют долж принима переда оплачива внест вносит уплачива гарантиру подтвержда несёт несет міндет құқыл
  депозит штраф оплат выплат аванс залог неустойк задолженност сумм срок стоимост налог зарплат оклад преми отпуск
  пеня пени плата платы плате плату платеж платёж цена цены объект предмет права обязанност ответственност порядок
  айыппұл төлем сома мерзім баға жалақы мақсат ереже міндеттеме нысан тәртіп жауапкершілік құқық депозит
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

// "Работник Петров Сергеевич": the role in front is a word of the contract and stays,
// or it would be hidden everywhere else in the text too.
function withoutLeadingRole(pattern) {
  return (text) =>
    [...text.matchAll(pattern)].map((match) => {
      const first = match[0].split(/ +/)[0];
      if (!CONTRACT_WORD.test(first.toLowerCase())) return match;
      const rest = match[0].slice(first.length).replace(/^ +/, '');
      return { index: match.index + match[0].length - rest.length, 0: rest };
    });
}

// Forward scan instead of variable-length lookbehind so thousands of spaces stay O(N).
const BEFORE_NAME_LEAD = new RegExp(BEFORE_NAME, 'gu');
const BEFORE_NAME_HERE = new RegExp(`${PERSON}${END}`, 'uy');
function findAfterBeforeName(text) {
  const found = [];
  for (const match of text.matchAll(BEFORE_NAME_LEAD)) {
    BEFORE_NAME_HERE.lastIndex = match.index + match[0].length;
    const hit = BEFORE_NAME_HERE.exec(text);
    if (hit && !hit[0].split(/ +/).some((word) => CONTRACT_WORD.test(word.toLowerCase()))) found.push(hit);
  }
  return found;
}

// "Арендатор: Зарема Тлеубердиева", "Жалға беруші Нұрсәуле Есімхан", "Signed:
// Peter Brown". The role says that a name follows, so the name may be a rare one.
const ROLE =
  '(?:аренд(?:атор|одател)|наймодател|нанимател|заказчик|исполнител|займодав|займодател|за[её]мщик|займщик|продав|' +
  'покупател|работник|работодател|кредитор|должник|поручител|подрядчик|залогодател|залогодержател|доверител|' +
  'страховател|клиент|консультант|собственник|представител|директор|подпись|ф\\.? ?и\\.? ?о|' +
  'жалға беруш|жалға алуш|жұмыскер|жұмыс беруш|қызметкер|қарыз беруш|қарыз алуш|сатуш|сатып алуш|тапсырыс беруш|' +
  'орындауш|мердігер|кепілгер|кепіл беруш|қолы|аты-жөн|' +
  'контактное лицо|получател|плательщик|созаёмщик|созаемщик|супруг|байланыс тұлға|төлем алуш|' +
  'tenant|landlord|lessor|lessee|(?:emergency )?contact(?: person)?|beneficiary|payee|borrower|lender|employer|employee|seller|buyer|customer|contractor|guarantor|' +
  'consultant|account holder|member|subscriber|representative|witness|sign(?:ed|ature)|(?:full )?name)\\p{L}{0,5}\\.?(?: by)?';
// A middle initial may have two letters in Latin script: "Tenant: Aigerim Zh. Sadykova".
const ROLE_NAME = `(?:${NAME}(?: +(?:\\p{Lu}\\p{Ll}?\\. ?)?${NAME}){0,2}|\\p{Lu}\\. ?(?:\\p{Lu}\\. ?)?${NAME})(?: ?\\p{Lu}\\.(?: ?\\p{Lu}\\.)?)?`;

// Words that make "<role>:" the label of something else: "Адрес Поручителя:", "Телефон Арендатора:".
const LABEL_OF_ROLE = '(?:адрес|телефон|тел|счёт|счет|реквизит|e-mail|почт|address|phone|account)\\p{L}{0,4}\\.?';

function lowerCaseName(candidate) {
  const words = candidate.split(' ');
  const first = words.findIndex((word) => FIRST_NAMES.has(word));
  return first !== -1 && words.some((word, i) => i !== first && SURNAME.test(word)) && candidate;
}

// Keeps the words before the first one that belongs to the contract itself.
// One word alone must look like a name.
function nameOnly(candidate) {
  const words = candidate.split(/ +/);
  const stop = words.findIndex((word) => CONTRACT_WORD.test(word.toLowerCase()) || ENGLISH_CONTRACT_WORD.test(word));
  const kept = stop === -1 ? words : words.slice(0, stop);
  if (kept.length === 0) return null;
  if (kept.length === 1 && !isSurname(kept[0]) && !isFirstName(kept[0])) return null;
  return stop === -1 ? candidate : candidate.slice(0, candidate.indexOf(kept.at(-1)) + kept.at(-1).length);
}

// An address after "адрес:" or "мекенжайы:" runs as long as its parts look like
// parts of an address. Parts at the end without a number or a word such as
// "город" are left alone, they may already be the next thing in the sentence.
const PLACE_WORD =
  '(?:г|гор|город|обл|область|с|село|пос|посёлок|аул|р-н|район|ул|улица|пр|просп|пр-т|пр-кт|проспект|мкр|мкрн|микрорайон|' +
  'пер|переулок|б-р|бульвар|шоссе|д|дом|корп|корпус|стр|кв|квартира|оф|офис|қ|қаласы|облысы|ауданы|шағын ауданы?|ш\\/а|ш\\.а\\.|' +
  'ауылы|көш|көшесі|даңғылы|үй|пәтер)';
const ADDRESS_PART = new RegExp(
  `^ ?(?!(?:ИИН|ЖСН|БИН|БСН|ИИК|IIN|BIN|[Тт]ел)(?!\\p{L}))(?:${PLACE_WORD}\\.? ?)?[«"]?[\\p{Lu}\\d][\\p{L}\\d/-]*[»"]?` +
    `(?: (?:[\\p{Lu}\\d][\\p{L}\\d/-]*|${PLACE_WORD}(?!\\p{L})\\.?|(?:батыра?|би|хана?|ана)(?!\\p{L})))*`,
  'u',
);
const PLACE_MARK = new RegExp(`\\d|(?<!\\p{L})${PLACE_WORD}(?!\\p{L})`, 'u');

function findAddresses(text) {
  const found = [];
  const leads = /(?<!\p{L})(?:адрес\p{L}{0,3}(?: \p{Ll}+){0,3}|мекенжай\p{L}{0,4}|прописан\p{L}{0,2}|проживающ\p{L}{0,3}|мест[оа] (?:жительства|проживания)|тұратын жері|тіркелген жері|address|residing at)(?: ?[:—–-])? ?(?:по адресу:? ?)?/giu;
  for (const lead of text.matchAll(leads)) {
    const start = lead.index + lead[0].length;
    let position = start;
    let end = start;
    for (;;) {
      const part = ADDRESS_PART.exec(text.slice(position, position + 120));
      if (!part) break;
      position += part[0].length;
      if (PLACE_MARK.test(part[0])) end = position;
      if (text[position] !== ',') break;
      position += 1;
    }
    // The name of a town alone tells little, and contracts are full of them.
    const value = text.slice(start, end);
    if (!/\d/.test(value)) continue;
    found.push({ index: start, 0: value });
    // If a street rule has taken the end already, the village is still there.
    for (const village of value.matchAll(/(?<!\p{L})(?:с|село|пос|посёлок|аул)\.? ?\p{Lu}[\p{L}-]+/gu)) {
      found.push({ index: start + village.index, 0: village[0] });
    }
  }
  return found;
}

// "Арендатор Зарема Тлеубердиева обязана". Without a colon the role must not be
// in capitals: "АРЕНДАТОР ОБЯЗУЕТСЯ" is a heading.
const roleThenName = after(`(?:${START}${ROLE},? |${START}(?:на имя|атына) )`, `(?:${NAME} +\\p{Lu}\\p{Ll}?\\. ?${NAME}|${PERSON})${END}`, nameOnly);
// "на имя Сауле М."
const inFavourOf = after(`${START}(?:на имя|атына|in the name of) `, `${NAME} \\p{Lu}\\.`, nameOnly);
function findAfterRole(text) {
  return [...roleThenName(text), ...inFavourOf(text)].filter(
    ({ 0: name }) => name.includes(' ') && name !== name.toUpperCase(),
  );
}

const MONTH = '\\p{Ll}{3,9}';
const DATE =
  `(?:\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}|\\d{4}-\\d{2}-\\d{2}|[«"]?\\d{1,2}[»"]? ${MONTH} \\d{4}|` +
  `\\d{4} ?(?:ж\\.|жыл\\p{L}*)? ?\\d{1,2} ${MONTH}|\\d{1,2}(?:st|nd|rd|th)?(?: of)? [A-Z][a-z]+,? \\d{4}|[A-Z][a-z]+ \\d{1,2}(?:st|nd|rd|th)?,? \\d{4})`;

// Order is priority: where two matches overlap, the earlier rule wins.
const RULES = [
  ['EMAIL', /(?<![\p{L}\d._%+-])[\p{L}\d._%+-]{1,64}@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu],
  ['СЧЁТ', /(?<![\p{L}\d])KZ[ -]?\d{2}(?:[ -]?[A-Z\d]){16}(?![\p{L}\d])/giu],
  // Other countries: two letters, then mostly digits in groups of four.
  ['СЧЁТ', /(?<![\p{L}\d])(?=(?:[ -]?[A-Z\d]){2}(?:[ -]?[A-Z]*[ -]?\d){10})[A-Z]{2}\d{2}(?:[ -]?[A-Z\d]{4}){2,7}(?:[ -]?[A-Z\d]{1,3})?(?![\p{L}\d])/gu],
  // A Russian account has 20 digits.
  ['СЧЁТ', /(?<!\d)(?:[1-9]\d{19}|(?:\d{4} ){4}\d{4}|\d{5} \d{3} \d \d{4} \d{7})(?!\d)/gu],
  ['ИИН', after('(?<![\\p{L}])(?:ИИН|ЖСН|БИН|БСН|IIN|BIN)(?![\\p{L}])[^\\d\\n]{0,25}(?:\\n[ \\t]*)?', '\\d(?:[ \\u00a0–—-]?\\d){11}(?!\\d)')],
  ['ИИН', after('(?<![\\p{L}])(?:SSN|social security(?:\\s+(?:number|no\\.?|#))?)(?![\\p{L}])[^\\d\\n]{0,15}', '\\d{3}[- ]\\d{2}[- ]\\d{4}(?!\\d)')],
  // Kazakhstan cadastral number uniquely identifies an apartment/plot and its owner via eGov.
  ['КАДАСТР', /(?<![\p{L}\d:])\d{2}:\d{3}:\d{3}:\d{3,4}(?::\d{1,4}(?:\/\d{1,3})?)?(?![\p{L}\d:])/gu],
  ['КАДАСТР', after('(?<![\\p{L}])(?:кадастр\\p{L}*(?:\\s+(?:номер\\p{L}*|нөмір\\p{L}*))?|кад\\.?\\s*№|cadastral(?:\\s+(?:number|no\\.?|id))?)[^\\d\\n]{0,40}(?:\\n[ \\t]*)?', '\\d{2}[:-]\\d{3}[:-]\\d{3}[:-]\\d{3,4}(?:[:-]\\d{1,4}(?:/\\d{1,3})?)?(?![\\p{L}\\d])')],
  ['КАРТА', /(?<!\d)(?:\d{4}[ -]?){3}\d{4}(?!\d)/gu],
  // Starts with a date: year, month, day for a person, year, month and 4 to 6 for
  // a company. Other numbers of 12 digits are contracts and invoices.
  ['ИИН', /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]|[4-6]\d)[ -]?\d{6}(?!\d)/gu],
  // +7 or 8 and ten digits, with a city code of three, four or five digits.
  ['ТЕЛЕФОН', /(?<![\d+])(?:\+7|8)(?:[ ()-]{0,2}\d){10}(?!\d)/gu],
  // "7 701 …" without a plus, other countries, and a number without its code.
  ['ТЕЛЕФОН', /(?<![\d+])7[ (-]{0,2}7\d{2}(?:[ ()-]{0,2}\d){7}(?!\d)/gu],
  ['ТЕЛЕФОН', /(?<![\d+])\+(?!7(?!\d{11}))\d{1,3}(?:[ ()-]{0,2}\d){7,12}(?!\d)/gu],
  // North American 10-digit numbers: 512-555-0188, (415) 555-0192.
  ['ТЕЛЕФОН', /(?<![\d+])(?:\([2-9]\d{2}\)[ .-]?|[2-9]\d{2}[-.])[2-9]\d{2}[-.]\d{4}(?!\d)/gu],
  // UK 11-digit mobile numbers: 07700 900123, 07700-900-123.
  ['ТЕЛЕФОН', /(?<![\d+])07\d{3}[ -]?\d{3}[ -]?\d{3}(?!\d)/gu],
  ['ТЕЛЕФОН', after('(?:тел(?:ефон\\p{L}*)?|сот(?:ов\\p{L}*)?|моб(?:ильн\\p{L}*)?|ұялы|whatsapp|phone|mobile|tel(?:ephone)?|cell|fax)\\.? ?(?:№|:)? ?', '\\(?\\d{3}(?:[ ()-]{0,2}\\d){7,8}(?!\\d)')],
  ['НИК', /(?<![\p{L}\d.@/])@[A-Za-z][\w.]{2,30}\w/gu],
  ['ДАТА', after('(?:дата рожд(?:ения|\\.)|родил(?:ся|ась)|туған (?:күні|жылы)|date of birth|birth date|born|(?<![\\p{L}])d\\.?o\\.?b\\.?)[^\\d\\n]{0,12}?(?=[«"]?\\d|[A-Z][a-z]+ \\d)', DATE)],
  ['ДАТА', new RegExp(`(?<![\\d.])${DATE}(?= ?(?:г\\.? ?р\\.|г(?:\\.|ода) рождения|года рождения|ж\\. ?т\\.|(?:жылы |ж\\. )?туған))`, 'gu')],
  ['ДОКУМЕНТ', after('(?:удостоверени\\p{L}*|уд\\. ?л(?:ич)?\\.|куәлі\\p{L}*|паспорт\\p{L}*|identity card|ID card|passport)[^\\d\\n]{0,30}', '\\d{3} ?\\d{3} ?\\d{3}(?! ?\\d)')],
  ['ДОКУМЕНТ', after('(?:свидетельств\\p{L}* о (?:рождении|браке|смерти)|туу туралы куәлі\\p{L}*)[^\\d\\n]{0,40}', '\\d{6,7}(?!\\d)')],
  ['ДОКУМЕНТ', after('driver.{0,2}s? licen[cs]e[^\\d\\n]{0,15}?(?=[A-Z]{0,3}\\d)', '[A-Z]{0,3}\\d{6,9}(?!\\d)')],
  ['ДОКУМЕНТ', after('паспорт[^\\d\\n]{0,40}', '\\d{2} ?\\d{2}[^\\d\\n]{0,12}\\d{6}(?!\\d)')],
  // Foreign alphanumeric passport numbers even inside Russian/Kazakh contracts ("паспорт AB1234567", "паспорт № C01X00T47").
  ['ДОКУМЕНТ', after('(?<![\\p{L}])(?:паспорт\\p{L}*|төлқұжат\\p{L}*|passport)(?:\\s+(?:номер\\p{L}*|number|no\\.?|№|#))?[^\\p{L}\\d\\n]{0,12}(?:(?:no\\.?|№)\\s*)?', '(?:[A-Z]{1,2}[ -]?\\d{6,9}|(?=[A-Z\\d]*\\d[A-Z\\d]*\\d)(?=[A-Z\\d]*[A-Z])[A-Z\\d]{7,10})(?![\\p{L}\\d])')],
  ['АВТО', after('(?:гос\\.? ?(?:рег\\.? ?)?(?:номер|знак)|госномер|государственн\\p{L}+ (?:регистрационн\\p{L}+ )?(?:номер\\p{L}*|знак\\p{L}*)|г/н|мемлекеттік нөмір\\p{L}*|plate(?: number)?)[^\\p{L}\\d\\n]{0,5}', '(?:\\d{3} ?[A-ZА-Я]{2,3} ?\\d{2}|[A-ZА-Я] ?\\d{3} ?[A-ZА-Я]{2,3}(?: ?\\d{2,3})?)(?![\\p{L}\\d])')],
  // A Kazakh plate by its shape alone, with the number of a region at the end. Not an amount such as "100 KZT 20".
  ['АВТО', /(?<![\p{L}\d]|№ ?)\d{3} ?(?!KZT|USD|EUR|RUB|TAZ|ZEC|KGS|UZS|CNY|GBP)[A-Z]{2,3} ?(?:0[1-9]|1\d|20)(?![\p{L}\d])/gu],
  ['АВТО', /(?<![\p{L}\d])(?=[A-Z\d]*[A-Z])(?=(?:[A-Z]*\d){5})[A-HJ-NPR-Z\d]{17}(?![\p{L}\d])/gu],
  ['ДОКУМЕНТ', /(?<=№ ?)\d{9}(?!\d)/gu],
  ['ДОКУМЕНТ', /(?<![\p{L}\d])N\d{8}(?!\d)/gu],
  [
    'АДРЕС',
    new RegExp(
      `${START}(?:[Уу]л\\.|[Уу]лиц[аеы]|[Пп]р(?:осп)?\\.|[Пп]роспекте?|[Мм]кр\\.?|[Мм]икрорайоне?) {0,3}` +
        `(?:\\p{Lu}\\. ?)?[«"]?(?:\\p{Lu}[\\p{L}\\d\\/-]*|\\d+(?:-[яй]| [\\p{Lu}][\\p{L}\\d\\/-]*)|(?<=(?:[Мм]кр\\.?|[Мм]икрорайоне?) {0,3})\\d+[\\p{L}\\d\\/-]*)[»"]?(?: ${STREET_WORD}){0,5}` +
        `(?:,? {0,2}(?:д\\.?|дом) {0,2}\\d[\\p{L}\\d\\/-]*|, {0,2}\\d[\\p{L}\\d\\/-]*)?` +
        `(?:,? {0,2}(?:кв\\.?|квартира) {0,2}\\d+)?(?:,? {0,2}(?:\\d{6}|[A-Z]\\d{2}[A-Z]\\d[A-Z]\\d))?${END}`,
      'gu',
    ),
  ],
  // Lowercase Russian street names when paired with an explicit house number ("ул. сатпаева 12").
  [
    'АДРЕС',
    new RegExp(
      `${START}(?:[Уу]л\\.|[Пп]р(?:осп)?\\.|[Мм]кр\\.?|[Уу]лица|[Пп]роспект|[Мм]икрорайон) {0,3}` +
        `[«"]?\\p{L}{3,}[\\p{L}\\d\\/-]*[»"]?(?: (?:батыра?|би|хана?|ана|\\p{L}{3,}))?` +
        `(?:,? {0,2}(?:д\\.?|дом) {0,2}|[, ]{1,4})\\d[\\p{L}\\d\\/-]*(?!\\s*(?:час|мин|дн|месяц|лет|год|тенге|тг|%))` +
        `(?:,? {0,2}(?:кв\\.?|квартира) {0,2}\\d+)?(?:,? {0,2}(?:\\d{6}|[A-Z]\\d{2}[A-Z]\\d[A-Z]\\d))?${END}`,
      'gu',
    ),
  ],
  [
    'АДРЕС',
    new RegExp(
      `${START}(?:(?:ш\\/а|ш\\.а\\.) {1,2}${NAME}(?:-\\d+)?|${NAME}(?:-\\d+)?(?: \\p{L}+)? (?:көшесі|көш\\.|к-сі|даңғылы|даңғ?\\.|шағын ауданы?|ықшамауданы|ш\\/а|ш\\.а\\.))(?:,? *\\d+(?:[\\/-]\\d+)?[\\p{L}]?(?: ?-? ?үй(?:де|ге|ден|дегі|інде|іне)?)?)?` +
        `(?:,? *\\d+ ?-? ?пәтер(?:де|ге|ден|дегі|інде|іне|інен)?)?(?:,? {0,2}(?:\\d{6}|[A-Z]\\d{2}[A-Z]\\d[A-Z]\\d))?${END}`,
      'gu',
    ),
  ],
  ['ИМЯ', withoutLeadingRole(new RegExp(`${START}${NAME} +${NAME} +${PATRONYMIC}${END}`, 'gu'))],
  ['ИМЯ', withoutLeadingRole(new RegExp(`${START}${NAME} +${PATRONYMIC}(?: +${NAME})?${END}`, 'gu'))],
  // Not "Арендатор А.А.": the role stays, and the next rule takes the initials with the surname.
  ['ИМЯ', findPersons(new RegExp(`${START}${NAME} +\\p{Lu}\\. ?\\p{Lu}\\.`, 'gu'))],
  ['ИМЯ', new RegExp(`${START}\\p{Lu}\\. ?\\p{Lu}\\. ?${NAME}${END}`, 'gu')],
  // First name, middle initial, surname: "Иван Ж. Петров", "Daulet Sh. Omarov".
  ['ИМЯ', (text) =>
    findPersons(new RegExp(`${START}${NAME} +\\p{Lu}\\p{Ll}?\\. ?${NAME}${END}`, 'gu'))(text).filter(([person]) => {
      const words = person.split(/[ .]+/);
      return isFirstName(words[0]) || isSurname(words.at(-1));
    })],
  // One initial and a surname: "Арендатор А. Петров", as in signature lines.
  ['ИМЯ', (text) =>
    findPersons(new RegExp(`${START}\\p{Lu}\\. ?${NAME}${END}`, 'gu'))(text).filter(([person]) => isSurname(person.split(/[ .]+/).at(-1)))],
  ['ИМЯ', findNamePairs],
  // "Адрес Поручителя: Костанайская обл." labels an address, not a name.
  ['ИМЯ', after(`${START}(?<!${LABEL_OF_ROLE} )${ROLE} ?(?:[:—–-]|_{2,})[ _/(«"\\t]*\\n?[ _/(«"\\t]*`, ROLE_NAME, nameOnly)],
  // "Клиент: азамат ахметов", typed without capitals. Only a known first name beside a surname.
  ['ИМЯ', after(`${START}${ROLE} ?: ?`, '\\p{Ll}{2,}(?: \\p{Ll}{3,}){1,2}(?!\\p{L})', lowerCaseName)],
  ['ИМЯ', after('_{3,} ?[/(]? ?', ROLE_NAME, nameOnly)],
  ['ИМЯ', findAfterRole],
  // "ИП «Садыков»": a business that carries the name of its owner.
  ['ИМЯ', after(`${START}(?:ИП|жеке кәсіпкер|индивидуальный предприниматель) ?[«"“]`, `${NAME}(?=[»"”])`, (name) => isSurname(name) && name)],
  ['ИМЯ', findAfterBeforeName],
  ['ИМЯ', findPersons(new RegExp(`${START}${PERSON}${AFTER_NAME}`, 'gu'))],
];

// ---- contracts in English ----
// Names are transliterated in many ways (Sergey, Sergei, Serikbayev, Serikbaev),
// so they are found by their place, by common endings of surnames, and by title.
// Bounded single-hyphen tokens prevent O(N^2) backtracking on repeated "A-A-A-...".
const LATIN_PART = "[A-Z][A-Za-z'’]{0,24}";
const LATIN_NAME = `${LATIN_PART}(?:-${LATIN_PART})?`;
const LATIN_SURNAME_END = '(?:ov|ev|yev|ova|eva|yeva|in|ina|yn|yna|sky|skiy|skaya|enko|chuk|uly|kyzy|OV|EV|OVA|EVA|IN|INA|SKY|SKAYA|ENKO|ULY|KYZY)';
const LATIN_SURNAME = `(?:${LATIN_PART}-)?[A-Z][A-Za-z'’]{0,24}${LATIN_SURNAME_END}`;
const LATIN_PERSON = `${LATIN_NAME}(?: ${LATIN_NAME}){1,2}`;
// Kazakh and Russian patronymics written in Latin letters often start with two letters: "Aigerim Zh. Sadykova".
const LATIN_INITIAL = '(?:Zh|Sh|Ch|Kh|Ts|Yu|Ya|Ye|Yo|[A-Z])\\.';
const LETTERED_PART =
  /(?:clause|section|article|annex|appendix|schedule|exhibit|part|version|option|item|paragraph|plan|class|category|level|type|grade|block|building)\s+$/i;
const LATIN_STREET_WORD = "[A-Z][A-Za-z'’]{0,24}(?:-[A-Za-z'’]{1,24})?";
const STREET = '(?:Street|St\\.?|Avenue|Ave\\.?|Road|Rd\\.?|Lane|Boulevard|Blvd\\.?)';
// Broader street types that only count after a leading house number ("18 Oak Drive", "900 Pine Way",
// "1400 Cedar Court", "310 Birch Place"), so ordinary prose ("Suite", "Drive", "Way", "Court") stays untouched.
// Whole words only, or "Pl" would bite into "Plaza" and leave half of it readable.
const STREET_NUMBERED =
  '(?:Plaza|Street|St\\.?|Avenue|Ave\\.?|Road|Rd\\.?|Lane|Ln\\.?|Boulevard|Blvd\\.?|Drive|Dr\\.?|Way|Court|Ct\\.?|' +
  'Place|Pl\\.?|Terrace|Ter\\.?|Circle|Cir\\.?|Parkway|Pkwy\\.?|Trail|Trl\\.?|Alley|Highway|Hwy\\.?|Crescent|Square|Sq\\.?)(?![\\p{L}])';
const NON_ADDRESS_PHRASE =
  /\b(?:(?:Supreme|High|District|Federal|Circuit|Appeals|Appellate|Criminal|Civil|Arbitration|Commercial|Constitutional|Municipal|Family|Tax|Bankruptcy|International|State|County|City|Regional|Local|Trial) Court|(?:Google|One|Cloud|Hard|Flash|Thumb|Disk|Test|Shared|Team|Network|USB) Drive|(?:Best|One|Two|Right|Wrong|Long|Half|Each|No|Any) Way|(?:First|Second|Third|Last|Hour) Place)\b/i;
const FLAT = '(?:,? {0,2}(?:[Aa]pt\\.?|[Aa]partment|[Ff]lat|[Oo]ffice|[Rr]oom|[Ss]uite|[Ss]te\\.?|[Uu]nit|[Ff]loor|[Ff]l\\.?|No\\.?|#) {0,2}\\d+(?:\\/\\d+)?[A-Za-z]?){0,2}';
// Trailing city + postal code (US ZIP, UK postcode, Irish Eircode, Canadian, or 6-digit).
const POSTAL_TAIL =
  '(?:(?:,? [A-Z][a-z]+(?: [A-Z][a-z]+)?){0,2},? (?:[A-Z]{2} )?(?:\\d{5}(?:-\\d{4})?|[A-Z]\\d[A-Z\\d] ?[A-Z\\d]{4}|[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}|[A-Z]\\d[A-Z] ?\\d[A-Z]\\d|\\d{6}))?';
const CORPORATE_FOLLOW =
  /^ (?:LLC|LLP|LP|Ltd\.?|Inc\.?|Corp\.?|Corporation|Co\.?|PLC|GmbH|JSC|Holdings|Group|Systems|Studio|Services|Solutions|Rentals|Fitness|Bank|Company|Limited|Partners|Associates|Enterprises|Properties|Management)\b/i;
const ENGLISH_CONTRACT_WORD =
  /^(?:hiring|manager|sir|madam|team|colleagues?|web|agreement|contract|annex|appendix|schedule|landlord|tenant|lessor|lessee|employer|employee|lender|borrower|seller|buyer|purchaser|customer|client|contractor|consultant|provider|supplier|agent|party|parties|company|limited|liability|llp|llc|ltd|inc|corp|corporation|plc|jsc|holdings|systems|studio|rentals|fitness|bank|republic|kazakhstan|civil|labou?r|code|law|court|service|services|rental|lease|loan|sale|work|the|this|and|of|in|general|director|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|iin|bin|ssn|iban|apartment|street|suite|drive|way|section|article|clause|account|holder|member|subscriber|guarantor|witness|vehicle|automobile|car|sedan|suv|property|premises|equipment|goods|software|toyota|honda|hyundai|kia|nissan|ford|chevrolet|bmw|mercedes|audi|volkswagen|lexus|mazda|subaru|skoda|renault|lada|camry|corolla|civic|accord|tucson|elantra|sportage|sonata)$/i;

// Common English first names, and Kazakh and Russian ones in Latin letters.
const LATIN_FIRST_NAMES =
  `John|James|Robert|Michael|William|David|Richard|Joseph|Thomas|Charles|Christopher|Daniel|Matthew|Anthony|Mark|Paul|
  Steven|Andrew|Kenneth|Peter|George|Edward|Brian|Kevin|Jason|Simon|Martin|Alex|Adam|Henry|Jack|Oliver|Harry|Mary|
  Patricia|Jennifer|Linda|Elizabeth|Barbara|Susan|Jessica|Sarah|Karen|Emily|Emma|Anna|Maria|Laura|Julia|Kate|Alice|
  Lucy|Jane|Helen|Nancy|Lisa|Margaret|Sandra|Ashley|Olivia|Sophia|Askar|Erzhan|Yerzhan|Nurlan|Serik|Bauyrzhan|Talgat|
  Daulet|Dauren|Marat|Yerlan|Erlan|Arman|Almas|Bolat|Bakhyt|Yerbolat|Ermek|Yermek|Zhandos|Aidos|Alibek|Azamat|Askhat|
  Darkhan|Yerbol|Kairat|Murat|Nurzhan|Olzhas|Ruslan|Rustam|Samat|Sanzhar|Timur|Ulan|Adil|Aibek|Alisher|Berik|Daniyar|
  Kanat|Nurbol|Rakhat|Ilyas|Asset|Alikhan|Amir|Maksat|Asem|Assem|Gulmira|Dinara|Aigerim|Aizhan|Gulnar|Aigul|Zhanar|
  Zhansaya|Kamila|Madina|Meruert|Nazerke|Aruzhan|Akbota|Zarina|Zarema|Saule|Sholpan|Aliya|Anar|Assel|Asel|Ainur|
  Aleksandr|Alexander|Alexey|Aleksei|Andrey|Dmitry|Dmitri|Evgeny|Igor|Ivan|Kirill|Maxim|Nikolay|Oleg|Pavel|Roman|
  Sergey|Sergei|Vladimir|Yury|Ekaterina|Elena|Irina|Ksenia|Natalia|Olga|Svetlana|Tatiana|Yulia`.replace(/\s+/g, '');

function isEnglishPerson(person, text, end) {
  if (person.split(' ').some((word) => ENGLISH_CONTRACT_WORD.test(word))) return false;
  if (CORPORATE_FOLLOW.test(text.slice(end, end + 30))) return false;
  return true;
}

function findEnglishPersons(source) {
  const pattern = new RegExp(source, 'gu');
  return (text) =>
    [...text.matchAll(pattern)].filter((match) => isEnglishPerson(match[0], text, match.index + match[0].length));
}

const ENGLISH_RULES = [
  ['ДОКУМЕНТ', after('(?<![\\p{L}])(?:passport|identity card|national id|id card|id)(?:\\s+(?:number|no\\.?|#))?[^\\p{L}\\d\\n]{0,10}(?:no\\.?\\s*)?', '(?:[A-Z]{1,2}[ -]?\\d{6,9}|\\d{8,9}|(?=[A-Z\\d]*\\d[A-Z\\d]*\\d)[A-Z\\d]{7,10})(?![\\p{L}\\d])')],
  ['ИМЯ', findEnglishPersons(`(?<=(?:[Rr]epresented by|[Oo]n behalf of|[Bb]etween|I,|Dear) )${LATIN_PERSON}${END}`)],
  ['ИМЯ', (text) => {
    const lead = /\b(?:by and )?between [^.\n]{2,80}? and /giu;
    const here = new RegExp(`${LATIN_PERSON}${END}`, 'uy');
    const found = [];
    for (const m of text.matchAll(lead)) {
      here.lastIndex = m.index + m[0].length;
      const hit = here.exec(text);
      if (hit && isEnglishPerson(hit[0], text, hit.index + hit[0].length)) found.push(hit);
    }
    return found;
  }],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_PERSON}(?=,? *\\(?(?:IIN|SSN\\b|ID\\b|born|passport|(?:hereinafter(?: referred to as)?(?: the)?|the [“"]|[“"]) ?[“"]?(?!Vehicle|Car|Property|Apartment|Premises|Goods|Equipment|Software|Product|Asset)))`)],
  ['ИМЯ', findEnglishPersons(`${START}(?:${LATIN_FIRST_NAMES}) (?:${LATIN_INITIAL} )?${LATIN_NAME}${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_NAME} ${LATIN_INITIAL} ${LATIN_SURNAME}${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_NAME} ${LATIN_SURNAME}(?: ${LATIN_SURNAME})?${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_SURNAME} ${LATIN_NAME}${END}`)],
  // Not "Clause B. Termination": the letter belongs to the heading, and the word after it must stay.
  ['ИМЯ', (text) =>
    findEnglishPersons(`${START}(?:${LATIN_INITIAL} ?){1,2}${LATIN_NAME}${END}`)(text).filter(
      ({ index }) => !LETTERED_PART.test(text.slice(Math.max(0, index - 14), index)),
    )],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_SURNAME} (?:${LATIN_INITIAL} ?){1,2}(?![a-z])`)],
];

// High-signal English addresses, honorifics and known first-name + surname pairs
// stay unambiguous even inside Cyrillic-heavy bilingual contracts.
// "Unit 9C, 3 Saryarka Avenue": the flat can come before the house, as it does in Australia and on many forms.
const FLAT_FIRST = '(?:(?:Unit|Apt\\.?|Apartment|Flat|Suite|Ste\\.?) {0,2}\\d+[A-Za-z]?(?:\\/\\d+)?,? {0,2})?';
const ENGLISH_NUMBERED_STREET = new RegExp(`(?<![\\p{L}\\d/])${FLAT_FIRST}\\d+(?:[\\/-]\\d+)?[A-Za-z]? (?:${LATIN_STREET_WORD} ){1,3}${STREET_NUMBERED}${FLAT}${POSTAL_TAIL}`, 'gu');
RULES.push(
  ['АДРЕС', (text) => [...text.matchAll(ENGLISH_NUMBERED_STREET)].filter(([hit]) => !NON_ADDRESS_PHRASE.test(hit))],
  ['АДРЕС', new RegExp(`${START}(?:${LATIN_STREET_WORD} ){1,3}${STREET},? {0,2}\\d+(?:[\\/-]\\d+)?[A-Za-z]?${FLAT}${POSTAL_TAIL}`, 'gu')],
  ['ИМЯ', findEnglishPersons(`(?<=\\b(?:Mr|Mrs|Ms|Miss|Dr)\\.? )${LATIN_NAME}(?: ${LATIN_NAME}){0,2}`)],
  ['ИМЯ', findEnglishPersons(`${START}(?:${LATIN_FIRST_NAMES}) ${LATIN_SURNAME}${END}`)],
  ['ИМЯ', findEnglishPersons(`${START}${LATIN_SURNAME} (?:${LATIN_FIRST_NAMES})${END}`)],
);

// Latin words also occur in Russian and Kazakh contracts, mostly in names of
// companies and products, so these rules count only where the text around is
// mostly Latin. Contracts in two languages have both kinds of places.
const AROUND = 60;
function isEnglishAt(text, start, end) {
  const around = text.slice(Math.max(0, start - AROUND), end + AROUND);
  const latin = around.match(/[A-Za-z]/g)?.length ?? 0;
  const cyrillic = around.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  return latin > cyrillic;
}

const inEnglish = ([kind, rule]) => [
  kind,
  (text) =>
    (typeof rule === 'function' ? rule(text) : [...text.matchAll(rule)]).filter(
      (match) => isEnglishAt(text, match.index, match.index + match[0].length),
    ),
];
RULES.push(...ENGLISH_RULES.map(inEnglish));
// After the street rules, which know better where an address ends.
RULES.push(['АДРЕС', findAddresses]);

function escapeRegExp(text) {
  return text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
}

function rulesWith(extraTerms) {
  const terms = extraTerms.map((term) => term.trim()).filter((term) => term.length > 1);
  terms.sort((a, b) => b.length - a.length);
  if (terms.length === 0) return RULES;
  const pattern = new RegExp(`${START}(?:${terms.map(escapeRegExp).join('|')})${END}`, 'giu');
  return [['СКРЫТО', pattern], ...RULES];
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

// Bilingual contracts often put the transliteration right after a name in
// parentheses: "Тоқтарбаев Асхат (Askhat Toktarbayev)" or "Mr. Robert Kim (Ким Роберт)".
const PAREN_NAME = new RegExp(`^ \\((${NAME}(?: +${NAME}){1,2})\\)`, 'u');
function findParentheticalNames(text, spans) {
  const found = [];
  for (const span of spans) {
    if (span.kind !== 'ИМЯ') continue;
    const match = PAREN_NAME.exec(text.slice(span.end, span.end + 80));
    if (!match) continue;
    const words = match[1].split(/ +/);
    if (words.some((word) => CONTRACT_WORD.test(word.toLowerCase()) || ENGLISH_CONTRACT_WORD.test(word))) continue;
    found.push({ index: span.end + 2, 0: match[1] });
  }
  return found;
}

function findAllSpans(text, rules, keep) {
  const first = findSpans(text, rules, keep);
  const extra = [];
  const parens = findParentheticalNames(text, first);
  if (parens.length > 0) extra.push(['ИМЯ', () => parens]);
  const names = sameNames(first);
  if (names) extra.push(['ИМЯ', names]);
  return extra.length > 0 ? findSpans(text, [...rules, ...extra], keep) : first;
}

// Returns { text, entries }, where entries is [{ token, kind, value }].
// `extraTerms` are words to hide as well, `keep` are found values to leave.
//
// Word and PDF files are full of spaces that look ordinary and are not, and of
// invisible characters inside words. They are evened out first, because a rule
// that does not expect them would miss the value.
export function redact(source, { extraTerms = [], keep = [] } = {}) {
  const text = source
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u00ad\u034f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '');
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
  for (const span of findAllSpans(text, rulesWith(extraTerms), new Set(keep))) {
    output += text.slice(position, span.start) + tokenFor(span);
    position = span.end;
  }
  return { text: output + text.slice(position), entries: [...tokens.values()] };
}

export function restore(text, entries) {
  const values = new Map(entries.map(({ token, value }) => [token, value]));
  return text.replace(/\[[\p{L}]+_\d+\]/gu, (token) => values.get(token) ?? token);
}
