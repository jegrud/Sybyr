# Task 1: open PDF contracts in the browser

**Branch:** `pdf` · **Why:** most people receive their contract as a PDF, and today the page opens only .docx and .txt.

## Result

A customer picks a `.pdf` file with a text layer, and its text appears in the contract field, ready for hiding personal data. The file is read entirely in the browser and is never uploaded.

## Requirements

- New file `public/pdf.js` exporting `async function readPdf(file)`, which returns plain text. Use `public/docx.js` as the model for the interface.
- Use `pdfjs-dist`, exact version, installed from npm and served by our own server. No CDN.
- Keep the reading order and the line breaks between clauses. Words must not stick together or fall apart into letters. Kazakh letters (ә ғ қ ң ө ұ ү һ і) must survive.
- A scan has no text layer. Detect that and show a separate, clear message in all three languages: this is a scan, please paste the text by hand. Do not add OCR.
- Password-protected, damaged and oversized files end in a clear message, not in a frozen page. Set a sensible limit on pages.
- Load `pdfjs-dist` only when a PDF is opened (dynamic `import()`), so the first page load stays small.

## Files you may change

- `public/pdf.js` (new)
- `public/app.js`: only `readFile` and the imports
- `public/index.html`: only the `accept` attribute of the file input
- `public/i18n.js`: the file button, the file error, and the new scan message
- `src/server/folders.js`: only the entry for the PDF library
- `src/server/app.js`: only `TYPES`, and `worker-src 'self'` in the policy if the PDF worker needs it. Nothing else in the policy may change. If the library asks for `unsafe-eval`, turn that feature off in the library instead.
- `package.json`, `package-lock.json`
- `samples/` and `test/`

## Check before the pull request

1. `npm test` passes, with new tests for a normal PDF, a Kazakh PDF, a scan, and a damaged file. Make the PDF files yourself with invented data.
2. In `npm run dev`, open each of these files by hand, also at phone width.
3. The browser console is empty, and the network tab shows no request to another site.
4. The text of `samples/rental-ru.txt`, saved as a PDF and opened again, still has all 8 personal values hidden.
