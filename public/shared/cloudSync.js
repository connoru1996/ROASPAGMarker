import { DEFAULT_KEY_STAGE, isValidKeyStage } from './keyStages.js';
import { SUBJECT_LIST } from './wordBanks.js';
import {
  DEFAULT_SUBJECT,
  sanitizeClassGroupName,
  sanitizeTaskTitle,
  sanitizeTeacherName,
  normalizeClassGroupsList,
  normalizeTeacherPrefs,
} from './classGroups.js';

export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
export const VALID_ROSTER_STATUSES = ['Draft', 'Marked', 'Sent', 'DIRT Complete'];

export const BLUEPRINT_LIMITS = {
  idMax: 128,
  teacherNameMax: 80,
  emailMax: 150,
  subjectMax: 80,
  taskMax: 120,
  classGroupNameMax: 60,
  studentNameMax: 120,
  draftTextMax: 30000,
  teacherNoteMax: 2000,
  markingPolicyMax: 20,
  commentBankMax: 60,
  studentsPerClassMax: 60,
  itemsPerRecordMax: 100,
};

/**
 * Guarantees a Firestore-rule-safe document ID matching ^[a-zA-Z0-9_\-]+$ (1..128 chars).
 */
export function toSafeFirestoreId(rawId, prefix = 'rec') {
  const cleaned = String(rawId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BLUEPRINT_LIMITS.idMax);

  if (cleaned && SAFE_ID_REGEX.test(cleaned)) {
    return cleaned;
  }

  const safePrefix = String(prefix || 'rec').replace(/[^a-zA-Z0-9_-]/g, '') || 'rec';
  return `${safePrefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`.slice(
    0,
    BLUEPRINT_LIMITS.idMax
  );
}

function sanitizeString(val, maxLen) {
  return String(val ?? '').trim().slice(0, maxLen);
}

function sanitizePolicyEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const code = sanitizeString(entry.code, 24);
  if (!code) return null;
  return {
    code,
    display: sanitizeString(entry.display || code, 24),
    name: sanitizeString(entry.name || code, 60),
    shortRule: sanitizeString(entry.shortRule || entry.name || code, 80),
    defaultModel: sanitizeString(entry.defaultModel || '', 240),
    defaultAction: sanitizeString(entry.defaultAction || '', 240),
    studentHint: sanitizeString(entry.studentHint || '', 240),
    color: sanitizeString(entry.color || 'slate', 24),
    builtIn: Boolean(entry.builtIn),
    isPositive: Boolean(entry.isPositive),
  };
}

function sanitizeCommentEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const title = sanitizeString(entry.title, 80);
  if (!title) return null;
  return {
    id: toSafeFirestoreId(entry.id || title, 'cb'),
    code: sanitizeString(entry.code || 'SP', 24),
    title,
    model: sanitizeString(entry.model || '', 400),
    action: sanitizeString(entry.action || '', 400),
  };
}

function sanitizeFeedbackItem(item) {
  if (!item || typeof item !== 'object') return null;
  return {
    id: toSafeFirestoreId(item.id, 'item'),
    code: sanitizeString(item.code || 'SP', 24),
    snippet: sanitizeString(item.snippet || '', 300),
    model: sanitizeString(item.model || '', 500),
    action: sanitizeString(item.action || '', 500),
    studentResponse: sanitizeString(item.studentResponse || '', 1000),
    source: sanitizeString(item.source || 'manual', 32),
  };
}

/**
 * Defensive serializer for TeacherProfile matching firebase-blueprint.json verbatim.
 */
