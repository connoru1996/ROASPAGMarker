import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSupportedDraftFilename,
  isImageDraftFilename,
  getDraftFileExtension,
  parseClientFilenameMeta,
  createBatchQueue,
  getQueueProgress,
  getNextQueueIndex,
  getPrevQueueIndex,
  markQueueItemReviewed,
  resolvePopoverShortcutKey,
} from './public/shared/batchQueue.js';
import { DEFAULT_POLICY } from './public/shared/classroom.js';

test('isSupportedDraftFilename, isImageDraftFilename, and getDraftFileExtension recognize docs and exercise book photos', () => {
  assert.equal(isSupportedDraftFilename('Maya_Unit1.docx'), true);
  assert.equal(isSupportedDraftFilename('Jordan_Report.PDF'), true);
  assert.equal(isSupportedDraftFilename('essay.txt'), true);
  assert.equal(isSupportedDraftFilename('book_page.jpg'), true);
  assert.equal(isSupportedDraftFilename('photo.PNG'), true);
  assert.equal(isSupportedDraftFilename('scan.webp'), true);
  assert.equal(isSupportedDraftFilename('vector.svg'), false);
  assert.equal(isSupportedDraftFilename('archive.zip'), false);

  assert.equal(isImageDraftFilename('book_page.JPG'), true);
  assert.equal(isImageDraftFilename('photo.png'), true);
  assert.equal(isImageDraftFilename('Maya_Unit1.docx'), false);

  assert.equal(getDraftFileExtension('Liam_Unit2.PDF'), '.pdf');
  assert.equal(getDraftFileExtension('Page_1.JPEG'), '.jpeg');
  assert.equal(getDraftFileExtension('archive.zip'), '');
});

test('parseClientFilenameMeta extracts learner name and unit code from docs and named photo filenames', () => {
  const pdfMeta = parseClientFilenameMeta('Sam_Patel_Unit_2_M1.pdf');
  assert.equal(pdfMeta.studentName, 'Sam Patel');
  assert.match(pdfMeta.unitCode, /Unit 2/i);

  const txtMeta = parseClientFilenameMeta('Chloe-Davies-Task-1.txt');
  assert.equal(txtMeta.studentName, 'Chloe Davies');
  assert.match(txtMeta.unitCode, /Task 1/i);

  const photoMeta = parseClientFilenameMeta('Ruby_Evans_Task_3.jpg');
  assert.equal(photoMeta.studentName, 'Ruby Evans');
  assert.match(photoMeta.unitCode, /Task 3/i);
});

test('batch queue progress, reviewed toggling, and prev/next navigation skip errored files cleanly', () => {
  let queue = createBatchQueue([
    { rosterId: 's1', studentName: 'Aisha', targetCount: 4, status: 'ready' },
    { rosterId: null, fileName: 'corrupt.pdf', status: 'error', error: 'Invalid PDF' },
    { rosterId: 's2', studentName: 'Ben', targetCount: 2, status: 'ready' },
    { rosterId: 's3', studentName: 'Cara', targetCount: 5, status: 'ready' },
  ]);

  let progress = getQueueProgress(queue);
  assert.equal(progress.total, 4);
  assert.equal(progress.readyCount, 3);
  assert.equal(progress.errorCount, 1);
  assert.equal(progress.reviewedCount, 0);
  assert.equal(progress.percentComplete, 0);
  assert.equal(progress.allReviewed, false);

  // Next from index 0 should skip errored index 1 and land on index 2
  assert.equal(getNextQueueIndex(queue, 0), 2);
  // Prev from index 2 should skip errored index 1 and land on index 0
  assert.equal(getPrevQueueIndex(queue, 2), 0);

  // Mark index 0 reviewed, preferUnreviewed moves to index 2
  queue = markQueueItemReviewed(queue, 0, true, 3);
  assert.equal(queue[0].reviewed, true);
  assert.equal(queue[0].targetCount, 3);
  assert.equal(getNextQueueIndex(queue, 0, { preferUnreviewed: true }), 2);

  // Mark remaining ready items reviewed
  queue = markQueueItemReviewed(queue, 2, true);
  queue = markQueueItemReviewed(queue, 3, true);
  progress = getQueueProgress(queue);
  assert.equal(progress.reviewedCount, 3);
  assert.equal(progress.percentComplete, 100);
  assert.equal(progress.allReviewed, true);
});

test('resolvePopoverShortcutKey maps keys 1-6 to active policy codes and ignores invalid keys', () => {
  assert.equal(resolvePopoverShortcutKey('1', DEFAULT_POLICY), 'SP');
  assert.equal(resolvePopoverShortcutKey('2', DEFAULT_POLICY), 'P');
  assert.equal(resolvePopoverShortcutKey('5', DEFAULT_POLICY), 'Double Tick');
  assert.equal(resolvePopoverShortcutKey('0', DEFAULT_POLICY), null);
  assert.equal(resolvePopoverShortcutKey('a', DEFAULT_POLICY), null);
});
