import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAFE_ID_REGEX,
  BLUEPRINT_LIMITS,
  toSafeFirestoreId,
  sanitizeTeacherProfilePayload,
  sanitizeClassGroupPayload,
  sanitizeRosterRecordPayload,
  mergeLocalAndCloudWorkspace,
  classifyAuthError,
} from './public/shared/cloudSync.js';

test('toSafeFirestoreId strips invalid characters and enforces regex + length bounds', () => {
  assert.equal(toSafeFirestoreId('grp-123_abc'), 'grp-123_abc');
  assert.match(toSafeFirestoreId('bad/id$with spaces!@#'), SAFE_ID_REGEX);
  assert.match(toSafeFirestoreId('   '), SAFE_ID_REGEX);
  const longId = 'a'.repeat(300);
  const safeLong = toSafeFirestoreId(longId);
  assert.equal(safeLong.length, BLUEPRINT_LIMITS.idMax);
  assert.match(safeLong, SAFE_ID_REGEX);
});

test('sanitizeTeacherProfilePayload enforces blueprint field bounds and strips shadow fields', () => {
  const payload = sanitizeTeacherProfilePayload(
    {
      teacherName: 'Ms Carter '.repeat(20),
      email: 'carter@school.org.uk',
      defaultKeyStage: 'invalid_stage',
      defaultSubject: 'IT / Computing',
      activeClassGroupId: 'invalid/group/id',
      lastTaskTitle: 'Tudor Essay',
      tutorialDismissed: 1,
      markingPolicy: Array.from({ length: 25 }, (_, i) => ({ code: `C${i}`, name: `Code ${i}` })),
      commentBank: Array.from({ length: 70 }, (_, i) => ({ id: `cb-${i}`, code: 'Sp', title: `Title ${i}` })),
      isAdmin: true, // shadow field must be dropped
    },
    'teacher_uid_123'
  );

  assert.equal(payload.ownerId, 'teacher_uid_123');
  assert.ok(payload.teacherName.length <= BLUEPRINT_LIMITS.teacherNameMax);
  assert.equal(payload.defaultKeyStage, 'gcse');
  assert.equal(payload.defaultSubject, 'IT / Computing');
  assert.equal(payload.activeClassGroupId, '');
  assert.equal(payload.tutorialDismissed, true);
  assert.equal(payload.markingPolicy.length, BLUEPRINT_LIMITS.markingPolicyMax);
  assert.equal(payload.commentBank.length, BLUEPRINT_LIMITS.commentBankMax);
  assert.equal('isAdmin' in payload, false);
});

test('sanitizeClassGroupPayload bounds students list to 60 and enforces safe IDs', () => {
  const payload = sanitizeClassGroupPayload(
    {
      id: '8B Computing!',
      name: '8B Computing',
      keyStage: 'ks3',
      subject: 'Computing & ICT',
      defaultTask: 'Python Loops',
      students: Array.from({ length: 75 }, (_, i) => ({ name: `Student ${i}`, email: `s${i}@school.org` })),
    },
    'uid_1'
  );

  assert.match(payload.id, SAFE_ID_REGEX);
  assert.equal(payload.ownerId, 'uid_1');
  assert.equal(payload.students.length, 60);
  assert.equal(payload.keyStage, 'ks3');
});

test('sanitizeRosterRecordPayload bounds draft text, status enum, and items list', () => {
  const payload = sanitizeRosterRecordPayload(
    {
      id: 'student 1',
      studentName: 'Maya Lin',
      studentEmail: 'maya@school.org.uk',
      classGroupId: 'grp-1',
      keyStage: 'gcse',
      subject: 'English',
      unitCode: 'Macbeth',
      rawText: 'x'.repeat(35000),
      teacherNote: 'y'.repeat(2500),
      status: 'INVALID_STATUS',
      items: Array.from({ length: 120 }, (_, i) => ({ code: 'SP', snippet: `w${i}` })),
    },
    'uid_1'
  );

  assert.match(payload.id, SAFE_ID_REGEX);
  assert.equal(payload.draftText.length, BLUEPRINT_LIMITS.draftTextMax);
  assert.equal(payload.teacherNote.length, BLUEPRINT_LIMITS.teacherNoteMax);
  assert.equal(payload.status, 'Marked');
  assert.equal(payload.items.length, BLUEPRINT_LIMITS.itemsPerRecordMax);
});

