// Makes the PDF files for test/pdf.test.js and samples/rental-ru.pdf.
// Every name, number and address in them is invented.
//
//   node test/fixtures/pdf/make-pdfs.js [path to Edge or Chrome]
//
// Text PDFs and the scan are printed by a headless Edge or Chrome, so they look
// like files people really get. The password-protected file is written by hand
// below, because no browser can encrypt a PDF. The files are committed: run this
// only to change them.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = new URL('./', import.meta.url);
const SAMPLES = new URL('../../../samples/', import.meta.url);

const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
];
const browser = process.argv[2] ?? BROWSERS.find((path) => existsSync(path));
if (!browser) throw new Error('Pass the path to Edge or Chrome');

// The browser gets an ASCII temporary path: some builds mangle other paths.
const work = mkdtempSync(join(tmpdir(), 'sybyr-pdf-'));

const escapeHtml = (text) =>
  text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

function page(body, { pre = false } = {}) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 20mm; }
    body { font: 12pt/1.4 Arial, sans-serif; margin: 0; }
    h1 { font-size: 14pt; text-align: center; }
    p { margin: 0 0 6pt; text-align: justify; }
    pre { font: inherit; white-space: pre-wrap; margin: 0; }
  </style></head><body>${pre ? `<pre>${escapeHtml(body)}</pre>` : body}</body></html>`;
}

function printPdf(html, name) {
  const source = join(work, `${name}.html`);
  const target = join(work, `${name}.pdf`);
  writeFileSync(source, html);
  execFileSync(browser, [
    '--headless',
    '--disable-gpu',
    '--no-pdf-header-footer',
    `--print-to-pdf=${target}`,
    pathToFileURL(source).href,
  ]);
  return target;
}

function screenshot(html, name) {
  const source = join(work, `${name}.html`);
  const target = join(work, `${name}.png`);
  writeFileSync(source, html);
  execFileSync(browser, [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--window-size=1240,1754',
    `--screenshot=${target}`,
    pathToFileURL(source).href,
  ]);
  return target;
}

const paragraphs = (lines) => lines.map((line) => (line.startsWith('# ') ? `<h1>${escapeHtml(line.slice(2))}</h1>` : `<p>${escapeHtml(line)}</p>`)).join('\n');

// Long clauses that wrap, so line joining is tested, and two pages.
const SERVICES_RU = [
  '# ДОГОВОР ОКАЗАНИЯ УСЛУГ № 7/26',
  'г. Астана, 3 ноября 2026 года. Вымышленный образец: все имена, номера и адреса придуманы.',
  'Товарищество с ограниченной ответственностью «Дала Сервис», БСН 210440012345, в лице директора Ахметова Нурлана Ериковича, действующего на основании Устава, именуемое «Исполнитель», и Петрова Анна Викторовна, ИИН 880315400789, проживающая по адресу: пр. Республики, д. 42, кв. 7, именуемая «Заказчик», заключили настоящий договор о нижеследующем.',
  '1. Предмет договора',
  '1.1. Исполнитель обязуется по заданию Заказчика оказать услуги по уборке жилого помещения площадью 64 квадратных метра один раз в неделю, а Заказчик обязуется принять и оплатить эти услуги в порядке и сроки, предусмотренные настоящим договором.',
  '1.2. Срок оказания услуг составляет 6 месяцев с даты подписания договора. По истечении срока договор продлевается автоматически на тот же срок, если ни одна из сторон не заявит о его прекращении.',
  '2. Стоимость и порядок оплаты',
  '2.1. Стоимость услуг составляет 45 000 тенге в месяц. Оплата производится авансом не позднее 25 числа месяца, предшествующего месяцу оказания услуг, на счёт KZ86 1250 0000 1234 5678.',
  '2.2. Исполнитель вправе в одностороннем порядке увеличить стоимость услуг не более чем на 15% в год, уведомив Заказчика по телефону +7 (712) 345-67-89 не менее чем за 30 календарных дней.',
  '3. Ответственность сторон',
  '3.1. За каждый день просрочки оплаты Заказчик уплачивает неустойку в размере 1% от суммы задолженности, но не более 10% от стоимости услуг за месяц.',
  '3.2. Исполнитель не несёт ответственности за повреждение имущества Заказчика, если такое повреждение произошло вследствие скрытых дефектов этого имущества.',
  ...Array.from({ length: 14 }, (_, i) => `4.${i + 1}. Стороны обязуются соблюдать конфиденциальность сведений, полученных при исполнении настоящего договора, в течение срока его действия и трёх лет после его прекращения, за исключением случаев, предусмотренных законодательством.`),
  '5. Подписи сторон',
  'Исполнитель: Ахметов Н.Е. Заказчик: Петрова А.В.',
];

// All Kazakh letters: ә ғ қ ң ө ұ ү һ і, upper and lower case.
const LOAN_KK = [
  '# ҚАРЫЗ ШАРТЫ № 12',
  'Қарағанды қаласы, 2026 жылғы 14 қазан. Ойдан шығарылған үлгі: барлық аттар, нөмірлер мен мекенжайлар ойдан алынған.',
  'Бұдан әрі «Қарыз беруші» деп аталатын Сұлтанбекова Гүлнәр Әлібекқызы, ЖСН 910523400111, және бұдан әрі «Қарыз алушы» деп аталатын Оспанов Ерғали Мұратұлы, ЖСН 950807300222, төмендегілер туралы осы шартты жасасты.',
  '1. Шарттың мәні',
  '1.1. Қарыз беруші Қарыз алушыға 1 500 000 (бір миллион бес жүз мың) теңге мөлшерінде қарыз береді, ал Қарыз алушы оны 2027 жылғы 14 қазанға дейін қайтаруға міндеттенеді.',
  '1.2. Қарыз үшін сыйақы жылдық 12% құрайды. Өңделген төлем кестесі осы шарттың ажырамас бөлігі болып табылады.',
  '2. Тараптардың жауапкершілігі',
  '2.1. Қарызды қайтару мерзімі өткен әрбір күн үшін Қарыз алушы қайтарылмаған соманың 0,5% мөлшерінде өсімпұл төлейді.',
  '2.2. Кепіл ретінде гауһар сақина беріледі. Һ, Ү, Ұ, Қ, Ғ, Ң, Ө, Ә, І бас әріптері де дұрыс оқылуы тиіс.',
  'Байланыс: Абай даңғылы, 15 үй, 8 пәтер, тел. 8 701 555 12 34.',
  'Қолдар: Сұлтанбекова Г.Ә. / Оспанов Е.М.',
];

const SCAN_TEXT = [
  '# ДОГОВОР ПОДРЯДА № 3',
  'Отсканированная страница: в этом файле есть только картинка, текстового слоя нет.',
  'Сидоров Олег Игоревич, именуемый «Заказчик», и Жумабаев Ерлан Сапарович, именуемый «Подрядчик», заключили договор о ремонте кухни.',
];

// ---- the password-protected file: PDF 1.4 with 40-bit RC4 (standard security, revision 2) ----

const PADDING = Buffer.from(
  '28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a',
  'hex',
);
const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();

function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n += 1) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

const pad = (password) => Buffer.concat([Buffer.from(password, 'latin1'), PADDING]).subarray(0, 32);

function encryptedPdf(userPassword, ownerPassword, text) {
  const id = md5(Buffer.from('sybyr invented test file'));
  const permissions = -4; // everything allowed
  const p = Buffer.alloc(4);
  p.writeInt32LE(permissions);
  const owner = rc4(md5(pad(ownerPassword)).subarray(0, 5), pad(userPassword));
  const key = md5(pad(userPassword), owner, p, id).subarray(0, 5);
  const user = rc4(key, PADDING);
  const objectKey = (number) =>
    md5(key, Buffer.from([number & 255, (number >> 8) & 255, (number >> 16) & 255, 0, 0])).subarray(0, 10);

  const content = Buffer.from(`BT /F1 14 Tf 72 750 Td (${text}) Tj ET`, 'latin1');
  const stream = rc4(objectKey(4), content);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    Buffer.concat([Buffer.from(`<< /Length ${stream.length} >>\nstream\n`), stream, Buffer.from('\nendstream')]),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Filter /Standard /V 1 /R 2 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> /P ${permissions} >>`,
  ];
  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  let length = parts[0].length;
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(body), Buffer.from('\nendobj\n')]);
    offsets.push(length);
    parts.push(chunk);
    length += chunk.length;
  });
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}` +
        `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 6 0 R /ID [<${id.toString('hex')}> <${id.toString('hex')}>] >>\n` +
        `startxref\n${length}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

