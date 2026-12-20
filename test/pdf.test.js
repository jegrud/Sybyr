import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import {
  fixKazakhLetters,
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  PdfError,
  pageText,
  readPdf,
} from '../public/pdf.js';
import { TEXTS } from '../public/i18n.js';
import { createApp } from '../src/server/app.js';
import { folders } from '../src/server/folders.js';
import { redact } from '../src/shared/redact.js';

// The very file that the server gives to browsers. Node 22 is as old as a Chrome
// from 2024, so a build that needs a newer browser fails here.
const library = await import(new URL('pdf.min.mjs', folders['/vendor/pdfjs/']));

// The PDFs are made by test/fixtures/pdf/make-pdfs.js. All data in them is invented.
const fixture = (name) => new URL(`./fixtures/pdf/${name}`, import.meta.url);
const open = (url, name = 'contract.pdf') => new File([readFileSync(url)], name, { type: 'application/pdf' });
const read = (url) => readPdf(open(url), { library });

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => error instanceof PdfError && error.code === code);
}

test('a Russian PDF keeps its clauses on separate lines and joins wrapped lines', async () => {
  const text = await read(fixture('services-ru.pdf'));
  const lines = text.split('\n');
  assert.equal(lines[0], 'ДОГОВОР ОКАЗАНИЯ УСЛУГ № 7/26');
  // Each clause is one line, in the order of the document, over both pages.
  const clauses = lines.filter((line) => /^\d+\.\d+\. /.test(line)).map((line) => line.split(' ')[0]);
  assert.deepEqual(clauses, [
    '1.1.', '1.2.', '2.1.', '2.2.', '3.1.', '3.2.',
    ...Array.from({ length: 14 }, (_, i) => `4.${i + 1}.`),
  ]);
  assert.ok(lines.includes('1.2. Срок оказания услуг составляет 6 месяцев с даты подписания договора. ' +
    'По истечении срока договор продлевается автоматически на тот же срок, если ни одна из сторон не заявит о его прекращении.'));
  // Wrapped in the PDF, and still whole here: words neither stick together nor fall apart.
  assert.match(text, /на счёт KZ86 1250 0000 1234 5678\./);
  assert.match(text, /Товарищество с ограниченной ответственностью «Дала Сервис», БСН 210440012345, в лице/);
  assert.doesNotMatch(text, /\p{L}{25,}/u, 'words stuck together');
  assert.doesNotMatch(text, /(?:^|\s)(?:\p{L} ){4,}/mu, 'a word fell apart into letters');
});

test('the personal data of a PDF is found as in typed text', async () => {
  const { entries } = redact(await read(fixture('services-ru.pdf')));
  const values = entries.map((entry) => entry.value);
  for (const value of [
    'Ахметова Нурлана Ериковича',
    'Петрова Анна Викторовна',
    '880315400789',
    'пр. Республики, д. 42, кв. 7',
    'KZ86 1250 0000 1234 5678',
    '+7 (712) 345-67-89',
  ]) {
    assert.ok(values.includes(value), `not hidden: ${value}`);
  }
});

test('Kazakh letters survive, also where the font names the Latin "ə"', async () => {
  const text = await read(fixture('loan-kk.pdf'));
  for (const letter of 'әғқңөұүһіӘҒҚҢӨҰҮҺІ') assert.ok(text.includes(letter), `lost: ${letter}`);
  assert.doesNotMatch(text, /[əƏ]/, 'Latin schwa left in Kazakh text');
  assert.match(text, /Сұлтанбекова Гүлнәр Әлібекқызы, ЖСН 910523400111/);
  assert.match(text, /гауһар сақина/);
  assert.match(text, /Қолдар: Сұлтанбекова Г\.Ә\. \/ Оспанов Е\.М\./);

  const values = redact(text).entries.map((entry) => entry.value);
  for (const value of ['Сұлтанбекова Гүлнәр Әлібекқызы', 'Оспанов Ерғали Мұратұлы', '910523400111', '950807300222']) {
    assert.ok(values.includes(value), `not hidden: ${value}`);
  }
});

