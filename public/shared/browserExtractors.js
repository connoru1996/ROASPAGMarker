export const MAX_DOCX_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_PDF_BYTES = 8 * 1024 * 1024; // 8 MB

function decodeXmlEntities(str) {
  return String(str || '').replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (match, entity) => {
      switch (entity) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default: {
          if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          if (entity.startsWith('#')) {
            const code = parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : match;
          }
          return match;
        }
      }
    }
  );
}

/**
 * Extracts plain text paragraphs from OpenXML word/document.xml markup.
 */
export function extractPlainTextFromWordXml(xml) {
  const paragraphs = [];
  const pRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
  let pMatch;

  while ((pMatch = pRegex.exec(xml)) !== null) {
    const body = pMatch[1];
    // Preserve tabs, explicit line breaks, and text runs in document order
    const tokenRegex = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/?>/g;
    let tokenMatch;
    let line = '';
    while ((tokenMatch = tokenRegex.exec(body)) !== null) {
      if (tokenMatch[1] !== undefined) {
        line += decodeXmlEntities(tokenMatch[1]);
      } else if (tokenMatch[2] === 'tab') {
        line += '\t';
      } else {
        line += '\n';
      }
    }
    const trimmed = line.replace(/[ \t]+\n/g, '\n').trim();
    if (trimmed) {
      paragraphs.push(trimmed);
    }
  }

  return paragraphs
    .join('\n\n')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function inflateRawBytes(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support built-in ZIP decompression.');
  }
  const stream = new Blob([compressedBytes])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

/**
 * Locates and extracts a named entry (e.g. "word/document.xml") from a ZIP archive
 * in pure browser/Node JavaScript using the Central Directory + DecompressionStream.
 */
async function readZipEntryBytes(bytes, targetEntryName) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Search backwards for End of Central Directory signature 0x06054b50
  const minEocdOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid .docx archive structure.');
  }

  const centralDirCount = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  let cursor = centralDirOffset;
  for (let idx = 0; idx < centralDirCount; idx++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      break;
    }
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const entryName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (entryName !== targetEntryName) continue;

    if (
      localHeaderOffset + 30 > bytes.length ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      throw new Error('Corrupted .docx entry header.');
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.length) {
      throw new Error('Truncated .docx file.');
    }

    const rawSlice = bytes.subarray(dataStart, dataEnd);
    if (compressionMethod === 0) {
      return rawSlice;
    }
    if (compressionMethod === 8) {
      return inflateRawBytes(rawSlice);
    }
    throw new Error(`Unsupported ZIP compression method (${compressionMethod}) in .docx file.`);
  }

  return null;
}

/**
 * Validates and extracts plain text from an in-memory .docx ArrayBuffer or Uint8Array
 * completely client-side (no backend required).
 */
export async function extractTextFromDocxArrayBuffer(input) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : null;

  if (!bytes || bytes.length === 0) {
    throw new Error('Uploaded file is empty.');
  }

  if (bytes.length > MAX_DOCX_BYTES) {
    throw new Error('File exceeds the 5 MB size limit.');
  }

  const isZipHeader =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (!isZipHeader) {
    throw new Error(
      'Invalid .docx file. Please upload a valid Microsoft Word (.docx) document.'
    );
  }

  try {
    const docXmlBytes = await readZipEntryBytes(bytes, 'word/document.xml');
    if (!docXmlBytes) {
      throw new Error(
        'Unable to read this .docx file. Ensure it is a standard Word (.docx) document.'
      );
    }

    const xmlText = new TextDecoder('utf-8').decode(docXmlBytes);
    const cleaned = extractPlainTextFromWordXml(xmlText);

    if (!cleaned) {
      throw new Error('No readable text was found inside this Word document.');
    }

    const words = cleaned.split(/\s+/).filter(Boolean);
    const paragraphs = cleaned.split(/\n+/).filter((p) => p.trim().length > 0);

    return {
      text: cleaned,
      wordCount: words.length,
      paragraphCount: paragraphs.length,
    };
  } catch (err) {
    if (err?.message && /No readable text|Invalid \.docx|size limit|empty/i.test(err.message)) {
      throw err;
    }
    throw new Error(
      'Unable to read this .docx file. Ensure it is not password-protected or corrupted.'
    );
  }
}

/**
 * Validates and extracts plain text from an in-memory .pdf ArrayBuffer or Uint8Array
 * using a provided browser PDF extractText function (e.g. from unpdf).
 */
export async function extractTextFromPdfArrayBuffer(input, extractPdfTextFn) {
  const bytes =
    input instanceof Uint8Array
      ? input
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : null;

  if (!bytes || bytes.length === 0) {
    throw new Error('Uploaded PDF file is empty.');
  }

  if (bytes.length > MAX_PDF_BYTES) {
    throw new Error('PDF file exceeds the 8 MB size limit.');
  }

  const isPdfHeader =
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;

  if (!isPdfHeader) {
    throw new Error('Invalid .pdf file. Please upload a valid PDF document.');
  }

  if (typeof extractPdfTextFn !== 'function') {
    throw new Error('PDF reader module could not be loaded. Try refreshing the page.');
  }

  try {
    const { text, totalPages } = await extractPdfTextFn(bytes, { mergePages: true });
    const cleaned = String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!cleaned) {
      throw new Error(
        'No readable text was found inside this PDF. Scanned image-only PDFs cannot be extracted as plain text.'
      );
    }

    const words = cleaned.split(/\s+/).filter(Boolean);
    const paragraphs = cleaned.split(/\n+/).filter((p) => p.trim().length > 0);

    return {
      text: cleaned,
      wordCount: words.length,
      paragraphCount: paragraphs.length,
      pageCount: Number(totalPages) || 1,
    };
  } catch (err) {
    if (err?.message && /No readable text|Invalid \.pdf|size limit|empty/i.test(err.message)) {
      throw err;
    }
    throw new Error(
      'Unable to read this .pdf file. Ensure it is not password-protected or corrupted.'
    );
  }
}
