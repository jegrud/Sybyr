// Reads the text of a .docx file inside the browser. A .docx is a ZIP archive
// with the text in word/document.xml, so no library and no upload is needed.

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const MAX_COMMENT_BYTES = 65_535;
export const MAX_DOCX_BYTES = 20_000_000;
const MAX_XML_BYTES = 20_000_000;
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function findEntry(view, name) {
  const floor = Math.max(0, view.byteLength - 22 - MAX_COMMENT_BYTES);
  let end = view.byteLength - 22;
  // Match both signature and comment length so embedded binary data cannot fool the scan.
  while (
    end >= floor &&
    !(view.getUint32(end, true) === END_OF_DIRECTORY && end + 22 + view.getUint16(end + 20, true) === view.byteLength)
  ) {
    end -= 1;
  }
  if (end < floor) throw new Error('Not a ZIP archive');
  let offset = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== DIRECTORY_ENTRY) break;
    const nameLength = view.getUint16(offset + 28, true);
    if (offset + 46 + nameLength > view.byteLength) break;
    const bytes = new Uint8Array(view.buffer, view.byteOffset + offset + 46, nameLength);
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
async function readLimited(stream, limit = MAX_XML_BYTES) {
  const chunks = [];
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks).text();
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('The file is too large');
    }
    chunks.push(value);
  }
}

export async function extractDocxXml(buffer, { maxXmlBytes = MAX_XML_BYTES } = {}) {
  const view = new DataView(buffer);
  const { method, size, header } = findEntry(view, 'word/document.xml');
  if (header + 30 > view.byteLength || view.getUint32(header, true) !== LOCAL_HEADER) {
    throw new Error('Damaged ZIP archive');
  }
  const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
  if (start + size > view.byteLength) throw new Error('Damaged ZIP archive');
  if (method !== 0 && method !== 8) throw new Error('Unknown compression');
  const packed = new Blob([new Uint8Array(view.buffer, view.byteOffset + start, size)]).stream();
  return readLimited(
    method === 8 ? packed.pipeThrough(new DecompressionStream('deflate-raw')) : packed,
    maxXmlBytes,
  );
}

// Word duplicates shapes/textboxes inside mc:Fallback for legacy readers.
function inFallback(node) {
  for (let current = node.parentNode; current; current = current.parentNode) {
    if (current.localName === 'Fallback') return true;
  }
  return false;
}

// Walks one paragraph without descending into nested paragraphs (e.g. textboxes),
// which are visited on their own and would otherwise be duplicated.
function paragraphText(node, root) {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType !== 1) continue;
    if (child.localName === 'Fallback') continue;
    if (child.namespaceURI === WORD) {
      if (child.localName === 'p' && child !== root) continue;
      if (child.localName === 't') {
        text += child.textContent;
        continue;
      }
      if (child.localName === 'tab') {
        text += '\t';
        continue;
      }
      if (child.localName === 'br' || child.localName === 'cr') {
        text += '\n';
        continue;
      }
    }
    text += paragraphText(child, root);
  }
  return text;
}

export function extractDocumentText(parsed) {
  if (parsed.getElementsByTagName('parsererror').length > 0) throw new Error('Damaged document');
  const paragraphs = [...parsed.getElementsByTagNameNS(WORD, 'p')]
    .filter((paragraph) => !inFallback(paragraph))
    .map((paragraph) => paragraphText(paragraph, paragraph));
  const text = paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) {
    const hasImages =
      parsed.getElementsByTagNameNS(WORD, 'drawing').length > 0 ||
      parsed.getElementsByTagNameNS(WORD, 'pict').length > 0;
    if (hasImages) throw Object.assign(new Error('Scan'), { code: 'scan' });
    throw new Error('No text in this file');
  }
  return text;
}

// `parseXml` is only for tests in Node, which has no DOMParser.
export async function readDocx(
  file,
  { parseXml = (xml) => new DOMParser().parseFromString(xml, 'application/xml') } = {},
) {
  if (file.size > MAX_DOCX_BYTES) throw new Error('The file is too large');
  const xml = await extractDocxXml(await file.arrayBuffer());
  return extractDocumentText(parseXml(xml));
}
