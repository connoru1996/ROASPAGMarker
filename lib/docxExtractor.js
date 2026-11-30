import mammoth from 'mammoth';

export const MAX_DOCX_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Validates and extracts plain text from an in-memory .docx Buffer without
 * ever writing to or modifying the original student file.
 */
export async function extractTextFromDocxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Uploaded file is empty.');
    err.statusCode = 400;
    throw err;
  }

  if (buffer.length > MAX_DOCX_BYTES) {
    const err = new Error('File exceeds the 5 MB size limit.');
    err.statusCode = 413;
    throw err;
  }

  // .docx files are OpenXML ZIP archives starting with PK\x03\x04
  const isZipHeader =
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  if (!isZipHeader) {
    const err = new Error('Invalid .docx file. Please upload a valid Microsoft Word (.docx) document.');
    err.statusCode = 400;
    throw err;
  }

  try {
    const result = await mammoth.extractRawText({ buffer });
    const cleaned = (result.value || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!cleaned) {
      const err = new Error('No readable text was found inside this Word document.');
      err.statusCode = 422;
      throw err;
    }

    const words = cleaned.split(/\s+/).filter(Boolean);
    const paragraphs = cleaned.split(/\n+/).filter((p) => p.trim().length > 0);

    return {
      text: cleaned,
      wordCount: words.length,
      paragraphCount: paragraphs.length,
    };
  } catch (err) {
    if (err.statusCode) throw err;
    const wrapped = new Error('Unable to read this .docx file. Ensure it is not password-protected or corrupted.');
    wrapped.statusCode = 400;
    throw wrapped;
  }
}

export function parseMetadataFromFilename(filename = '') {
  const base = String(filename)
    .replace(/^.*[/\\]/, '')
    .replace(/\.(docx|pdf|txt|jpe?g|png|webp)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  if (!base) return { studentName: '', unitCode: '' };

  const unitMatch = base.match(
    /\b(?:unit\s*\d+|task\s*\d+|p\d+|m\d+|d\d+)(?:(?:\s*[&/-]\s*|\s+)(?:p\d+|m\d+|d\d+|task\s*\d+))*/i
  );
  const unitCode = unitMatch ? unitMatch[0].trim() : '';
  const remainder = unitMatch
    ? base.replace(unitMatch[0], '').replace(/\s{2,}/g, ' ').trim()
    : base;

  return {
    studentName: remainder.slice(0, 60),
    unitCode: unitCode.slice(0, 40),
  };
}
