// Reads the text of a .docx file inside the browser. A .docx is a ZIP archive
// with the text in word/document.xml, so no library and no upload is needed.

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const MAX_XML_BYTES = 20_000_000;
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function findEntry(view, name) {
  let end = view.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== END_OF_DIRECTORY) end -= 1;
  if (end < 0) throw new Error('Not a ZIP archive');
  let offset = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (view.getUint32(offset, true) !== DIRECTORY_ENTRY) break;
    const nameLength = view.getUint16(offset + 28, true);
    const bytes = new Uint8Array(view.buffer, offset + 46, nameLength);
    if (new TextDecoder().decode(bytes) === name) {
      return {
        method: view.getUint16(offset + 10, true),
        size: view.getUint32(offset + 20, true),
        header: view.getUint32(offset + 42, true),
      };
    }
    offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
  }
  throw new Error('No text in this file');
}

// Stops early, so a small file cannot unpack into gigabytes.
async function readLimited(stream) {
  const chunks = [];
  let size = 0;
  for (const reader = stream.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks).text();
    size += value.length;
    if (size > MAX_XML_BYTES) throw new Error('The file is too large');
    chunks.push(value);
  }
}

export async function readDocx(file) {
  const view = new DataView(await file.arrayBuffer());
  const { method, size, header } = findEntry(view, 'word/document.xml');
  const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
  const packed = new Blob([new Uint8Array(view.buffer, start, size)]).stream();
  if (method !== 0 && method !== 8) throw new Error('Unknown compression');
  const xml = await readLimited(
    method === 8 ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed,
  );

  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  const paragraphs = [...parsed.getElementsByTagNameNS(WORD, 'p')].map((paragraph) =>
    [...paragraph.getElementsByTagNameNS(WORD, '*')]
      .map((node) => {
        if (node.localName === 't') return node.textContent;
        if (node.localName === 'tab') return '\t';
        return node.localName === 'br' ? '\n' : '';
      })
      .join(''),
  );
  return paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
