// Gives the real model the contracts that were written to examine the free check: by a
// teammate who had not read our rules, and later by others. The lists of traps and of
// fair clauses were fixed before any run, and the prompt was never changed for them.
// Personal data is hidden first, exactly as in the browser. Costs about 70 cents of
// Overpay credits and takes about two minutes.
//
//   npm run eval:unseen                print the result
//   npm run eval:unseen -- --save      also write eval/unseen.md

import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

import { analyzeContract } from '../src/server/analyze.js';
import { OverpayClient } from '../src/server/overpay.js';
import { redact } from '../src/shared/redact.js';

const client = new OverpayClient({ token: process.env.OVERPAY_TOKEN?.trim() });
const plain = (text) => text.toLowerCase().replaceAll('ё', 'е').replace(/[«»“”"']/g, '').replace(/\s+/g, ' ').replace(/^[\d. ]+/, '').trim();
const SETS = ['unseen-contracts', 'second-look', 'blind-look'];

const contracts = SETS.flatMap((set) => {
  const folder = new URL(`../test/fixtures/${set}/`, import.meta.url);
  return readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => {
    const expected = JSON.parse(readFileSync(new URL(name, folder), 'utf8'));
    return { ...expected, set, text: readFileSync(new URL(expected.file, folder), 'utf8') };
  });
});

async function examine({ set, file, lang, text, traps, fair }) {
  const hidden = redact(text).text;
  // The model sees hidden names, so the lines of the lists are looked up with them hidden.
  const before = text.split('\n');
  const after = hidden.split('\n');
  const line = (item) => {
    const i = before.findIndex((candidate) => candidate.includes(item.line ?? item));
    return plain(i === -1 ? (item.line ?? item) : after[i]);
  };
  for (let attempt = 1; ; attempt += 1) {
    try {
      const review = await analyzeContract({ client, document: hidden, language: lang, orderId: `unseen-${randomUUID()}` });
      const quotes = review.findings.map(({ quote, severity }) => ({ quote: plain(quote), severity }));
      const hit = (item, list) => list.some(({ quote }) => line(item).includes(quote) || quote.includes(line(item)));
      const serious = quotes.filter(({ severity }) => severity !== 'low');
      return {
        set, file: file.replace(/\.txt$/, ''), traps: traps.length, fair: fair.length,
        found: traps.filter((trap) => hit(trap, quotes)).length,
        high: fair.filter((item) => hit(item, serious.filter(({ severity }) => severity === 'high'))).length,
        alarms: fair.filter((item) => hit(item, serious)).map((item) => item.line ?? item),
        notes: fair.filter((item) => !hit(item, serious) && hit(item, quotes)).length,
        missed: traps.filter((trap) => !hit(trap, quotes)).map((trap) => trap.why),
        dropped: review.droppedFindings, cents: review.costCents, model: review.model,
      };
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 3_000 * attempt));
    }
  }
}

const results = [];
const queue = [...contracts.entries()];
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await examine(next[1]);
}));

const sum = (list, key) => list.reduce((total, item) => total + (Array.isArray(item[key]) ? item[key].length : item[key]), 0);
const names = { 'unseen-contracts': '9 by a teammate who had not read the rules', 'second-look': '12 more, for the free check', 'blind-look': '6 more, for the free check' };
const lines = [
  '| Contracts | Traps found | Fair clauses called dangerous | Called questionable | With a minor note |',
  '| --- | --- | --- | --- | --- |',
  ...SETS.map((set) => {
    const list = results.filter((result) => result.set === set);
    return `| ${names[set]} | ${sum(list, 'found')} of ${sum(list, 'traps')} | ${sum(list, 'high')} of ${sum(list, 'fair')} | ${sum(list, 'alarms') - sum(list, 'high')} | ${sum(list, 'notes')} |`;
  }),
  '',
  `Cost ${sum(results, 'cents').toFixed(1)} cents for ${results.length} reviews. Findings dropped for an invented quote: ${sum(results, 'dropped')}.`,
  '',
  ...results.flatMap((result) => result.missed.map((why) => `- Missed in ${result.file}: ${why}.`)),
  ...results.flatMap((result) => result.alarms.map((text) => `- Fair clause flagged in ${result.file}: «${text}»`)),
];
console.log(lines.join('\n'));
if (process.argv.includes('--save')) {
  writeFileSync(
    new URL('../eval/unseen.md', import.meta.url),
    `# The paid review on contracts it was not made for, ${new Date().toISOString().slice(0, 10)}\n\nModel: ${[...new Set(results.map((result) => result.model))].join(', ')}. One run, made by \`npm run eval:unseen -- --save\`. The contracts and the lists are in [test/fixtures](../test/fixtures).\n\n${lines.join('\n')}\n`,
  );
}
