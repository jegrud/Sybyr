// Folders the server may show to a browser, by URL prefix. Nothing else is.

const folder = (path) => new URL(`../../${path}/`, import.meta.url);

export const folders = {
  '/': folder('public'),
  '/shared/': folder('src/shared'),
  '/samples/': folder('samples'),
  '/vendor/': folder('node_modules/qrcode-generator/dist'),
  '/vendor/pdfjs/': folder('node_modules/pdfjs-dist/build'),
};