export function sanitizeTeacherProfilePayload(input = {}, userId = '') {
  const ownerId = toSafeFirestoreId(userId, 'user');
  const rawActiveId = typeof input.activeClassGroupId === 'string' ? input.activeClassGroupId.trim() : '';
  const activeClassGroupId = rawActiveId && SAFE_ID_REGEX.test(rawActiveId) ? rawActiveId : '';

  const rawPolicy = Array.isArray(input.markingPolicy) ? input.markingPolicy : [];
  const markingPolicy = rawPolicy
    .map(sanitizePolicyEntry)
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.markingPolicyMax);

  const rawComments = Array.isArray(input.commentBank) ? input.commentBank : [];
  const commentBank = rawComments
    .map(sanitizeCommentEntry)
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.commentBankMax);

  const safeSubject = SUBJECT_LIST.includes(input.defaultSubject)
    ? input.defaultSubject
    : DEFAULT_SUBJECT;

  return {
    ownerId,
    teacherName: sanitizeTeacherName(input.teacherName || '').slice(0, BLUEPRINT_LIMITS.teacherNameMax),
    email: sanitizeString(input.email || '', BLUEPRINT_LIMITS.emailMax),
    defaultKeyStage: isValidKeyStage(input.defaultKeyStage) ? input.defaultKeyStage : DEFAULT_KEY_STAGE,
    defaultSubject: sanitizeString(safeSubject, BLUEPRINT_LIMITS.subjectMax),
    activeClassGroupId,
    lastTaskTitle: sanitizeTaskTitle(input.lastTaskTitle || '').slice(0, BLUEPRINT_LIMITS.taskMax),
    tutorialDismissed: Boolean(input.tutorialDismissed),
    markingPolicy,
    commentBank,
  };
}

/**
 * Defensive serializer for ClassGroup matching firebase-blueprint.json verbatim.
 */
export function sanitizeClassGroupPayload(group = {}, userId = '') {
  const ownerId = toSafeFirestoreId(userId, 'user');
  const id = toSafeFirestoreId(group.id, 'grp');
  const name = sanitizeClassGroupName(group.name || '').slice(0, BLUEPRINT_LIMITS.classGroupNameMax) || 'My Class';
  const safeSubject = SUBJECT_LIST.includes(group.subject) ? group.subject : DEFAULT_SUBJECT;

  const students = (Array.isArray(group.students) ? group.students : [])
    .filter((s) => s && typeof s === 'object' && String(s.name ?? '').trim())
    .map((s) => ({
      name: sanitizeString(s.name, 60),
      email: sanitizeString(s.email || '', 120),
    }))
    .slice(0, BLUEPRINT_LIMITS.studentsPerClassMax);

  return {
    id,
    ownerId,
    name,
    keyStage: isValidKeyStage(group.keyStage) ? group.keyStage : DEFAULT_KEY_STAGE,
    subject: sanitizeString(safeSubject, BLUEPRINT_LIMITS.subjectMax),
    defaultTask: sanitizeTaskTitle(group.defaultTask || '').slice(0, BLUEPRINT_LIMITS.taskMax),
    students,
  };
}

/**
 * Defensive serializer for RosterRecord matching firebase-blueprint.json verbatim.
 */
export function sanitizeRosterRecordPayload(record = {}, userId = '') {
  const ownerId = toSafeFirestoreId(userId, 'user');
  const id = toSafeFirestoreId(record.id, 'student');
  const rawGroupId = typeof record.classGroupId === 'string' ? record.classGroupId.trim() : '';
  const classGroupId = rawGroupId && SAFE_ID_REGEX.test(rawGroupId) ? rawGroupId : '';
  const safeSubject = SUBJECT_LIST.includes(record.subject) ? record.subject : DEFAULT_SUBJECT;
  const status = VALID_ROSTER_STATUSES.includes(record.status) ? record.status : 'Marked';

  const items = (Array.isArray(record.items) ? record.items : [])
    .map(sanitizeFeedbackItem)
    .filter(Boolean)
    .slice(0, BLUEPRINT_LIMITS.itemsPerRecordMax);

  const rawDraft = record.rawText !== undefined ? record.rawText : record.draftText;

  return {
    id,
    ownerId,
    studentName: sanitizeString(record.studentName || 'Unnamed Learner', BLUEPRINT_LIMITS.studentNameMax) || 'Unnamed Learner',
    studentEmail: sanitizeString(record.studentEmail || '', BLUEPRINT_LIMITS.emailMax),
    classGroupId,
    keyStage: isValidKeyStage(record.keyStage) ? record.keyStage : DEFAULT_KEY_STAGE,
    subject: sanitizeString(safeSubject, BLUEPRINT_LIMITS.subjectMax),
    unitCode: sanitizeString(record.unitCode || '', BLUEPRINT_LIMITS.taskMax),
    draftText: String(rawDraft ?? '').slice(0, BLUEPRINT_LIMITS.draftTextMax),
    teacherNote: String(record.teacherNote ?? '').slice(0, BLUEPRINT_LIMITS.teacherNoteMax),
    status,
    items,
  };
}