test('mergeLocalAndCloudWorkspace promotes local data on first sign-in and backfills Microsoft displayName', () => {
  const result = mergeLocalAndCloudWorkspace({
    local: {
      teacherPrefs: { teacherName: '', keyStage: 'ks3', subject: 'Science', activeClassGroupId: 'grp-1' },
      classGroups: [{ id: 'grp-1', name: '8B Science', keyStage: 'ks3', subject: 'Science', students: [{ name: 'Alex', email: '' }] }],
      roster: [{ id: 'st-1', studentName: 'Alex', classGroupId: 'grp-1', status: 'Marked', items: [] }],
      markingPolicy: [{ code: 'SP', name: 'Spelling' }],
      commentBank: [{ id: 'cb-1', code: 'SP', title: 'Spelling' }],
      tutorialDismissed: true,
    },
    cloud: { profile: null, classGroups: [], roster: [] },
    authUser: { displayName: 'Ms Carter', email: 'carter@school.org.uk' },
  });

  assert.equal(result.isNewCloudProfile, true);
  assert.equal(result.needsUpload, true);
  assert.equal(result.merged.teacherPrefs.teacherName, 'Ms Carter');
  assert.equal(result.groupsToUpload.length, 1);
  assert.equal(result.rosterToUpload.length, 1);
  assert.equal(result.merged.tutorialDismissed, true);
});

test('mergeLocalAndCloudWorkspace merges unsynced local records into existing cloud workspace without duplicates', () => {
  const result = mergeLocalAndCloudWorkspace({
    local: {
      teacherPrefs: { teacherName: 'Local Name', keyStage: 'ks3', subject: 'Science', activeClassGroupId: '' },
      classGroups: [
        { id: 'grp-local-dup', name: '9A History', keyStage: 'ks3', subject: 'History', students: [] },
        { id: 'grp-local-new', name: '10B English', keyStage: 'gcse', subject: 'English', students: [] },
      ],
      roster: [
        { id: 'st-cloud', studentName: 'Old Local Copy', classGroupId: 'grp-local-dup', status: 'Draft', items: [] },
        { id: 'st-local-new', studentName: 'Priya', classGroupId: 'grp-local-dup', status: 'Marked', items: [] },
      ],
      markingPolicy: [],
      commentBank: [],
      tutorialDismissed: false,
    },
    cloud: {
      profile: {
        teacherName: 'Mr Patel',
        defaultKeyStage: 'gcse',
        defaultSubject: 'History',
        activeClassGroupId: 'grp-cloud-1',
        lastTaskTitle: 'Cold War',
        tutorialDismissed: true,
        markingPolicy: [{ code: 'SP', name: 'Spelling' }],
        commentBank: [],
      },
      classGroups: [{ id: 'grp-cloud-1', name: '9A History', keyStage: 'ks3', subject: 'History', students: [] }],
      roster: [{ id: 'st-cloud', studentName: 'Cloud Updated Copy', classGroupId: 'grp-cloud-1', status: 'Sent', draftText: 'Hello world', items: [] }],
    },
    authUser: { displayName: 'Mr Patel', email: 'patel@school.org.uk' },
  });

  assert.equal(result.isNewCloudProfile, false);
  assert.equal(result.merged.teacherPrefs.teacherName, 'Mr Patel');
  assert.equal(result.merged.classGroups.length, 2);
  assert.equal(result.groupsToUpload.length, 1);
  assert.equal(result.groupsToUpload[0].name, '10B English');
  assert.equal(result.rosterToUpload.length, 1);
  assert.equal(result.rosterToUpload[0].id, 'st-local-new');
  // Remapped duplicate class name to cloud class group ID
  assert.equal(result.rosterToUpload[0].classGroupId, 'grp-cloud-1');
  const cloudRec = result.merged.roster.find((r) => r.id === 'st-cloud');
  assert.equal(cloudRec.studentName, 'Cloud Updated Copy');
  assert.equal(cloudRec.rawText, 'Hello world');
});

test('classifyAuthError returns helpful teacher-facing messages for popup and domain errors', () => {
  const blocked = classifyAuthError({ code: 'auth/popup-blocked' });
  assert.match(blocked.message, /pop-ups/i);

  const domainErr = classifyAuthError({ code: 'auth/unauthorized-domain' });
  assert.match(domainErr.message, /OneDrive/i);
});