try {
  const rental = readFileSync(new URL('rental-ru.txt', SAMPLES), 'utf8');
  copyFileSync(printPdf(page(rental, { pre: true }), 'rental'), new URL('rental-ru.pdf', SAMPLES));
  copyFileSync(printPdf(page(paragraphs(SERVICES_RU)), 'services'), new URL('services-ru.pdf', HERE));
  copyFileSync(printPdf(page(paragraphs(LOAN_KK)), 'loan'), new URL('loan-kk.pdf', HERE));

  const picture = screenshot(page(`<div style="padding:60px">${paragraphs(SCAN_TEXT)}</div>`), 'scan-picture');
  const scanPage = `<!DOCTYPE html><html><head><style>@page{size:A4;margin:0}body{margin:0}</style></head>` +
    `<body><img src="${pathToFileURL(picture).href}" style="width:210mm;display:block"></body></html>`;
  copyFileSync(printPdf(scanPage, 'scan'), new URL('scan.pdf', HERE));

  // Cut in the middle and with the cross-reference table gone, as after a broken download.
  const whole = readFileSync(new URL('services-ru.pdf', HERE));
  writeFileSync(new URL('damaged.pdf', HERE), Buffer.concat([whole.subarray(0, 400), Buffer.alloc(2000, 0)]));

  writeFileSync(new URL('password.pdf', HERE), encryptedPdf('sybyr-test', 'sybyr-owner', 'Invented contract behind a password'));
  console.log(`Written to ${fileURLToPath(HERE)} and ${fileURLToPath(SAMPLES)}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
