// Hides personal data in the browser before a contract is encrypted and sent.
// Each value becomes a placeholder such as [ИИН_1]. The list of real values
// never leaves the browser, which puts them back into the finished answer.
//
// This is pattern matching, not a guarantee: a name written without a
// patronymic or initials is not recognised. The page must show the result and
// let the customer add words of their own (`extraTerms`).

const START = '(?<![\\p{L}\\d])';
const END = '(?![\\p{L}\\d])';
const NAME = '\\p{Lu}\\p{L}+(?:-\\p{Lu}\\p{L}+)?';
const PATRONYMIC =
  '\\p{Lu}\\p{L}*(?:вич(?:а|у|ем|е)?|вн(?:а|ы|е|у|ой)|ичн(?:а|ы|е|у|ой)|(?:ұлы|улы|қызы|кызы)\\p{L}{0,5})';
const STREET_WORD = '(?:[\\p{Lu}\\d][\\p{L}\\d\\/-]*|батыра?|би|хана?|ана)';

// Order is priority: where two matches overlap, the earlier rule wins.
const RULES = [
  ['EMAIL', /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu],
  ['СЧЁТ', /(?<![\p{L}\d])KZ\d{2}(?: ?[A-Z\d]){16}(?![\p{L}\d])/gu],
  ['КАРТА', /(?<!\d)(?:\d{4}[ -]?){3}\d{4}(?!\d)/gu],
  ['ИИН', /(?<!\d)\d{6} ?\d{6}(?!\d)/gu],
  ['ТЕЛЕФОН', /(?<![\d+])(?:\+7|[78])[ (-]*\d{3}[ )-]*\d{3}[ -]*\d{2}[ -]*\d{2}(?!\d)/gu],
  ['ДОКУМЕНТ', /(?<=№ ?)\d{9}(?!\d)/gu],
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
];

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

function findSpans(text, rules, keep) {
  const spans = [];
  for (const [kind, pattern] of rules) {
    for (const match of text.matchAll(pattern)) {
      if (keep.has(match[0])) continue;
      const start = match.index;
      const end = start + match[0].length;
      if (!spans.some((span) => start < span.end && end > span.start)) {
        spans.push({ kind, start, end, value: match[0] });
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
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
  for (const span of findSpans(text, rulesWith(extraTerms), new Set(keep))) {
    output += text.slice(position, span.start) + tokenFor(span);
    position = span.end;
  }
  return { text: output + text.slice(position), entries: [...tokens.values()] };
}

export function restore(text, entries) {
  const values = new Map(entries.map(({ token, value }) => [token, value]));
  return text.replace(/\[[\p{L}]+_\d+\]/gu, (token) => values.get(token) ?? token);
}
