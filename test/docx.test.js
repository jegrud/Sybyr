import assert from 'node:assert/strict';
import { test } from 'node:test';

import { extractDocumentText, extractDocxXml, MAX_DOCX_BYTES, readDocx } from '../public/docx.js';

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const encoder = new TextEncoder();

async function deflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Builds a minimal valid ZIP archive with stored (0) or deflate-raw (8) entries.
async function makeZip(entries, { comment = '' } = {}) {
  const localParts = [];
  const directoryParts = [];
  let offset = 0;
  for (const { name, data, method = 8 } of entries) {
    const nameBytes = encoder.encode(name);
    const raw = typeof data === 'string' ? encoder.encode(data) : data;
    const packed = method === 8 ? await deflateRaw(raw) : raw;

    const local = new Uint8Array(30 + nameBytes.length + packed.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, packed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(packed, 30 + nameBytes.length);
    localParts.push(local);

    const dir = new Uint8Array(46 + nameBytes.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(10, method, true);
    dv.setUint32(20, packed.length, true);
    dv.setUint32(24, raw.length, true);
    dv.setUint16(28, nameBytes.length, true);
    dv.setUint32(42, offset, true);
    dir.set(nameBytes, 46);
    directoryParts.push(dir);
    offset += local.length;
  }

  const dirSize = directoryParts.reduce((sum, part) => sum + part.length, 0);
  const commentBytes = encoder.encode(comment);
  const eocd = new Uint8Array(22 + commentBytes.length);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, commentBytes.length, true);
  eocd.set(commentBytes, 22);

  const total = offset + dirSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...directoryParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out.buffer;
}

// Small XML node builder for testing extractDocumentText without a browser DOMParser.
function xmlNode(localName, { ns = WORD, text = '', children = [] } = {}) {
  const node = {
    nodeType: 1,
    localName,
    namespaceURI: ns,
    textContent: text,
    childNodes: [],
    parentNode: null,
    getElementsByTagName(name) {
      const found = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.localName === name) found.push(c);
          walk(c);
        }
      };
      walk(this);
      return found;
    },
    getElementsByTagNameNS(targetNs, name) {
      const found = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.namespaceURI === targetNs && (name === '*' || c.localName === name)) found.push(c);
          walk(c);
        }
      };
      walk(this);
      return found;
    },
  };
  for (const child of children) {
    child.parentNode = node;
    node.childNodes.push(child);
  }
  return node;
}

test('unpacks stored and deflated word/document.xml, also with ZIP comments and fake EOCD bytes', async () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>Договор аренды № 15 — ӘҒҚҢӨҰҮҺІ</w:t></w:r></w:p></w:body></w:document>';
  // Embedded thumbnail containing the exact bytes of the ZIP EOCD signature (50 4b 05 06).
  const decoy = new Uint8Array([0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0xff, 0xff]);
  for (const method of [0, 8]) {
    const zip = await makeZip(
      [
        { name: 'word/document.xml', data: xml, method },
        { name: 'docProps/thumbnail.bin', data: decoy, method: 0 },
      ],
      { comment: 'Made by Word' },
    );
    assert.equal(await extractDocxXml(zip), xml, `method ${method}`);
  }
});

test('refuses non-ZIP, damaged ZIP, missing document.xml, oversized files and ZIP bombs', async () => {
  await assert.rejects(extractDocxXml(encoder.encode('not a zip at all').buffer), /Not a ZIP archive/);
  const noDoc = await makeZip([{ name: 'other.txt', data: 'hello', method: 0 }]);
  await assert.rejects(extractDocxXml(noDoc), /No text in this file/);

  // Truncated entry bounds inside Central Directory.
  const valid = new Uint8Array(await makeZip([{ name: 'word/document.xml', data: 'hello', method: 0 }]));
  const damaged = valid.slice();
  // Corrupt local header signature.
  damaged[0] = 0x00;
  await assert.rejects(extractDocxXml(damaged.buffer), /Damaged ZIP archive/);

  // Small deflated file that expands past maxXmlBytes.
  const bomb = await makeZip([{ name: 'word/document.xml', data: 'a'.repeat(50_000), method: 8 }]);
  await assert.rejects(extractDocxXml(bomb, { maxXmlBytes: 1_000 }), /too large/);

  const huge = { size: MAX_DOCX_BYTES + 1, arrayBuffer: () => assert.fail('must not read oversized docx') };
  await assert.rejects(readDocx(huge), /too large/);
});

test('extracts paragraphs, breaks, tabs and textboxes once without duplicating nested paragraphs or Fallback', () => {
  const t = (text) => xmlNode('t', { text });
  const r = (...children) => xmlNode('r', { children });
  const p = (...children) => xmlNode('p', { children });
  const doc = xmlNode('document', {
    children: [
      xmlNode('body', {
        children: [
          p(r(t('Пункт 1'), xmlNode('tab'), t('Аренда')), xmlNode('del', { children: [xmlNode('delText', { text: 'удалено' })] })),
          p(
            r(t('До врезки')),
            xmlNode('AlternateContent', {
              ns: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
              children: [
                xmlNode('Choice', {
                  ns: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
                  children: [xmlNode('txbxContent', { children: [p(r(t('Текст во врезке')))] })],
                }),
                xmlNode('Fallback', {
                  ns: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
                  children: [xmlNode('txbxContent', { children: [p(r(t('Текст во врезке')))] })],
                }),
              ],
            }),
          ),
          p(r(t('Строка 1'), xmlNode('br'), t('Строка 2'), xmlNode('cr'), t('Строка 3'))),
        ],
      }),
    ],
  });

  const text = extractDocumentText(doc);
  assert.equal(text, 'Пункт 1\tАренда\nДо врезки\nТекст во врезке\nСтрока 1\nСтрока 2\nСтрока 3');
});

test('a scan-only docx reports scan, and malformed or empty XML fails cleanly', () => {
  const scanDoc = xmlNode('document', {
    children: [xmlNode('body', { children: [xmlNode('p', { children: [xmlNode('r', { children: [xmlNode('drawing')] })] })] })],
  });
  assert.throws(() => extractDocumentText(scanDoc), { code: 'scan' });

  const broken = xmlNode('root', { children: [xmlNode('parsererror', { ns: 'http://www.mozilla.org/newlayout/xml/parsererror.xml' })] });
  assert.throws(() => extractDocumentText(broken), /Damaged document/);

  const empty = xmlNode('document', { children: [xmlNode('body', { children: [xmlNode('p')] })] });
  assert.throws(() => extractDocumentText(empty), /No text in this file/);
});
