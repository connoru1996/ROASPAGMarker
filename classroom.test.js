import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_POLICY,
  SEED_CLASS_ROSTER,
  getPolicyMap,
  upsertRosterRecord,
  aggregateClassSpag,
  generateStarterSlide,
} from './public/shared/classroom.js';

const TEST_ROSTER_FIXTURE = [
  {
    id: 'test-1',
    studentName: 'Learner A',
    studentEmail: 'a@school.org.uk',
    unitCode: 'Unit 1 - P1',
    subject: 'Business & Enterprise',
    status: 'Marked',
    rawText: 'Text A',
    items: [
      { id: 'a-1', code: 'SP', snippet: 'buisness', model: 'business', action: 'Rewrite 3x' },
      { id: 'a-2', code: 'SP', snippet: 'centers', model: 'centres', action: 'Rewrite 3x' },
      { id: 'a-3', code: 'C', snippet: 'uk', model: 'UK', action: 'Capitalise' },
      { id: 'a-4', code: 'UP', snippet: 'buy supplies in larger amounts', model: 'economies of scale', action: 'Upgrade' },
      { id: 'a-5', code: 'Double Tick', snippet: 'Clear market analysis', model: 'Strong structure', action: 'Keep this up' },
    ],
  },
  {
    id: 'test-2',
    studentName: 'Learner B',
    studentEmail: 'b@school.org.uk',
    unitCode: 'Unit 1 - P1',
    subject: 'Business & Enterprise',
    status: 'DIRT Complete',
    rawText: 'Text B',
    items: [
      { id: 'b-1', code: 'SP', snippet: 'centers', model: 'centres', action: 'Rewrite 3x' },
      { id: 'b-2', code: 'C', snippet: 'uk', model: 'UK', action: 'Capitalise' },
      { id: 'b-3', code: 'Double Tick', snippet: 'Accurate Tier 3 application', model: 'Excellent terminology', action: 'Model work' },
    ],
  },
];

test('SEED_CLASS_ROSTER starts empty with no pre-loaded example learners', () => {
  assert.deepEqual(SEED_CLASS_ROSTER, []);
});

test('aggregateClassSpag calculates class-wide totals, frequencies, and spotlights accurately', () => {
  const summary = aggregateClassSpag(TEST_ROSTER_FIXTURE, DEFAULT_POLICY);

  assert.equal(summary.totalStudents, 2);
  assert.equal(summary.dirtCompleteCount, 1);
  assert.equal(summary.totalDoubleTicks, 2);
  assert.equal(summary.totalActionTargets, 6);
  assert.equal(summary.topErrorCode.code, 'SP');
  assert.equal(summary.topErrorCode.count, 3);
  assert.ok(summary.recurringSnippets.some((s) => s.snippet === 'uk' && s.count === 2));
  assert.equal(summary.modelSpotlights.length, 2);
});

test('generateStarterSlide builds numbered tasks and copyable plain text from top class errors', () => {
  const summary = aggregateClassSpag(TEST_ROSTER_FIXTURE, DEFAULT_POLICY);
  const slide = generateStarterSlide(summary, 'Business & Enterprise');

  assert.match(slide.title, /Do Now/);
  assert.equal(slide.tasks.length, 3);
  assert.equal(slide.tasks[0].code, 'SP');
  assert.ok(slide.spotlight);
  assert.match(slide.plainText, /Anonymous Model Work Spotlight/);
});

test('upsertRosterRecord updates existing learner by id and prepends new learners', () => {
  const { roster: afterUpdate } = upsertRosterRecord(TEST_ROSTER_FIXTURE, {
    ...TEST_ROSTER_FIXTURE[0],
    status: 'DIRT Complete',
  });
  assert.equal(afterUpdate.length, 2);
  assert.equal(afterUpdate[0].status, 'DIRT Complete');

  const { roster: afterInsert, savedRecord } = upsertRosterRecord(afterUpdate, {
    studentName: 'Learner C',
    unitCode: 'Unit 2 - P2',
    subject: 'IT / Computing',
    rawText: 'Draft text',
    items: [],
  });
  assert.equal(afterInsert.length, 3);
  assert.equal(afterInsert[0].id, savedRecord.id);
  assert.equal(afterInsert[0].studentName, 'Learner C');
});

test('getPolicyMap supports custom department marking codes with theme colors', () => {
  const customPolicy = [
    ...DEFAULT_POLICY,
    {
      code: 'M1',
      display: 'M1',
      name: 'Merit Analysis',
      shortRule: 'Merit Analysis',
      studentHint: 'Add deeper analysis for M1.',
      color: 'indigo',
      defaultModel: 'Link to Merit criterion M1.',
      defaultAction: 'Add analytical impact in green pen.',
      isPositive: false,
      builtIn: false,
    },
  ];
  const map = getPolicyMap(customPolicy);
  assert.equal(map.M1.name, 'Merit Analysis');
  assert.equal(map.M1.canvasBorder, '#6366f1');
  assert.match(map.M1.badge, /indigo/);
});
