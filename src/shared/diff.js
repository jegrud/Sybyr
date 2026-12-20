// Offline clause-level contract version comparison + quick-check trap delta.
// Pure web-standard module: runs in both browser and Node, never sends or saves
// text, tolerates renumbering and soft line wraps, catches mixed-script lookalikes,
// and reports honestly whenever input was truncated.

import { findMixedScriptWords, foldHomoglyphs, joinWrappedLines, quickCheck } from './quick-check.js';

export const MAX_DIFF_CHARS = 120_000;
const MAX_FUZZY_UNMATCHED = 600;
const MAX_POSTINGS = 80;
const MAX_WORD_DP_CELLS = 25_000;

// What counts as the number of a clause, and so may change unnoticed. A number that
// belongs to the sentence ("30 days", "5 000 tenge", "1.5 MCI", a date) must not match:
// dropping it would hide the very change the customer has to see.
// Units that turn a leading "12.50 Тенге" or "15.5 Процентов" into an amount, not a clause number.
const AMOUNT_UNIT =
  '(?:Тенге|Теңге|Тг|Руб|Доллар|Евро|Процент|Пайыз|Дн|День|Күн|Недел|Апта|Месяц|Ай|Год|Лет|Жыл|Час|Сағат|Tenge|Dollar|Percent|Day|Week|Month|Year|Hour)';
const CLAUSE_MARKERS = [
  /^(?:п\.|пункт|ст\.|статья|раздел|тармақ|бөлім|clause|section|article)\s*\d{1,3}(?:\.\d{1,3})*[.):]?\s+/iu,
  /^\d{1,3}(?:\.\d{1,3})*-?(?:тармақ|бөлім)[.:]?\s+/iu,
  /^[-–—•·]\s+/u,
  /^\p{L}\)\s+/u,
  /^\d{1,3}[.)]\s+/u,
  /^[1-9]\d?(?:\.\d{1,2}){1,3}[.)]\s+/u,
  new RegExp(`^[1-9]\\d?(?:\\.[1-9]\\d?){1,3}\\s+(?!${AMOUNT_UNIT})(?=["«(]?\\p{Lu}(?:\\p{Ll}|\\s))`, 'u'),
];
const SENTENCE_BREAK = /(?<=[\p{L}\p{N}]{3}[.!?;]|[)%"»][.!?;])\s+(?=["«(]?[\p{Lu}\p{N}])/u;

function normalizeClause(text, { fold = false } = {}) {
  const base = fold ? foldHomoglyphs(text) : text;
  return base
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u00ad\u034f\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '')
    .replace(/[«»“”„‟]/g, '"')
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐–—−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е');
}

// Splits "Раздел 2. 2.1. Плата" into its marker and the text that is compared.
function splitMarker(text) {
  let body = text.trim();
  const markers = [];
  for (let i = 0; i < 2; i += 1) {
    const marker = CLAUSE_MARKERS.map((pattern) => pattern.exec(body)?.[0]).find(Boolean);
    if (!marker || marker.length === body.length) break;
    markers.push(marker.trim());
    body = body.slice(marker.length).trim();
  }
  return { marker: markers.join(' '), body };
}

