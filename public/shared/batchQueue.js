export const MAX_BATCH_FILES = 40;
export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];
export const ALLOWED_BATCH_EXTENSIONS = ['.docx', '.pdf', '.txt', ...IMAGE_EXTENSIONS];

/**
 * Checks whether a filename has a supported coursework draft or exercise book photo extension.
 */
export function isSupportedDraftFilename(filename = '') {
  const lower = String(filename || '').trim().toLowerCase();
  return ALLOWED_BATCH_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Checks whether a filename is a supported handwritten exercise book photo (.jpg, .jpeg, .png, .webp).
 */
export function isImageDraftFilename(filename = '') {
  const lower = String(filename || '').trim().toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/**
 * Returns the lowercase file extension (e.g., '.docx', '.pdf', '.txt', '.jpg') or ''.
 */
export function getDraftFileExtension(filename = '') {
  const lower = String(filename || '').trim().toLowerCase();
  return ALLOWED_BATCH_EXTENSIONS.find((ext) => lower.endsWith(ext)) || '';
}

/**
 * Extracts a student name and optional unit/criteria code from a coursework filename
 * (e.g. "Maya_Khan_Unit_3_P1.docx" -> { studentName: "Maya Khan", unitCode: "Unit 3 P1" }).
 */
export function parseClientFilenameMeta(filename = '') {
  const base = String(filename || '')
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

/**
 * Normalizes a list of batch import results or roster records into a Marking Queue.
 */
export function createBatchQueue(entries = []) {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry, idx) => ({
    id: entry.id || `q-${idx + 1}`,
    rosterId: entry.rosterId || null,
    fileName: String(entry.fileName || '').slice(0, 160),
    studentName: String(entry.studentName || `Learner ${idx + 1}`).trim(),
    unitCode: String(entry.unitCode || '').trim(),
    wordCount: Number(entry.wordCount) || 0,
    targetCount: Number(entry.targetCount) || 0,
    reviewed: Boolean(entry.reviewed),
    status: entry.status === 'error' ? 'error' : 'ready',
    error: entry.status === 'error' ? String(entry.error || 'Could not import file.') : '',
  }));
}

/**
 * Summarizes queue completion metrics for the teacher progress bar.
 */
export function getQueueProgress(queue = []) {
  const list = Array.isArray(queue) ? queue : [];
  const readyItems = list.filter((item) => item.status === 'ready');
  const errorItems = list.filter((item) => item.status === 'error');
  const reviewedCount = readyItems.filter((item) => item.reviewed).length;
  const readyCount = readyItems.length;
  const percentComplete =
    readyCount > 0 ? Math.round((reviewedCount / readyCount) * 100) : 0;

  return {
    total: list.length,
    readyCount,
    errorCount: errorItems.length,
    reviewedCount,
    remainingCount: Math.max(0, readyCount - reviewedCount),
    percentComplete,
    allReviewed: readyCount > 0 && reviewedCount === readyCount,
  };
}

/**
 * Finds the next ready item index in the marking queue.
 * When preferUnreviewed is true, prioritizes the next unreviewed ready item
 * (wrapping around if needed) before falling back to sequential order.
 */
export function getNextQueueIndex(queue = [], currentIndex = -1, { preferUnreviewed = false } = {}) {
  if (!Array.isArray(queue) || queue.length === 0) return -1;
  const len = queue.length;

  if (preferUnreviewed) {
    for (let step = 1; step <= len; step++) {
      const idx = (currentIndex + step + len) % len;
      if (queue[idx].status === 'ready' && !queue[idx].reviewed) {
        return idx;
      }
    }
  }

  for (let step = 1; step <= len; step++) {
    const idx = (currentIndex + step + len) % len;
    if (queue[idx].status === 'ready') {
      return idx;
    }
  }
  return -1;
}

/**
 * Finds the previous ready item index in the marking queue.
 */
export function getPrevQueueIndex(queue = [], currentIndex = 0) {
  if (!Array.isArray(queue) || queue.length === 0) return -1;
  const len = queue.length;
  const start = currentIndex < 0 ? 0 : currentIndex;

  for (let step = 1; step <= len; step++) {
    const idx = (start - step + len * 2) % len;
    if (queue[idx].status === 'ready') {
      return idx;
    }
  }
  return -1;
}

/**
 * Returns a new queue array with the specified item's reviewed state (and optional target count) updated.
 */
export function markQueueItemReviewed(queue = [], index, reviewed = true, targetCount = null) {
  if (!Array.isArray(queue) || index < 0 || index >= queue.length) return queue || [];
  return queue.map((item, idx) => {
    if (idx !== index) return item;
    return {
      ...item,
      reviewed: Boolean(reviewed),
      ...(typeof targetCount === 'number' ? { targetCount } : {}),
    };
  });
}

/**
 * Resolves a numeric shortcut key ('1'–'9') to the matching marking policy code
 * while the Click-to-Highlight popover is open.
 */
export function resolvePopoverShortcutKey(key, policyList = []) {
  if (typeof key !== 'string' || !/^[1-9]$/.test(key)) return null;
  const idx = Number(key) - 1;
  if (!Array.isArray(policyList) || idx < 0 || idx >= policyList.length) return null;
  return policyList[idx]?.code || null;
}
