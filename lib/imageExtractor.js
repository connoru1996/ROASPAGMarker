export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Detects JPEG, PNG, or WebP strictly from leading file magic bytes
 * (never trusts Content-Type headers or filename extensions).
 */
export function detectImageMimeFromBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validates that an uploaded buffer is a non-empty, size-bounded JPEG, PNG, or WebP image.
 * Returns { mimeType, byteLength } or throws an Error with a clean HTTP statusCode.
 */
export function validateImageBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('Please upload a valid photo of handwritten student work (JPG, PNG, or WebP).');
    err.statusCode = 400;
    throw err;
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    const err = new Error('Photo exceeds the 10 MB upload limit. Please try a smaller photo.');
    err.statusCode = 413;
    throw err;
  }

  const mimeType = detectImageMimeFromBuffer(buffer);
  if (!mimeType || !ALLOWED_IMAGE_MIMES.includes(mimeType)) {
    const err = new Error('Unsupported image format. Please upload a JPG, PNG, or WebP photo.');
    err.statusCode = 400;
    throw err;
  }

  return {
    mimeType,
    byteLength: buffer.length,
  };
}

/**
 * Detects generic camera/screenshot filenames (e.g. "IMG 4821", "PXL 20261128", "Screenshot 2026")
 * so they are not accidentally filled into the Student Name input.
 */
export function isGenericCameraFilename(name = '') {
  const clean = String(name || '').trim();
  if (!clean) return true;
  if (/^[\d\s.:/-]+$/.test(clean)) return true;
  return /^(?:img|pxl|dsc|dcim|mvimg|vid|photo|image|scan|page|book|worksheet|whatsapp image|screenshot|capture)\b[\s\d.:/-]*$/i.test(
    clean
  );
}

/**
 * Normalizes raw Gemini handwriting OCR output into the exact draft extraction contract
 * expected by the SPaG Feedback Studio, counting words, paragraphs, and [illegible] spans.
 */
export function normalizeOcrResult(raw = {}, filenameMeta = {}) {
  const cleanedText = String(raw?.text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleanedText) {
    const err = new Error(
      'No readable handwriting was detected in this photo. Please check lighting and focus and try again.'
    );
    err.statusCode = 422;
    throw err;
  }

  const words = cleanedText.split(/\s+/).filter(Boolean);
  const paragraphs = cleanedText.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const illegibleMatches = cleanedText.match(/\[illegible\]/gi) || [];

  const detectedName = String(raw?.studentName || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  const detectedTitle = String(raw?.title || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  const handwritingNotes = String(raw?.handwritingNotes || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

  const fallbackNameRaw = String(filenameMeta?.studentName || '').trim().slice(0, 60);
  const safeFallbackName = isGenericCameraFilename(fallbackNameRaw) ? '' : fallbackNameRaw;

  return {
    text: cleanedText,
    wordCount: words.length,
    paragraphCount: paragraphs.length,
    suggestedStudentName: detectedName || safeFallbackName,
    suggestedUnitCode: detectedTitle || String(filenameMeta?.unitCode || '').trim().slice(0, 80),
    handwritingNotes,
    illegibleCount: illegibleMatches.length,
    source: 'handwriting-photo',
  };
}
