import { extractText } from 'unpdf';

export const MAX_PDF_BYTES = 8 * 1024 * 1024; // 8 MB

/**
 * Validates and extracts plain text from an in-memory .pdf Buffer without
 * ever writing to or modifying the original student file.
 */
export async function extractTextFromPdfBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Uploaded PDF file is empty.');
    err.statusCode = 400;
    throw err;
  }

  if (buffer.length > MAX_PDF_BYTES) {
    const err = new Error('PDF file exceeds the 8 MB size limit.');
    err.statusCode = 413;
    throw err;
  }

  // Standard PDF files begin with "%PDF-" (0x25 0x50 0x44 0x46 0x2D)
  const isPdfHeader =
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d;

  if (!isPdfHeader) {
    const err = new Error('Invalid .pdf file. Please upload a valid PDF document.');
    err.statusCode = 400;
    throw err;
  }

  try {
    const { text, totalPages } = await extractText(new Uint8Array(buffer), {
      mergePages: true,
    });

    const cleaned = String(text || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (!cleaned) {
      const err = new Error(
        'No readable text was found inside this PDF. Scanned image-only PDFs cannot be extracted as plain text.'
      );
      err.statusCode = 422;
      throw err;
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
    if (err?.statusCode) throw err;
    const wrapped = new Error(
      'Unable to read this .pdf file. Ensure it is not password-protected or corrupted.'
    );
    wrapped.statusCode = 400;
    throw wrapped;
  }
}
