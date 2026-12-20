import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { TEXTS } from '../public/i18n.js';
import { QUICK_RULE_IDS } from '../src/shared/quick-check.js';

const read = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

test('every text exists in all three languages, with the same values to fill in', () => {
  const values = (text) => (String(text).match(/\{\w+\}/g) ?? []).sort();
  for (const language of ['kk', 'en']) {
    assert.deepEqual(Object.keys(TEXTS[language]).sort(), Object.keys(TEXTS.ru).sort(), language);
    assert.deepEqual(Object.keys(TEXTS[language].kinds), Object.keys(TEXTS.ru.kinds), language);
    assert.deepEqual(Object.keys(TEXTS[language].quickReasons).sort(), Object.keys(TEXTS.ru.quickReasons).sort(), language);
    for (const key of Object.keys(TEXTS.ru)) {
      assert.deepEqual(values(TEXTS[language][key]), values(TEXTS.ru[key]), `${language}.${key}`);
    }
  }
});

test('every text the page asks for exists, and no text is left over', () => {
  const inPage = [...read('index.html').matchAll(/data-i18n(?:-\w+)?="(\w+)"/g)].map((match) => match[1]);
  for (const key of inPage) assert.ok(key in TEXTS.ru, key);
  const code = ['app.js', 'cheat.js', 'diff.js', 'four-views.js', 'letter.js', 'evidence.js', 'share.js'].map(read).join('\n');
  for (const key of Object.keys(TEXTS.ru)) {
    const used = inPage.includes(key) || code.includes(`'${key}'`) || code.includes(`.${key}`);
    assert.ok(used || /^(state|demo|refund|cheat)_/.test(key), `not used: ${key}`);
  }
});

test('every kind of hidden value has a label', () => {
  const kinds = [...readFileSync(new URL('../src/shared/redact.js', import.meta.url), 'utf8')
    .matchAll(/\['([\p{Lu}]+)',/gu)].map((match) => match[1]);
  assert.ok(kinds.length > 10);
  for (const kind of kinds) assert.ok(kind in TEXTS.ru.kinds, kind);
});

test('every quick-check rule has a reason in all three languages', () => {
  assert.ok(QUICK_RULE_IDS.length >= 20);
  for (const id of QUICK_RULE_IDS) {
    for (const language of ['ru', 'kk', 'en']) {
      assert.ok(TEXTS[language].quickReasons[id], `${language}.quickReasons.${id}`);
    }
  }
});
