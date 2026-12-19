// Reads the text of a PDF inside the browser with pdf.js, which our own server
// serves from node_modules. The file is never uploaded.
//
// pdf.js is about 1.7 MB, so it is imported only when a PDF is opened: the
// first page load stays small. It works in a Web Worker, so a heavy file cannot
// freeze the page, and a timeout stops a file that never finishes.

const LIBRARY = new URL('./vendor/pdfjs/pdf.min.mjs', import.meta.url).href;
const WORKER = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

export const MAX_PDF_BYTES = 20_000_000;
export const MAX_PDF_PAGES = 100;
const TIMEOUT_MS = 60_000;
// Fewer letters and digits than this per page means there is no text layer:
// a scan, maybe with a page number or a stamp that has text.
const MIN_CHARS_PER_PAGE = 20;
// A line that starts like "1.", "2.3." or "4.1 " opens a new clause.
const CLAUSE = /^(?:\d{1,3}\.)+\d{0,3}\s|^[•▪–—-]\s/;

// `code` says what to tell the customer: scan, password, too_large, damaged.
export class PdfError extends Error {
  constructor(code) {
    super(`PDF: ${code}`);
    this.name = 'PdfError';
    this.code = code;
  }
}

let library = null;
function loadLibrary() {
  library ??= import(LIBRARY).then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = WORKER;
    return pdfjs;
  });
  // A failed download is not remembered, so the next try loads it again.
  library.catch(() => {
    library = null;
  });
  return library;
}

// Fonts often share one glyph between a Latin and a Kazakh letter, and the PDF
// then names the Latin one: "ə" (U+0259) instead of "ә" (U+04D9). It looks the
// same, but searching for names and the AI see a different word. "ə" is
// changed everywhere in a Cyrillic document, as in the initial "Г.Ə.": Russian
// and Kazakh never use the Latin one. i, I, h and H are changed only inside a
// word with Cyrillic letters, because "раздел I" is a Latin numeral. A capital
// H is the Cyrillic Н: the capital Һ has another shape.
const LOOKALIKES = { ə: 'ә', Ə: 'Ә', i: 'і', I: 'І', h: 'һ', H: 'Н' };
export function fixKazakhLetters(text) {
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (cyrillic <= latin) return text;
  return text.replace(/\p{L}+/gu, (word) =>
    word.replace(/\p{Script=Cyrillic}/u.test(word) ? /[əƏiIhH]/g : /[əƏ]/g, (letter) => LOOKALIKES[letter]),
  );
}

// Text items of one page, in the order of the PDF, become lines with their
// position. pdf.js marks line ends with `hasEOL` and usually adds spaces itself.
function linesOf(items) {
  const lines = [];
  let line = null;
  const finish = () => {
    if (line && line.text.trim()) lines.push(line);
    line = null;
  };
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    if (item.str !== '') {
      const [a, b, c, d, x, y] = item.transform;
      const size = Math.hypot(c, d) || Math.hypot(a, b) || item.height || 10;
      if (line && Math.abs(y - line.y) > line.size * 0.5) finish();
      if (!line) line = { text: '', y, size, right: x, end: x, firstWord: null };
      // A gap with no space in the PDF is still a space between two words.
      const gap = x - line.end;
      if (line.text && gap > size * 0.2 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) {
        line.text += ' ';
      }
      line.text += item.str;
      line.end = x + item.width;
      if (item.str.trim()) {
        line.right = Math.max(line.right, line.end);
        if (line.firstWord === null) {
          const word = /^\s*\S+/.exec(item.str)[0];
          line.firstWord = (item.width * word.length) / item.str.length;
        }
      }
    }
    if (item.hasEOL) finish();
  }
  finish();
  return lines;
}

function lowerQuartile(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 4)];
}

// Joins the lines of one page. A clause or paragraph starts on a new line; a
// line that only wrapped because the page ended is joined with a space, so a
// name or an account number split over two lines can still be found and hidden.
export function pageText(items) {
  const lines = linesOf(items);
  if (lines.length === 0) return '';
  const steps = lines.slice(1).map((line, i) => lines[i].y - line.y).filter((step) => step > 0);
  const step = steps.length > 0 ? lowerQuartile(steps) : lines[0].size * 1.2;
  const right = Math.max(...lines.map((line) => line.right));

  let text = lines[0].text.trim();
  for (let i = 1; i < lines.length; i += 1) {
    const previous = lines[i - 1];
    const line = lines[i];
    const next = line.text.trim();
    const gap = previous.y - line.y;
    const wouldFit = previous.right + previous.size * 0.3 + line.firstWord < right - previous.size * 0.5;
    if (gap > step * 1.8) text += `\n\n${next}`;
    else if (gap <= 0 || gap > step * 1.25 || CLAUSE.test(next) || wouldFit) text += `\n${next}`;
    else if (/\u00ad$/.test(text)) text = text.slice(0, -1) + next;
    else if (/\p{L}-$/u.test(text)) text += next;
    else text += ` ${next}`;
  }
  return text;
}

function countChars(text) {
  return text.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
}

// Returns the plain text of a PDF, or throws a PdfError. `library` is only for
// tests in Node, which load pdf.js from node_modules.
export async function readPdf(file, { library: pdfjs = null } = {}) {
  if (file.size > MAX_PDF_BYTES) throw new PdfError('too_large');
  pdfjs ??= await loadLibrary();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // Our Content-Security-Policy forbids eval and WebAssembly. Text needs neither.
    isEvalSupported: false,
    useWasm: false,
    disableFontFace: true,
    disableWorkerRendering: true,
    verbosity: 0,
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    task.destroy();
  }, TIMEOUT_MS);

  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES) throw new PdfError('too_large');
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      pages.push(pageText((await page.getTextContent()).items));
      page.cleanup();
    }
    const text = fixKazakhLetters(pages.join('\n').normalize('NFC'))
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (countChars(text) < MIN_CHARS_PER_PAGE * pdf.numPages) throw new PdfError('scan');
    return text;
  } catch (error) {
    if (error instanceof PdfError) throw error;
    if (timedOut) throw new PdfError('too_large');
    if (error?.name === 'PasswordException') throw new PdfError('password');
    throw new PdfError('damaged');
  } finally {
    clearTimeout(timer);
    await task.destroy();
  }
}
