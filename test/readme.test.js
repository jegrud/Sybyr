// The README is what a judge reads first. These tests keep it short, keep the
// sections in the order the organisers ask for, and make sure that every link in it
// and in docs/ leads to a file and a heading that exist. No network is used.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { namedTransactions } from '../scripts/verify-chain.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const README = join(ROOT, 'README.md');
const DOCS = join(ROOT, 'docs');
const PAGES = [README, ...readdirSync(DOCS).filter((name) => name.endsWith('.md')).map((name) => join(DOCS, name))];

const read = (file) => readFileSync(file, 'utf8');
// Code blocks hold diagrams and commands, not links or headings.
const withoutCode = (text) => text.replace(/```[\s\S]*?```/g, '');

// The anchor GitHub gives a heading: lower case, punctuation dropped, spaces as hyphens.
export function slug(heading) {
  return heading
    .replace(/`/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/ /g, '-');
}

function anchors(file) {
  const found = new Set();
  for (const [, heading] of withoutCode(read(file)).matchAll(/^#{1,6} +(.+?) *#*$/gm)) {
    let name = slug(heading);
    for (let n = 1; found.has(name); n += 1) name = `${slug(heading)}-${n}`;
    found.add(name);
  }
  return found;
}

function links(file) {
  return [...withoutCode(read(file)).matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
}

test('the README stays short enough to read in two minutes', () => {
  assert.ok(read(README).split('\n').length <= 191, 'README.md has more than 190 lines');
});

test('the README has the sections the organisers ask for, in their order', () => {
  const headings = [...withoutCode(read(README)).matchAll(/^## +(.+)$/gm)].map((match) => match[1].toLowerCase());
  const required = ['team', 'project description', 'zcash integration', 'installation', 'running', 'testing', 'project limitations'];
  const positions = required.map((word) => headings.findIndex((heading) => heading.includes(word)));
  required.forEach((word, i) => assert.notEqual(positions[i], -1, `no section "${word}"`));
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, `sections out of order: ${headings.join(' | ')}`);
  for (const word of ['business', 'ai assistance']) {
    assert.ok(headings.some((heading) => heading.includes(word)), `no section "${word}"`);
  }
});

test('the top of the README holds the proof and the reason for Zcash', () => {
  const top = read(README).split('\n').slice(0, 60).join('\n');
  for (const part of ['https://sybyr.onrender.com', 'Demo video', '## Proof that it works', '## Why Zcash']) {
    assert.ok(top.includes(part), `"${part}" is not in the first 60 lines`);
  }
});

test('every link in the README and in docs leads to a file and a heading that exist', () => {
  const problems = [];
  for (const file of PAGES) {
    for (const target of links(file)) {
      if (/^[a-z]+:/i.test(target)) continue;
      const [path, anchor] = target.split('#');
      const goal = path ? join(dirname(file), decodeURIComponent(path)) : file;
      const where = `${relative(ROOT, file)} -> ${target}`;
      if (!existsSync(goal)) problems.push(`${where}: no such file`);
      else if (anchor && goal.endsWith('.md') && !anchors(goal).has(anchor)) problems.push(`${where}: no such heading`);
      else if (anchor && !goal.endsWith('.md')) problems.push(`${where}: an anchor in a file that is not Markdown`);
    }
  }
  assert.deepEqual(problems, []);
});

test('npm run verify:chain finds all eight payments, wherever the tables went', () => {
  const txids = namedTransactions();
  assert.equal(txids.length, 8);
  assert.ok(txids.every((txid) => /^[0-9a-f]{64}$/.test(txid)));
});

test('the English in the README and in docs uses no long dashes', () => {
  for (const file of PAGES) assert.ok(!/[—–]/.test(withoutCode(read(file))), `${relative(ROOT, file)} has a long dash`);
});