/**
 * Hydrates a Firestore RosterRecord back into the local app roster shape (mapping draftText -> rawText).
 */
export function hydrateCloudRosterRecord(docData = {}) {
  return {
    id: toSafeFirestoreId(docData.id, 'student'),
    classGroupId: typeof docData.classGroupId === 'string' ? docData.classGroupId : '',
    keyStage: isValidKeyStage(docData.keyStage) ? docData.keyStage : DEFAULT_KEY_STAGE,
    studentName: sanitizeString(docData.studentName || 'Unnamed Learner', BLUEPRINT_LIMITS.studentNameMax),
    studentEmail: sanitizeString(docData.studentEmail || '', BLUEPRINT_LIMITS.emailMax),
    unitCode: sanitizeString(docData.unitCode || '', BLUEPRINT_LIMITS.taskMax),
    subject: SUBJECT_LIST.includes(docData.subject) ? docData.subject : DEFAULT_SUBJECT,
    rawText: String(docData.draftText ?? docData.rawText ?? ''),
    teacherNote: String(docData.teacherNote ?? ''),
    status: VALID_ROSTER_STATUSES.includes(docData.status) ? docData.status : 'Marked',
    items: Array.isArray(docData.items) ? docData.items : [],
  };
}

/**
 * Smartly merges browser-local workspace data with cloud data on sign-in.
 * - First sign-in (no cloud profile yet): promotes local classes, roster, prefs, policy, and comments to cloud.
 * - Returning sign-in: keeps cloud data as source of truth and uploads any local-only classes or student records.
 */
