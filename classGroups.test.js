import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CLASSES_ID,
  DEFAULT_SUBJECT,
  upsertClassGroup,
  deleteClassGroup,
  filterRosterByClassGroup,
  getClassGroupCounts,
  normalizeTeacherPrefs,
  parseClassStudentList,
} from './public/shared/classGroups.js';
import { upsertRosterRecord, aggregateClassSpag, generateStarterSlide } from './public/shared/classroom.js';

test('upsertClassGroup creates valid groups, rejects blanks/duplicates, and allows updates', () => {
  const emptyRes = upsertClassGroup([], { name: '   ' });
  assert.equal(emptyRes.savedGroup, null);
  assert.ok(emptyRes.error);

  const first = upsertClassGroup([], {
    name: '  8A   Computing ',
    keyStage: 'ks3',
    subject: 'IT / Computing',
    defaultTask: 'Cybersecurity Essay',
  });
  assert.equal(first.error, null);
  assert.equal(first.savedGroup.name, '8A Computing');
  assert.equal(first.savedGroup.keyStage, 'ks3');
  assert.equal(first.savedGroup.subject, 'IT / Computing');
  assert.equal(first.savedGroup.defaultTask, 'Cybersecurity Essay');

  // Case-insensitive duplicate rejected
  const dup = upsertClassGroup(first.groups, { name: '8a computing', keyStage: 'gcse' });
  assert.equal(dup.savedGroup, null);
  assert.match(dup.error, /already exists/i);

  // Updating by existing id succeeds
  const updated = upsertClassGroup(first.groups, {
    id: first.savedGroup.id,
    name: '8A Computing',
    keyStage: 'gcse',
    subject: 'IT / Computing',
    defaultTask: 'Paper 2 Algorithms',
  });
  assert.equal(updated.error, null);
  assert.equal(updated.groups.length, 1);
  assert.equal(updated.savedGroup.keyStage, 'gcse');
  assert.equal(updated.savedGroup.defaultTask, 'Paper 2 Algorithms');
});

test('filterRosterByClassGroup and getClassGroupCounts isolate classes and deleteClassGroup preserves learners', () => {
  const g1 = upsertClassGroup([], { name: 'Year 5 Oak', keyStage: 'ks2', subject: 'General Coursework' }).savedGroup;
  const g2 = upsertClassGroup([g1], { name: '10B Business', keyStage: 'gcse', subject: 'Business & Enterprise' }).savedGroup;
  const groups = [g1, g2];

  let roster = [];
  roster = upsertRosterRecord(roster, {
    id: 's1',
    studentName: 'Samira',
    classGroupId: g1.id,
    keyStage: 'ks2',
    items: [{ id: '1', code: 'SP', snippet: 'freind', model: 'friend', action: '3x' }],
  }).roster;
  roster = upsertRosterRecord(roster, {
    id: 's2',
    studentName: 'Alex',
    classGroupId: g2.id,
    keyStage: 'gcse',
    items: [{ id: '2', code: 'UP', snippet: 'make money', model: 'revenue streams', action: 'upgrade' }],
  }).roster;
  roster = upsertRosterRecord(roster, {
    id: 's3',
    studentName: 'Jordan',
    classGroupId: '',
    keyStage: 'gcse',
    items: [],
  }).roster;

  assert.equal(filterRosterByClassGroup(roster, ALL_CLASSES_ID).length, 3);
  assert.equal(filterRosterByClassGroup(roster, g1.id).length, 1);
  assert.equal(filterRosterByClassGroup(roster, g1.id)[0].studentName, 'Samira');
  assert.equal(filterRosterByClassGroup(roster, 'unassigned').length, 1);

  const counts = getClassGroupCounts(roster, groups);
  assert.equal(counts.all, 3);
  assert.equal(counts.byGroupId[g1.id], 1);
  assert.equal(counts.byGroupId[g2.id], 1);
  assert.equal(counts.unassigned, 1);

  // Scoped starter slide reflects only g1
  const g1Summary = aggregateClassSpag(filterRosterByClassGroup(roster, g1.id));
  const g1Slide = generateStarterSlide(g1Summary, g1.name);
  assert.match(g1Slide.title, /Year 5 Oak/);
  assert.equal(g1Summary.totalStudents, 1);
  assert.equal(g1Summary.topErrorCode.code, 'SP');

  // Deleting g1 removes the group but keeps Samira in the roster as unassigned
  const deleted = deleteClassGroup(groups, roster, g1.id);
  assert.equal(deleted.groups.length, 1);
  assert.equal(deleted.roster.length, 3);
  const samira = deleted.roster.find((r) => r.id === 's1');
  assert.equal(samira.classGroupId, '');
});

test('normalizeTeacherPrefs validates teacherName, keyStage, subject, and activeClassGroupId safely', () => {
  const g1 = upsertClassGroup([], { name: '12A Media', keyStage: 'alevel', subject: 'Media Studies' }).savedGroup;

  const valid = normalizeTeacherPrefs(
    {
      teacherName: '  Ms   Carter  ',
      keyStage: 'alevel',
      subject: 'Media Studies',
      activeClassGroupId: g1.id,
      lastTaskTitle: 'Component 1 Analysis',
    },
    [g1]
  );
  assert.equal(valid.teacherName, 'Ms Carter');
  assert.equal(valid.keyStage, 'alevel');
  assert.equal(valid.subject, 'Media Studies');
  assert.equal(valid.activeClassGroupId, g1.id);
  assert.equal(valid.lastTaskTitle, 'Component 1 Analysis');

  const sanitized = normalizeTeacherPrefs(
    {
      teacherName: '',
      keyStage: 'invalid-ks',
      subject: 'Unknown Subject',
      activeClassGroupId: 'grp-deleted',
      lastTaskTitle: '  Paper 1  ',
    },
    [g1]
  );
  assert.equal(sanitized.teacherName, '');
  assert.equal(sanitized.keyStage, 'gcse');
  assert.equal(sanitized.subject, DEFAULT_SUBJECT);
  assert.equal(sanitized.activeClassGroupId, '');
  assert.equal(sanitized.lastTaskTitle, 'Paper 1');
});

test('parseClassStudentList parses plain names, CSV, Excel TSV, angle emails, and deduplicates', () => {
  const raw = [
    '1. Maya Lin, maya@school.org.uk',
    'Noah Patel\tnoah@school.org.uk',
    'Grace Okafor <grace@school.org.uk>',
    '- Samira Khan',
    'maya lin, duplicate@school.org.uk',
    '   ',
  ].join('\n');

  const students = parseClassStudentList(raw);
  assert.equal(students.length, 4);
  assert.deepEqual(students[0], { name: 'Maya Lin', email: 'maya@school.org.uk' });
  assert.deepEqual(students[1], { name: 'Noah Patel', email: 'noah@school.org.uk' });
  assert.deepEqual(students[2], { name: 'Grace Okafor', email: 'grace@school.org.uk' });
  assert.deepEqual(students[3], { name: 'Samira Khan', email: '' });

  const { savedGroup } = upsertClassGroup([], {
    name: '8B Computing',
    keyStage: 'ks3',
    subject: 'IT / Computing',
    students,
  });
  assert.equal(savedGroup.students.length, 4);
  assert.equal(savedGroup.students[1].email, 'noah@school.org.uk');
});
