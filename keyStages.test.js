import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_KEY_STAGE,
  KEY_STAGE_LIST,
  isValidKeyStage,
  getKeyStagePreset,
} from './public/shared/keyStages.js';
import { analyseDraftLocally, getDefaultGuidanceForCode } from './public/shared/analyser.js';
import { upsertRosterRecord } from './public/shared/classroom.js';

test('KEY_STAGE_LIST covers KS2, KS3, GCSE, A-Level, and BTEC with distinct labels', () => {
  assert.equal(KEY_STAGE_LIST.length, 5);
  assert.equal(isValidKeyStage('ks2'), true);
  assert.equal(isValidKeyStage('btec'), true);
  assert.equal(isValidKeyStage('invalid-stage'), false);

  const ks2 = getKeyStagePreset('ks2');
  const btec = getKeyStagePreset('btec');
  assert.equal(ks2.labels.studentNameLabel, 'Pupil Name');
  assert.equal(ks2.labels.taskLabel, 'Topic / Writing Task');
  assert.equal(btec.labels.taskLabel, 'Unit / Criteria');

  // Unknown keyStage falls back safely to default
  assert.equal(getKeyStagePreset('unknown').id, DEFAULT_KEY_STAGE);
});

test('analyseDraftLocally adapts spelling tone and run-on thresholds to Key Stage preset', () => {
  // 30-word single sentence: triggers KS2 run-on threshold (26), does NOT trigger A-Level (52)
  const thirtyWordSentence =
    'Our freind walked down the lane and saw a big red bus going past the park while the birds were singing loudly in the tall green trees near the school gate.';

  const ks2Items = analyseDraftLocally(thirtyWordSentence, 'General Coursework', 'ks2');
  const alevelItems = analyseDraftLocally(thirtyWordSentence, 'General Coursework', 'alevel');

  const ks2Spelling = ks2Items.find((i) => i.code === 'SP');
  const alevelSpelling = alevelItems.find((i) => i.code === 'SP');
  assert.ok(ks2Spelling);
  assert.ok(alevelSpelling);
  assert.match(ks2Spelling.action, /Practise writing "friend" 3 times/i);
  assert.match(alevelSpelling.action, /Rewrite "friend" 3x/i);

  // Run-on punctuation flag appears in KS2 (threshold 26) but not A-Level (threshold 52)
  assert.equal(ks2Items.some((i) => i.code === 'P'), true);
  assert.equal(alevelItems.some((i) => i.code === 'P'), false);
});

test('getDefaultGuidanceForCode adapts guidance tone for KS2 vs GCSE', () => {
  const ks2Praise = getDefaultGuidanceForCode('Double Tick', 'Great simile', 'ks2');
  const gcsePraise = getDefaultGuidanceForCode('Double Tick', 'Strong evaluation', 'gcse');
  assert.match(ks2Praise.model, /Great writing/i);
  assert.match(gcsePraise.model, /analytical structure/i);
});

test('upsertRosterRecord stores keyStage and uses preset default task title when unitCode is blank', () => {
  const { savedRecord } = upsertRosterRecord([], {
    studentName: 'Amira Jones',
    keyStage: 'ks2',
    unitCode: '',
    subject: 'General Coursework',
    rawText: 'Sample writing.',
    items: [],
  });
  assert.equal(savedRecord.keyStage, 'ks2');
  assert.equal(savedRecord.unitCode, 'Writing Draft');
});