export function mergeLocalAndCloudWorkspace({ local, cloud, authUser }) {
  const cloudHasProfile = Boolean(cloud?.profile);
  const cloudGroups = normalizeClassGroupsList(cloud?.classGroups || []);
  const localGroups = normalizeClassGroupsList(local?.classGroups || []);

  const mergedGroupsMap = new Map();
  const nameToGroupId = new Map();
  const groupIdRemap = new Map();
  const groupsToUpload = [];

  for (const cg of cloudGroups) {
    const safeId = toSafeFirestoreId(cg.id, 'grp');
    const normalized = { ...cg, id: safeId };
    mergedGroupsMap.set(safeId, normalized);
    nameToGroupId.set(normalized.name.toLowerCase(), safeId);
  }

  for (const lg of localGroups) {
    const safeId = toSafeFirestoreId(lg.id, 'grp');
    if (mergedGroupsMap.has(safeId)) {
      if (lg.id !== safeId) groupIdRemap.set(lg.id, safeId);
      continue;
    }
    const existingSameNameId = nameToGroupId.get(lg.name.toLowerCase());
    if (existingSameNameId) {
      groupIdRemap.set(lg.id, existingSameNameId);
      continue;
    }
    const normalized = { ...lg, id: safeId };
    if (lg.id !== safeId) groupIdRemap.set(lg.id, safeId);
    mergedGroupsMap.set(safeId, normalized);
    nameToGroupId.set(normalized.name.toLowerCase(), safeId);
    groupsToUpload.push(normalized);
  }

  const mergedClassGroups = Array.from(mergedGroupsMap.values());

  // Merge roster records (cloud wins on same ID; local-only records are preserved & uploaded)
  const mergedRosterMap = new Map();
  const rosterToUpload = [];

  for (const cr of cloud?.roster || []) {
    if (!cr || typeof cr !== 'object') continue;
    const hydrated = hydrateCloudRosterRecord(cr);
    mergedRosterMap.set(hydrated.id, hydrated);
  }

  for (const lr of local?.roster || []) {
    if (!lr || typeof lr !== 'object') continue;
    const safeId = toSafeFirestoreId(lr.id, 'student');
    if (mergedRosterMap.has(safeId)) continue;
    const remappedGroupId = groupIdRemap.get(lr.classGroupId) || lr.classGroupId || '';
    const record = {
      ...lr,
      id: safeId,
      classGroupId: mergedGroupsMap.has(remappedGroupId) ? remappedGroupId : '',
    };
    mergedRosterMap.set(safeId, record);
    rosterToUpload.push(record);
  }

  const mergedRoster = Array.from(mergedRosterMap.values());

  // Merge teacher profile & preferences
  const authDisplayName = sanitizeTeacherName(authUser?.displayName || '');
  const basePrefs = cloudHasProfile
    ? {
        teacherName: cloud.profile.teacherName || local?.teacherPrefs?.teacherName || authDisplayName,
        keyStage: cloud.profile.defaultKeyStage || local?.teacherPrefs?.keyStage,
        subject: cloud.profile.defaultSubject || local?.teacherPrefs?.subject,
        activeClassGroupId: cloud.profile.activeClassGroupId || '',
        lastTaskTitle: cloud.profile.lastTaskTitle || '',
      }
    : {
        teacherName: local?.teacherPrefs?.teacherName || authDisplayName,
        keyStage: local?.teacherPrefs?.keyStage,
        subject: local?.teacherPrefs?.subject,
        activeClassGroupId:
          groupIdRemap.get(local?.teacherPrefs?.activeClassGroupId) ||
          local?.teacherPrefs?.activeClassGroupId ||
          '',
        lastTaskTitle: local?.teacherPrefs?.lastTaskTitle || '',
      };

  const mergedTeacherPrefs = normalizeTeacherPrefs(basePrefs, mergedClassGroups);

  const mergedMarkingPolicy =
    cloudHasProfile && Array.isArray(cloud.profile.markingPolicy) && cloud.profile.markingPolicy.length > 0
      ? cloud.profile.markingPolicy
      : local?.markingPolicy || [];

  const mergedCommentBank =
    cloudHasProfile && Array.isArray(cloud.profile.commentBank)
      ? cloud.profile.commentBank
      : local?.commentBank || [];

  const mergedTutorialDismissed = cloudHasProfile
    ? Boolean(cloud.profile.tutorialDismissed)
    : Boolean(local?.tutorialDismissed);

  const shouldWriteProfile =
    !cloudHasProfile ||
    Boolean(!cloud.profile.teacherName && mergedTeacherPrefs.teacherName);

  return {
    merged: {
      teacherPrefs: mergedTeacherPrefs,
      classGroups: mergedClassGroups,
      roster: mergedRoster,
      markingPolicy: mergedMarkingPolicy,
      commentBank: mergedCommentBank,
      tutorialDismissed: mergedTutorialDismissed,
    },
    needsUpload: shouldWriteProfile || groupsToUpload.length > 0 || rosterToUpload.length > 0,
    isNewCloudProfile: !cloudHasProfile,
    groupsToUpload,
    rosterToUpload,
  };
}

/**
 * Translates Firebase Auth errors into clear, calm teacher-facing messages.
 */
export function classifyAuthError(error) {
  const code = error?.code || '';
  if (code === 'auth/popup-blocked') {
    return {
      code,
      title: 'Pop-up was blocked',
      message: 'Please allow pop-ups for this site in your browser and click Sign in with Google again.',
    };
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      title: 'Sign-in cancelled',
      message: 'The sign-in window was closed before completing. Click again whenever you are ready.',
    };
  }
  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      title: 'Sign-in blocked on this address',
      message: 'You can still save and move all your progress using the Save / Load File (OneDrive) buttons below.',
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      code,
      title: 'Network error',
      message: 'Could not reach the sign-in service. Check your internet connection and try again.',
    };
  }
  return {
    code: code || 'auth/unknown',
    title: 'Could not sign in',
    message: error?.message || 'Sign-in did not complete. You can try again or save a backup file to OneDrive.',
  };
}