function tokenizeWords(norm) {
  return norm.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function stemWord(word) {
  return word.length >= 5 ? word.slice(0, 4) : word;
}

function wordCounts(words) {
  const counts = new Map();
  for (const w of words) {
    const key = stemWord(w);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// One piece of text to compare: a whole clause, or some sentences of it.
function makeUnit(index, marker, body, raw) {
  const norm = normalizeClause(body);
  // Folded words let Russian/Kazakh words with lookalike Latin letters still pair cleanly.
  const foldedNorm = normalizeClause(body, { fold: true });
  const words = tokenizeWords(foldedNorm);
  const num = /\d+(?:\.\d+)*/.exec(marker)?.[0] ?? null;
  return { index, marker, num, raw, body, norm, foldedNorm, words, counts: wordCounts(words) };
}

// Splits a contract into logical clauses using the exact same soft-wrap joining as quickCheck.
export function splitClausesForDiff(raw) {
  const clauses = [];
  for (const text of joinWrappedLines(String(raw ?? '').slice(0, MAX_DIFF_CHARS))) {
    const { marker, body } = splitMarker(text);
    if (normalizeClause(body)) clauses.push(makeUnit(clauses.length, marker, body, text));
  }
  return clauses;
}

// Pairs equal texts, each used once. Returns the pairs as indexes.
function pairEqual(oldUnits, newUnits) {
  const waiting = new Map();
  newUnits.forEach((unit, j) => {
    const bucket = waiting.get(unit.norm);
    if (bucket) bucket.push(j);
    else waiting.set(unit.norm, [j]);
  });
  const pairs = [];
  oldUnits.forEach((unit, i) => {
    const j = waiting.get(unit.norm)?.shift();
    if (j !== undefined) pairs.push([i, j]);
  });
  return pairs;
}

const toSentences = (clause) =>
  clause.body.split(SENTENCE_BREAK).map((text, at) => ({ clause, at, text, norm: normalizeClause(text), matched: false }));

// Joins the sentences of a clause that found no equal back into readable pieces.
function leftovers(sentences) {
  if (sentences.every(({ matched }) => !matched)) return [sentences[0].clause];
  const runs = [];
  for (const sentence of sentences) {
    if (sentence.matched) continue;
    const run = runs.at(-1);
    if (run && run.at(-1).at === sentence.at - 1) run.push(sentence);
    else runs.push([sentence]);
  }
  return runs.map((run) => {
    const { index, marker } = run[0].clause;
    const body = run.map(({ text }) => text).join(' ');
    const shown = !marker ? '' : run[0].at === 0 ? `${marker} ` : `${marker} … `;
    return makeUnit(index, marker, body, shown + body);
  });
}

function pushPart(parts, kind, text) {
  if (!text) return;
  const last = parts.at(-1);
  if (last && last.kind === kind) last.text += text;
  else parts.push({ kind, text });
}

// Computes readable word-level diff spans: [{ kind: 'same' | 'removed' | 'added', text }].
export function diffWords(oldStr, newStr) {
  const a = String(oldStr ?? '').match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu) ?? [];
  const b = String(newStr ?? '').match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]+/gu) ?? [];
  const normTok = (tok) => (/^[\s]+$/.test(tok) ? ' ' : tok.toLowerCase().replace(/ё/g, 'е'));

  let start = 0;
  while (start < a.length && start < b.length && normTok(a[start]) === normTok(b[start])) {
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && normTok(a[endA - 1]) === normTok(b[endB - 1])) {
    endA -= 1;
    endB -= 1;
  }

  const parts = [];
  if (start > 0) pushPart(parts, 'same', b.slice(0, start).join(''));

  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);

  if (midA.length === 0) {
    pushPart(parts, 'added', midB.join(''));
  } else if (midB.length === 0) {
    pushPart(parts, 'removed', midA.join(''));
  } else if (midA.length * midB.length > MAX_WORD_DP_CELLS) {
    pushPart(parts, 'removed', midA.join(''));
    pushPart(parts, 'added', midB.join(''));
  } else {
    const m = midA.length;
    const n = midB.length;
    const normA = midA.map(normTok);
    const normB = midB.map(normTok);
    const dp = new Uint16Array((m + 1) * (n + 1));
    for (let i = m - 1; i >= 0; i -= 1) {
      const row = i * (n + 1);
      const nextRow = (i + 1) * (n + 1);
      for (let j = n - 1; j >= 0; j -= 1) {
        if (normA[i] === normB[j]) dp[row + j] = dp[nextRow + j + 1] + 1;
        else dp[row + j] = Math.max(dp[nextRow + j], dp[row + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (normA[i] === normB[j]) {
        pushPart(parts, 'same', midB[j]);
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * (n + 1) + j] >= dp[i * (n + 1) + (j + 1)]) {
        pushPart(parts, 'removed', midA[i]);
        i += 1;
      } else {
        pushPart(parts, 'added', midB[j]);
        j += 1;
      }
    }
    while (i < m) pushPart(parts, 'removed', midA[i++]);
    while (j < n) pushPart(parts, 'added', midB[j++]);
  }

  if (endB < b.length) pushPart(parts, 'same', b.slice(endB).join(''));
  return parts;
}

function diceSimilarity(a, b) {
  const total = a.words.length + b.words.length;
  if (total === 0) return 0;
  let overlap = 0;
  const [small, large] = a.counts.size <= b.counts.size ? [a.counts, b.counts] : [b.counts, a.counts];
  for (const [word, count] of small) {
    const other = large.get(word);
    if (other) overlap += Math.min(count, other);
  }
  return (2 * overlap) / total;
}

// Compares two contract versions locally: quick-check trap delta + clause diff.
export function compareVersions(oldRaw, newRaw) {
  const oldFull = String(oldRaw ?? '');
  const newFull = String(newRaw ?? '');
  const truncated = oldFull.length > MAX_DIFF_CHARS || newFull.length > MAX_DIFF_CHARS;
  const oldSafe = oldFull.slice(0, MAX_DIFF_CHARS);
  const newSafe = newFull.slice(0, MAX_DIFF_CHARS);

  // Detect mixed-script words (e.g. Latin 'e' inside Cyrillic 'Дeпозит') in the revised text.
  const mixedAlphabet = findMixedScriptWords(newSafe);

  // 1. Clause-level diff tolerant of renumbering and PDF/Word line wraps (no silent clause drop).
  const oldClauses = splitClausesForDiff(oldSafe);
  const newClauses = splitClausesForDiff(newSafe);

  const oldToNew = new Map(); // An old piece of text -> the new one standing in its place.
  const samePairs = pairEqual(oldClauses, newClauses);
  const matchedOld = new Set(samePairs.map(([a]) => a));
  const matchedNew = new Set(samePairs.map(([, b]) => b));

  // A line break after a full stop looks like a new clause, and the other version may have
  // been copied from a PDF with other breaks. Sentences do not depend on that.
  const oldSentences = oldClauses.filter(({ index }) => !matchedOld.has(index)).map(toSentences);
  const newSentences = newClauses.filter(({ index }) => !matchedNew.has(index)).map(toSentences);
  const flatOld = oldSentences.flat();
  const flatNew = newSentences.flat();
  const related = new Set(); // Clauses that share a sentence, so their other sentences belong together.
  for (const [a, b] of pairEqual(flatOld, flatNew)) {
    flatOld[a].matched = true;
    flatNew[b].matched = true;
    related.add(`${flatOld[a].clause.index}:${flatNew[b].clause.index}`);
  }
  const oldUnits = oldSentences.flatMap(leftovers);
  const newUnits = newSentences.flatMap(leftovers);
  const pairedOld = new Set();
  const pairedNew = new Set();

  // Fuzzy pair what is left; if thousands differ completely, skip fuzzy pairing to stay < 1s.
  const changed = [];
  if (oldUnits.length <= MAX_FUZZY_UNMATCHED && newUnits.length <= MAX_FUZZY_UNMATCHED) {
    const postings = new Map();
    const newByNum = new Map();
    newUnits.forEach((unit, at) => {
      if (unit.num) newByNum.set(unit.num, [...(newByNum.get(unit.num) ?? []), at]);
      for (const word of unit.counts.keys()) {
        if (word.length < 3 && !/\d/.test(word)) continue;
        const list = postings.get(word);
        if (!list) postings.set(word, [at]);
        else if (list.length <= MAX_POSTINGS) list.push(at);
      }
    });

    const pairs = [];
    oldUnits.forEach((cOld, at) => {
      const candidates = new Set(newByNum.get(cOld.num) ?? []);
      for (const word of cOld.counts.keys()) {
        const list = postings.get(word);
        if (!list || list.length > MAX_POSTINGS) continue;
        for (const other of list) candidates.add(other);
      }
      if (related.size > 0) {
        newUnits.forEach((cNew, other) => {
          if (related.has(`${cOld.index}:${cNew.index}`)) candidates.add(other);
        });
      }
      for (const other of candidates) {
        const cNew = newUnits[other];
        const sameNum = Boolean(cOld.num && cOld.num === cNew.num);
        const samePlace = related.has(`${cOld.index}:${cNew.index}`);
        const score = diceSimilarity(cOld, cNew) + (sameNum || samePlace ? 0.25 : 0);
        const minScore = samePlace ? 0 : sameNum ? 0.35 : 0.45;
        if (score >= minScore) pairs.push({ a: at, b: other, score });
      }
    });
    pairs.sort((x, y) => y.score - x.score || Math.abs(x.a - x.b) - Math.abs(y.a - y.b));

    for (const { a, b } of pairs) {
      if (pairedOld.has(a) || pairedNew.has(b)) continue;
      pairedOld.add(a);
      pairedNew.add(b);
      const cOld = oldUnits[a];
      const cNew = newUnits[b];
      changed.push({
        oldIndex: cOld.index,
        newIndex: cNew.index,
        marker: cNew.marker,
        oldText: cOld.raw,
        newText: cNew.raw,
        // Word by word is unreadable once most words differ, so show both texts whole.
        parts: diceSimilarity(cOld, cNew) < 0.6
          ? [{ kind: 'removed', text: cOld.body }, { kind: 'same', text: ' ' }, { kind: 'added', text: cNew.body }]
          : diffWords(cOld.body, cNew.body),
      });
      oldToNew.set(cOld, cNew.raw);
    }
    changed.sort((x, y) => x.newIndex - y.newIndex);
  }

  const removed = oldUnits.filter((_, at) => !pairedOld.has(at)).map(({ raw }) => raw);
  const added = newUnits.filter((_, at) => !pairedNew.has(at)).map(({ raw }) => raw);

  // 2. Quick-check trap delta over the same joined text, matching every occurrence
  // of every rule by (rule id, normalized clause body) so a second match of the same
  // rule or a worsened clause is never hidden behind another match.
  const oldTraps = quickCheck(oldSafe, { maxPerRule: Infinity });
  const newTraps = quickCheck(newSafe, { maxPerRule: Infinity });

  const trapBodyNorm = (quote) => normalizeClause(splitMarker(quote).body, { fold: true });
  const trapKey = (item) => `${item.id}\0${trapBodyNorm(item.quote)}`;

  const unmatchedNewByNum = new Map();
  newUnits.forEach((unit, at) => {
    if (!pairedNew.has(at) && unit.num && !unmatchedNewByNum.has(unit.num)) {
      unmatchedNewByNum.set(unit.num, unit.raw);
    }
  });

  // The old text of the trap, if it is not in the new version word for word.
  // Also falls back to an unmatched clause at the exact same clause number, so a complete
  // synonym rewrite of clause 2.2 shows the new clause 2.2 instead of claiming "removed".
  const findReplacement = (quote) => {
    const wanted = trapBodyNorm(quote);
    if (!wanted) return null;
    const unit = oldUnits.find(({ foldedNorm }) => foldedNorm.includes(wanted) || wanted.includes(foldedNorm));
    if (!unit) return null;
    return oldToNew.get(unit) ?? (unit.num ? unmatchedNewByNum.get(unit.num) ?? null : null);
  };

  // Pair unchanged trap occurrences 1-to-1 (ignoring clause numbers and soft line wraps).
  const waitingNew = new Map();
  newTraps.forEach((item, index) => {
    const key = trapKey(item);
    const bucket = waitingNew.get(key);
    if (bucket) bucket.push(index);
    else waitingNew.set(key, [index]);
  });

  const matchedOldTrap = new Set();
  const matchedNewTrap = new Set();
  oldTraps.forEach((item, oldIndex) => {
    const newIndex = waitingNew.get(trapKey(item))?.shift();
    if (newIndex !== undefined) {
      matchedOldTrap.add(oldIndex);
      matchedNewTrap.add(newIndex);
    }
  });

  const appeared = newTraps.filter((_, index) => !matchedNewTrap.has(index));
  const stayed = newTraps.filter((_, index) => matchedNewTrap.has(index));

  // If an old trap clause was edited into a still-flagged trap of the same rule
  // (e.g. "3 days" -> "1 day"), it moved into `appeared` ("new or changed"), not `gone`.
  const appearedById = new Map();
  for (const item of appeared) {
    const norm = trapBodyNorm(item.quote);
    const list = appearedById.get(item.id);
    if (list) list.push(norm);
    else appearedById.set(item.id, [norm]);
  }

  const gone = [];
  oldTraps.forEach((item, oldIndex) => {
    if (matchedOldTrap.has(oldIndex)) return;
    const replacement = findReplacement(item.quote);
    if (replacement) {
      const repNorm = trapBodyNorm(replacement);
      const sameRuleChanged = (appearedById.get(item.id) ?? []).some(
        (norm) => repNorm.includes(norm) || norm.includes(repNorm),
      );
      if (sameRuleChanged) return;
    }
    gone.push({ ...item, replacement });
  });

  // Never report identical if any tail text was truncated. Lookalike letters are a change by themselves.
  const identical =
    !truncated &&
    changed.length === 0 &&
    added.length === 0 &&
    removed.length === 0;

  return {
    truncated,
    comparedChars: truncated ? MAX_DIFF_CHARS : null,
    mixedAlphabet,
    traps: { gone, stayed, appeared },
    clauses: { changed, added, removed },
    identical,
  };
}
