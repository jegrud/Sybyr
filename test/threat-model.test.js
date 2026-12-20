// The threat model names a test for every promise. A renamed or deleted test must not leave
// a promise standing there without proof.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const folder = new URL('./', import.meta.url);
const tests = readdirSync(folder).filter((name) => name.endsWith('.test.js') && name !== 'threat-model.test.js')
  .map((name) => readFileSync(new URL(name, folder), 'utf8')).join('\n');
const page = readFileSync(new URL('../docs/threat-model.md', import.meta.url), 'utf8');
const rows = page.split('\n').filter((line) => line.startsWith('| ') && !/^\| (?:---|Attacker)/.test(line));

test('every threat names a test that exists, and says what is left open', () => {
  assert.ok(rows.length >= 14);
  for (const row of rows) {
    const cells = row.slice(2, -2).split(' | ');
    assert.equal(cells.length, 5, row);
    const names = cells[3].split('; ').map((part) => /^`(.+)`$/.exec(part)?.[1]);
    assert.ok(names.length > 0 && names.every(Boolean), `no test named: ${cells[0]}`);
    for (const name of names) assert.ok(tests.includes(`test('${name}'`) || tests.includes(`test("${name}"`), `no such test: ${name}`);
    assert.ok(cells[4].length > 20, `nothing is said about what is left open: ${cells[0]}`);
  }
});
