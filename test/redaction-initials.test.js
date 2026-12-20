// A sweep on December 20 with 18 new invented lines (rare names, IIN and BIN with spaces, Kazakh
// and Russian addresses) hid 28 of 30 values. The surname stayed visible after a middle initial of
// two Latin letters ("Aigerim Zh. Sadykova"), and the older rules also missed "Иван Ж. Петров" and
// "Арендатор А. Петров", one initial before the surname.

import test from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/shared/redact.js';

const hides = (text, ...values) => {
  const out = redact(text).text;
  for (const value of values) {
    for (const word of value.split(/[ .]+/).filter((part) => part.length > 2)) assert.ok(!out.includes(word), `${word} in ${out}`);
  }
  return out;
};

test('a middle initial of two Latin letters does not leave the surname', () => {
  hides('Tenant: Aigerim Zh. Sadykova, IIN 920304450678, email aigerim.s@example.com.', 'Aigerim Zh. Sadykova', '920304450678');
  hides('Signed by Nurlan Sh. Abenov and Yerlan Kh. Bekov.', 'Nurlan Abenov', 'Yerlan Bekov');
  hides('The Lender, Dinara Ch. Ospanova, agrees to the terms.', 'Dinara Ospanova');
  hides('Zhuldyz Kh. Nurlanova will pay the rent.', 'Zhuldyz Nurlanova');
  hides('Sadykova Zh. A. signed the act.', 'Sadykova');
});

test('first name, initial and surname in Cyrillic are hidden as one name', () => {
  const out = hides('Арендатор: Иван Ж. Петров оплачивает аренду.', 'Иван Петров');
  assert.match(out, /^Арендатор: \[ИМЯ_1\] оплачивает аренду\.$/);
  hides('Жалға алушы Асқар Б. Нұрланов төлейді.', 'Асқар Нұрланов');
});

test('one initial before a surname is hidden, the role stays', () => {
  assert.equal(redact('Стороны: Арендатор А. Петров.').text, 'Стороны: Арендатор [ИМЯ_1].');
  assert.equal(redact('Арендатор ________ А. Петров').text, 'Арендатор ________ [ИМЯ_1]');
  hides('Т. Иванова подписала акт.', 'Иванова');
});

test('abbreviations that look like initials stay', () => {
  assert.equal(redact('Договор Ст. Кодекса применяется.').text, 'Договор Ст. Кодекса применяется.');
  assert.equal(redact('В. Договор вступает в силу.').text, 'В. Договор вступает в силу.');
  assert.equal(redact('See Ch. 5 of the Civil Code and Art. 9.').text, 'See Ch. 5 of the Civil Code and Art. 9.');
  assert.equal(redact('Tenant: John Smith. Ch. 3 of the lease applies.').text, 'Tenant: [ИМЯ_1]. Ch. 3 of the lease applies.');
});

test('a lettered heading is no name with an initial', () => {
  for (const text of ['Clause B. Termination requires notice.', 'Section C. Deposit is returned.', 'Version A. Payment is due in May.', 'Annex D. Inventory of the apartment.']) {
    assert.equal(redact(text).text, text);
  }
  assert.ok(!redact('Landlord J. Smith signed the agreement.').text.includes('Smith'));
});
