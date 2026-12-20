// Folders the server may show to a browser, by URL prefix. Nothing else is.

const folder = (path) => new URL(`../../${path}/`, import.meta.url);

export const folders = {
  '/': folder('public'),
  '/fonts/': folder('public/fonts'),
  '/shared/': folder('src/shared'),
  '/samples/': folder('samples'),
  '/vendor/': folder('node_modules/qrcode-generator/dist'),
  // The legacy build: the other one needs functions that browsers got only
  // recently, and does not even load in older ones.
  '/vendor/pdfjs/': folder('node_modules/pdfjs-dist/legacy/build'),
};
