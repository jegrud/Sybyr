// Measures the review on invented contracts with the real model: how many
// planted traps it finds, and whether it raises false alarms on fair contracts.
// Costs about 20 cents of Overpay credits and takes under a minute.
//
//   npm run eval                 print the result
//   npm run eval -- --save       also write eval/results.md
//   npm run eval -- --model ID   examine one model instead of the usual chain

import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { CONTRACTS } from '../eval/contracts.js';
import { analyzeContract } from '../src/server/analyze.js';
import { OverpayClient } from '../src/server/overpay.js';

const client = new OverpayClient({ token: process.env.OVERPAY_TOKEN?.trim() });
const chosen = process.argv.indexOf('--model');
const models = chosen === -1 ? undefined : [process.argv[chosen + 1]];
const simplify = (text) => text.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');

// Overpay answers "upstream_unavailable" now and then. The service retries, so
// the exam does too.
async function withRetry(work) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt === 4) throw error;
      console.error(`Trying again after: ${error.code}`);
      await new Promise((resolve) => setTimeout(resolve, 3_000 * attempt));
    }
  }
}

async function examine({ id, language, text, traps }) {
  const started = Date.now();
  const review = await withRetry(() =>
    analyzeContract({ client, document: text, language, orderId: `eval-${randomUUID()}`, models }),
  );
  const quotes = review.findings.map((finding) => simplify(finding.quote));
  const found = traps.filter(({ any }) => any.some((words) => quotes.some((quote) => quote.includes(simplify(words)))));
  return {
    id,
    traps: traps.length,
    found: found.length,
    missed: traps.filter((trap) => !found.includes(trap)).map((trap) => trap.name),
    severities: ['high', 'medium', 'low'].map((level) => review.findings.filter((f) => f.severity === level).length),
    alarms: traps.length === 0 ? review.findings.filter((f) => f.severity !== 'low') : [],
    dropped: review.droppedFindings,
    seconds: Math.round((Date.now() - started) / 1000),
    cents: review.costCents,
    model: review.model,
  };
}

// Three at a time.
const results = [];
const queue = [...CONTRACTS.entries()];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) results[next[0]] = await examine(next[1]);
  }),
);
const total = (key) => results.reduce((sum, result) => sum + result[key], 0);
const lines = [
  `| Contract | Traps found | High / medium / low findings | Seconds | Cents |`,
  `| --- | --- | --- | --- | --- |`,
  ...results.map((r) =>
    `| ${r.id} | ${r.traps ? `${r.found} of ${r.traps}` : 'fair contract'} | ${r.severities.join(' / ')} | ${r.seconds} | ${r.cents.toFixed(1)} |`),
  '',
  `Found ${total('found')} of ${total('traps')} traps. Cost ${total('cents').toFixed(1)} cents. Findings dropped for an invented quote: ${total('dropped')}.`,
  ...results.flatMap((r) => r.missed.map((name) => `Missed in ${r.id}: ${name}.`)),
  ...results.flatMap((r) => r.alarms.map((f) => `Raised on ${r.id} (${f.severity}): «${f.quote}» ${f.problem}`)),
];
console.log(lines.join('\n'));
if (process.argv.includes('--save')) {
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(
    new URL('../eval/results.md', import.meta.url),
    `# Review quality, ${date}\n\nModel: ${results[0].model}. Made by \`npm run eval -- --save\`, see [contracts.js](contracts.js).\n\n${lines.join('\n')}\n`,
  );
}
