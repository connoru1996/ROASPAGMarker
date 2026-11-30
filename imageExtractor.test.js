import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_IMAGE_BYTES,
  detectImageMimeFromBuffer,
  validateImageBuffer,
  isGenericCameraFilename,
  normalizeOcrResult,
} from './lib/imageExtractor.js';

function makeFakeJpeg(size = 32) {
  const buf = Buffer.alloc(size);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xe0;
  return buf;
}

function makeFakePng(size = 32) {
  const buf = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  return buf;
}

function makeFakeWebp(size = 32) {
  const buf = Buffer.alloc(size);
  Buffer.from('RIFF', 'ascii').copy(buf, 0);
  Buffer.from('WEBP', 'ascii').copy(buf, 8);
  return buf;
}

test('detectImageMimeFromBuffer and validateImageBuffer accept JPEG, PNG, and WebP magic bytes only', () => {
  assert.equal(detectImageMimeFromBuffer(makeFakeJpeg()), 'image/jpeg');
  assert.equal(detectImageMimeFromBuffer(makeFakePng()), 'image/png');
  assert.equal(detectImageMimeFromBuffer(makeFakeWebp()), 'image/webp');

  const pngInfo = validateImageBuffer(makeFakePng(64));
  assert.equal(pngInfo.mimeType, 'image/png');
  assert.equal(pngInfo.byteLength, 64);

  // Reject SVG / XSS payloads or plain text pretending to be images
  assert.equal(detectImageMimeFromBuffer(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.throws(
    () => validateImageBuffer(Buffer.from('<svg onload="alert(1)"></svg>')),
    (err) => err.statusCode === 400
  );

  // Reject empty buffers
  assert.throws(
    () => validateImageBuffer(Buffer.alloc(0)),
    (err) => err.statusCode === 400
  );

  // Reject buffers exceeding 10 MB
  const huge = Buffer.alloc(MAX_IMAGE_BYTES + 1);
  huge[0] = 0xff;
  huge[1] = 0xd8;
  huge[2] = 0xff;
  assert.throws(
    () => validateImageBuffer(huge),
    (err) => err.statusCode === 413
  );
});

test('isGenericCameraFilename filters phone camera names while preserving real student names', () => {
  assert.equal(isGenericCameraFilename('IMG 4829'), true);
  assert.equal(isGenericCameraFilename('PXL 20261128 104512'), true);
  assert.equal(isGenericCameraFilename('Screenshot 2026 11 28'), true);
  assert.equal(isGenericCameraFilename('WhatsApp Image 2026'), true);
  assert.equal(isGenericCameraFilename('20261128 1420'), true);

  assert.equal(isGenericCameraFilename('Maya Khan'), false);
  assert.equal(isGenericCameraFilename('Oliver Smith'), false);
});

test('normalizeOcrResult preserves verbatim student SPaG errors, counts illegible spans, and resolves metadata', () => {
  const result = normalizeOcrResult(
    {
      text: 'Our buisness wants to make more money in the uk.\n\nWe need [illegible] staff and better [illegible] plans.',
      studentName: 'Amira Patel',
      title: 'Marketing Mix Essay',
      handwritingNotes: 'Bottom right corner had slight shadow.',
    },
    { studentName: 'IMG 2048', unitCode: 'Unit 2' }
  );

  assert.match(result.text, /Our buisness wants to make more money in the uk\./);
  assert.equal(result.wordCount, 18);
  assert.equal(result.paragraphCount, 2);
  assert.equal(result.illegibleCount, 2);
  assert.equal(result.suggestedStudentName, 'Amira Patel');
  assert.equal(result.suggestedUnitCode, 'Marketing Mix Essay');
  assert.equal(result.handwritingNotes, 'Bottom right corner had slight shadow.');
  assert.equal(result.source, 'handwriting-photo');

  // Falls back to named photo filename, but NOT generic camera filenames
  const cameraFallback = normalizeOcrResult(
    { text: 'The castle was built in 1066.', studentName: '', title: '', handwritingNotes: '' },
    { studentName: 'IMG 9921', unitCode: '' }
  );
  assert.equal(cameraFallback.suggestedStudentName, '');

  const namedFallback = normalizeOcrResult(
    { text: 'The castle was built in 1066.', studentName: '', title: '', handwritingNotes: '' },
    { studentName: 'Leo Davies', unitCode: 'Task 2' }
  );
  assert.equal(namedFallback.suggestedStudentName, 'Leo Davies');
  assert.equal(namedFallback.suggestedUnitCode, 'Task 2');

  // Empty handwriting returns 422
  assert.throws(
    () => normalizeOcrResult({ text: '   ', studentName: '', title: '', handwritingNotes: '' }),
    (err) => err.statusCode === 422
  );
});
