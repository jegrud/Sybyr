// Live check of the contract review: hides personal data, asks the real model
// through Overpay, and puts the data back. Costs a few cents of credits.
//
//   npm run try:analysis
//   npm run try:analysis -- path/to/contract.txt kk

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { analyzeContract } from '../src/server/analyze.js';
import { OverpayClient } from '../src/server/overpay.js';
import { redact, restore } from '../src/shared/redact.js';

const [file = 'samples/rental-ru.txt', language = 'ru'] = process.argv.slice(2);
const original = readFileSync(file, 'utf8');
const { text, entries } = redact(original);
console.log(`Hidden before sending: ${entries.map((entry) => entry.token).join(' ') || 'nothing'}\n`);

const client = new OverpayClient({ token: process.env.OVERPAY_TOKEN?.trim() });
const started = Date.now();
const result = await analyzeContract({
  client,
  document: text,
  language,
  orderId: `try-${randomUUID()}`,
});
const show = (value) => restore(value, entries);

console.log(`${show(result.documentType)}\n${show(result.summary)}\n`);
for (const { severity, quote, problem, suggestion } of result.findings) {
  console.log(`[${severity}] «${show(quote)}»\n  ! ${show(problem)}\n  > ${show(suggestion)}\n`);
}
for (const item of result.missing) console.log(`[missing] ${show(item)}`);
console.log(
  `\n${result.model}, ${((Date.now() - started) / 1000).toFixed(0)} s, ` +
    `${result.costCents.toFixed(2)} cents, ${result.droppedFindings} findings without a real quote dropped`,
);
