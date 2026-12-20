import assert from 'node:assert/strict';
import { test } from 'node:test';

import { TEXTS } from '../public/i18n.js';
import { restore } from '../src/shared/redact.js';
import { formatReport } from '../src/shared/report.js';

const translate = (language) => (key) => TEXTS[language][key];

test('formats a full contract review with restored values in all three languages', () => {
  const review = {
    isContract: true,
    documentType: 'Договор аренды',
    summary: 'Условия невыгодны для [ИМЯ_1].',
    findings: [
      { severity: 'high', quote: 'Депозит не возвращается', problem: 'Риск потери денег.', suggestion: 'Вернуть за 5 дней.' },
      { severity: 'low', quote: 'Штраф 1%', problem: 'Мелочь.', suggestion: 'Уточнить срок.' },
    ],
    missing: ['Порядок возврата ключей'],
  };
  const show = (text) => restore(text, [{ token: '[ИМЯ_1]', value: 'Сериков А.Б.' }]);

  for (const language of ['ru', 'kk', 'en']) {
    const t = translate(language);
    const out = formatReport({ review, show, t });
    assert.ok(out.includes('Договор аренды'), language);
    assert.ok(out.includes('Сериков А.Б.'), language);
    assert.ok(!out.includes('[ИМЯ_1]'), language);
    assert.ok(out.includes(`${t('high')}: 1 · ${t('low')}: 1`), language);
    assert.ok(!out.includes(t('medium')), language);
    assert.ok(out.includes(`1. [${t('high')}] Депозит не возвращается`), language);
    assert.ok(out.includes(`${t('suggestion')}: Вернуть за 5 дней.`), language);
    assert.ok(out.includes(`- Порядок возврата ключей`), language);
    assert.ok(out.includes(t('disclaimer')), language);
  }
});

test('formats clean contracts and non-contracts accurately', () => {
  const t = translate('en');
  const clean = formatReport({
    review: { isContract: true, documentType: 'NDA', summary: 'Balanced.', findings: [], missing: [] },
    show: (x) => x,
    t,
  });
  assert.ok(clean.includes(TEXTS.en.noFindings));
  assert.ok(!clean.includes(TEXTS.en.notContract));

  const notContract = formatReport({
    review: { isContract: false, documentType: 'Recipe', summary: 'Soup.', findings: [], missing: [] },
    show: (x) => x,
    t,
  });
  assert.ok(notContract.includes(TEXTS.en.notContract));
  assert.ok(!notContract.includes(TEXTS.en.noFindings));
});
