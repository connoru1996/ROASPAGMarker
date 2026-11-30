import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { extractText as unpdfExtractText } from 'unpdf';
import {
  extractTextFromDocxArrayBuffer,
  extractTextFromPdfArrayBuffer,
} from './public/shared/browserExtractors.js';

function buildTestDocxBytes(xmlBodyContent, { compress = false } = {}) {
  const files = [
    {
      name: '[Content_Types].xml',
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    },
    {
      name: 'word/document.xml',
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
        `<w:body>${xmlBodyContent}</w:body></w:document>`,
    },
  ];

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const rawBuf = Buffer.from(file.content, 'utf8');
    const dataBuf = compress ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = compress ? 8 : 0;
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localParts, centralDir, endRecord]));
}

function buildTestPdfBytes(textLine) {
  const escaped = textLine.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, 'utf8'));
}

test('extractTextFromDocxArrayBuffer reads both stored and deflate-compressed Word files with XML entities', async () => {
  const bodyXml =
    '<w:p><w:r><w:t>Our buisness &amp; team want more customers in the uk.</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>We don&apos;t have enough &quot;cash&quot; yet.</w:t></w:r></w:p>';

  for (const compress of [false, true]) {
    const docxBytes = buildTestDocxBytes(bodyXml, { compress });
    const result = await extractTextFromDocxArrayBuffer(docxBytes);
    assert.match(result.text, /Our buisness & team want more customers in the uk\./);
    assert.match(result.text, /We don't have enough "cash" yet\./);
    assert.equal(result.paragraphCount, 2);
    assert.ok(result.wordCount >= 14);
  }
});

test('extractTextFromDocxArrayBuffer rejects non-ZIP and empty files cleanly', async () => {
  await assert.rejects(
    () => extractTextFromDocxArrayBuffer(new Uint8Array(0)),
    /empty/i
  );
  await assert.rejects(
    () => extractTextFromDocxArrayBuffer(new TextEncoder().encode('plain text not docx')),
    /Invalid \.docx/i
  );
});

test('extractTextFromPdfArrayBuffer reads valid PDFs client-side and rejects invalid PDFs', async () => {
  const pdfBytes = buildTestPdfBytes(
    'Our buisness wants to make more money in the uk market.'
  );
  const result = await extractTextFromPdfArrayBuffer(pdfBytes, unpdfExtractText);
  assert.match(result.text, /Our buisness wants to make more money in the uk market/i);
  assert.equal(result.pageCount, 1);
  assert.ok(result.wordCount >= 10);

  await assert.rejects(
    () => extractTextFromPdfArrayBuffer(new TextEncoder().encode('not a pdf'), unpdfExtractText),
    /Invalid \.pdf/i
  );
});