test('the rental sample saved as PDF reads back as the same text, with all 8 values hidden', async () => {
  const original = readFileSync(new URL('../samples/rental-ru.txt', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
  const text = await read(new URL('../samples/rental-ru.pdf', import.meta.url));
  assert.equal(text, original);
  const { entries } = redact(text);
  assert.equal(entries.length, 8);
  assert.deepEqual(entries, redact(original).entries);
});

test('a scan without a text layer gets its own message', async () => {
  await rejectsWith(read(fixture('scan.pdf')), 'scan');
});

test('a damaged file ends in a clear error', async () => {
  await rejectsWith(read(fixture('damaged.pdf')), 'damaged');
  await rejectsWith(readPdf(new File(['not a PDF at all'], 'fake.pdf'), { library }), 'damaged');
  await rejectsWith(readPdf(new File([], 'empty.pdf'), { library }), 'damaged');
});

test('a password-protected file ends in a clear error', async () => {
  await rejectsWith(read(fixture('password.pdf')), 'password');
});

test('oversized files are refused before and after opening', async () => {
  const huge = { size: MAX_PDF_BYTES + 1, arrayBuffer: () => assert.fail('a huge file must not be read') };
  await rejectsWith(readPdf(huge, { library }), 'too_large');

  // The real document with its page count raised over the limit.
  const manyPages = {
    getDocument(options) {
      const task = library.getDocument(options);
      const promise = task.promise.then((pdf) => Object.create(pdf, { numPages: { value: MAX_PDF_PAGES + 1 } }));
      return { promise, destroy: () => task.destroy() };
    },
  };
  await rejectsWith(readPdf(open(fixture('loan-kk.pdf')), { library: manyPages }), 'too_large');
});

// Synthetic text items, shaped like the ones pdf.js returns.
const item = (str, x, y, { width = str.length * 6, size = 12, eol = false } = {}) => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
  height: size,
  hasEOL: eol,
});

test('letters placed one by one form words, and a gap without a space is a space', () => {
  const letters = [...'Договор'].map((letter, i) => item(letter, 50 + i * 6, 700));
  const apart = [item('аренды', 50 + 7 * 6 + 5, 700), item('квартиры', 50 + 13 * 6 + 10, 700)];
  assert.equal(pageText([...letters, ...apart]), 'Договор аренды квартиры');
});

test('lines are split by position when the PDF does not mark their ends', () => {
  const page = [
    item('1. Предмет договора', 50, 700),
    item('1.1. Арендодатель передаёт квартиру.', 50, 683),
    item('2. Оплата', 50, 650),
  ];
  assert.equal(pageText(page), '1. Предмет договора\n1.1. Арендодатель передаёт квартиру.\n\n2. Оплата');
});

test('a hyphen at the end of a wrapped line keeps the word whole', () => {
  const page = [
    item('Квартира находится в городе Нур-', 50, 700, { width: 450, eol: true }),
    item('Султан, улица вымышлена.', 50, 683, { width: 150, eol: true }),
    item('Срок аренды двенадцать месяцев от даты подписания договора сторонами', 50, 666, { width: 452 }),
  ];
  assert.equal(
    pageText(page),
    'Квартира находится в городе Нур-Султан, улица вымышлена.\nСрок аренды двенадцать месяцев от даты подписания договора сторонами',
  );
});

test('the page offers PDF files and explains every failure in three languages', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /accept="\.pdf,\.docx,\.txt,image\/\*"/, 'a photo can be chosen too, and gets advice');
  for (const language of ['ru', 'kk', 'en']) {
    assert.match(TEXTS[language].openFile, /\.pdf/);
    assert.ok(TEXTS[language].errorScan.length > 20);
    assert.ok(TEXTS[language].errorFile.includes(String(MAX_PDF_PAGES)), `${language}: page limit`);
  }
});

test('pdf.js comes from our own server and only when a PDF is opened', () => {
  const pdfjs = readdirSync(folders['/vendor/pdfjs/']);
  assert.ok(pdfjs.includes('pdf.min.mjs') && pdfjs.includes('pdf.worker.min.mjs'));
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).dependencies['pdfjs-dist'];
  assert.match(version, /^\d+\.\d+\.\d+$/, 'exact version');

  const reader = readFileSync(new URL('../public/pdf.js', import.meta.url), 'utf8');
  assert.doesNotMatch(reader, /^import /m, 'pdf.js must not be imported when the page loads');
  assert.match(reader, /import\(LIBRARY\)/);
  assert.doesNotMatch(reader, /https?:\/\//, 'nothing from other sites');
});

test('the server sends pdf.js and its worker, and the policy allows only our own worker', async (t) => {
  const app = createApp({ store: {}, wallet: {}, price: {}, network: 'test', folders });
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
    const response = await fetch(`${base}/vendor/pdfjs/${name}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
    const policy = response.headers.get('content-security-policy');
    assert.match(policy, /worker-src 'self';/);
    assert.match(policy, /script-src 'self';/);
    assert.doesNotMatch(policy, /unsafe|wasm|blob:|data: .*script/);
    await response.arrayBuffer();
  }
});

test('look-alike Latin letters are corrected only inside Cyrillic words', () => {
  assert.equal(fixKazakhLetters('ИВАHОВ Иван, жиһаз, гаyhар'), 'ИВАНОВ Иван, жиһаз, гаyһар');
  assert.equal(fixKazakhLetters('Глава II, раздел I, HSBC, hotel'), 'Глава II, раздел I, HSBC, hotel');
});
