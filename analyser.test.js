import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyseDraftLocally,
  normalizeFeedbackItems,
  getDraftStats,
  getDefaultGuidanceForCode,
} from './public/shared/analyser.js';
import { getWordBankUsage } from './public/shared/wordBanks.js';
import { parseMetadataFromFilename } from './lib/docxExtractor.js';

test('analyseDraftLocally detects UK SPaG and Business Tier 3 upgrades', () => {
  const sample =
    'Costa choses highstreets in the uk so they can get a larger customer base and buy supplies in larger amounts from Columbia.';
  const items = analyseDraftLocally(sample, 'Business & Enterprise');

  const codes = items.map((i) => i.code);
  assert.ok(codes.includes('SP'));
  assert.ok(codes.includes('C'));
  assert.ok(codes.includes('UP'));
  assert.ok(items.some((i) => i.snippet === 'Columbia' && i.code === 'SP'));
  assert.ok(items.some((i) => i.snippet.toLowerCase() === 'get a larger customer base' && i.code === 'UP'));
});

test('analyseDraftLocally adapts Tier 3 suggestions to IT / Computing', () => {
  const sample =
    'The system needs to scramble the data so hackers cannot read it and handle more users without slow delay.';
  const items = analyseDraftLocally(sample, 'IT / Computing');

  assert.ok(items.some((i) => i.code === 'UP' && i.model.includes('encryption')));
  assert.ok(items.some((i) => i.code === 'UP' && i.model.includes('scalability')));
  assert.ok(items.some((i) => i.code === 'UP' && i.model.includes('latency')));
});

test('getWordBankUsage distinguishes used Tier 3 terms from everyday upgrades', () => {
  const text = 'Our cloud platform ensures encryption and needs to handle more users during peak hours.';
  const usage = getWordBankUsage(text, 'IT / Computing');

  const enc = usage.find((u) => u.term === 'encryption');
  const scale = usage.find((u) => u.term === 'scalability');
  assert.equal(enc.used, true);
  assert.equal(scale.used, false);
  assert.equal(scale.matchedEveryday, 'handle more users');
});

test('normalizeFeedbackItems filters hallucinated snippets and deduplicates', () => {
  const text = 'Costa operates in the uk and imports from Columbia.';
  const normalized = normalizeFeedbackItems(
    [
      { code: 'SP', snippet: 'Columbia', model: 'Colombia', action: 'Rewrite 3x' },
      { code: 'SP', snippet: 'columbia', model: 'Duplicate', action: 'Dup' },
      { code: 'SP', snippet: 'not in text', model: 'Should drop', action: 'Drop' },
      { code: 'INVALID', snippet: 'uk', model: 'UK', action: '' },
    ],
    text,
    'test'
  );

  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].snippet, 'Columbia');
  assert.equal(normalized[1].code, 'SP'); // fallback from INVALID
  assert.ok(normalized[1].action.length > 0);
});

test('getDraftStats counts words and paragraphs accurately', () => {
  const stats = getDraftStats('Paragraph one has five words.\n\nParagraph two has four.');
  assert.equal(stats.paragraphCount, 2);
  assert.equal(stats.wordCount, 9);
  assert.equal(getDraftStats('   ').wordCount, 0);
});

test('getDefaultGuidanceForCode returns sensible defaults for each code', () => {
  const sp = getDefaultGuidanceForCode('SP', 'recieve');
  assert.match(sp.action, /3x/i);
  const up = getDefaultGuidanceForCode('UP', 'busy places');
  assert.match(up.model, /Tier 3/i);
});

test('parseMetadataFromFilename extracts student name and unit code', () => {
  const meta = parseMetadataFromFilename('Sam_Patel_Unit_2_P1_M1.docx');
  assert.match(meta.studentName, /Sam Patel/i);
  assert.match(meta.unitCode, /Unit 2/i);
});

test('analyseDraftLocally marks ordinary real-world student work across spelling, contractions, tense, capitals, and punctuation', () => {
  const realStudentWork =
    'yesterday i went to london on monday and buyed some apples. they was realy nice and i didnt have enuf money';
  const items = analyseDraftLocally(realStudentWork, 'General Coursework', 'ks3');
  const codes = new Set(items.map((i) => i.code));

  assert.ok(items.length >= 6, `Expected at least 6 feedback items, got ${items.length}`);
  assert.ok(codes.has('SP'), 'Should flag spelling mistakes (realy, enuf)');
  assert.ok(codes.has('T'), 'Should flag irregular past tense / agreement (buyed, they was)');
  assert.ok(codes.has('P'), 'Should flag missing apostrophe (didnt) and missing final full stop');
  assert.ok(codes.has('C'), 'Should flag lowercase sentence start, pronoun i, london, monday');
});

test('normalizeFeedbackItems handles AI code aliases and curly-quote snippets cleanly', () => {
  const text = 'Furthermore, the company’s strategy didn’t work in london.';
  const normalized = normalizeFeedbackItems(
    [
      { code: '✓✓', snippet: 'Furthermore', model: 'Strong connective', action: 'Keep using!' },
      { code: 'P', snippet: "\"company's\"", model: 'Check apostrophe', action: 'Check punctuation.' },
      { code: 'C', snippet: 'london', model: 'London', action: 'Capitalise London.' },
    ],
    text,
    'ai'
  );

  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].code, 'Double Tick');
  assert.equal(normalized[1].snippet, 'company’s');
  assert.equal(normalized[2].code, 'C');
});

test('findSnippetRanges matches standalone words and exact-case capitals without hijacking substrings', async () => {
  const { findSnippetRanges } = await import('./public/shared/analyser.js');
  const para = 'In this class i went to the UK and uk shops.';
  const ranges = findSnippetRanges(para, [
    { id: '1', code: 'C', snippet: 'i', model: 'I', action: 'Cap I' },
    { id: '2', code: 'C', snippet: 'uk', model: 'UK', action: 'Cap UK' },
  ]);

  assert.equal(ranges.length, 2);
  assert.equal(para.slice(ranges[0].start, ranges[0].end), 'i');
  assert.equal(ranges[0].start, para.indexOf(' i ') + 1);
  assert.equal(para.slice(ranges[1].start, ranges[1].end), 'uk');
  assert.equal(ranges[1].start, para.indexOf(' uk ') + 1);
});

test('reconcileItemsForDraftChange clears stale targets when text is replaced or emptied, and keeps matching targets during minor edits', async () => {
  const { reconcileItemsForDraftChange } = await import('./public/shared/analyser.js');
  const oldItems = [
    { id: '1', code: 'SP', snippet: 'buisness', model: 'business', action: 'Rewrite 3x' },
  ];

  // Minor edit keeping the marked word preserves existing targets
  const kept = reconcileItemsForDraftChange(oldItems, 'The buisness grew quickly in 2025.');
  assert.equal(kept.items.length, 1);
  assert.equal(kept.clearedStale, false);

  // Replacing draft with totally different student text clears stale targets and resets auto-mark
  const replaced = reconcileItemsForDraftChange(oldItems, 'yesterday i went to london and buyed apples');
  assert.equal(replaced.items.length, 0);
  assert.equal(replaced.clearedStale, true);
  assert.equal(replaced.shouldResetAutoMark, true);

  // Clearing text clears targets and resets auto-mark
  const cleared = reconcileItemsForDraftChange(oldItems, '   ');
  assert.equal(cleared.items.length, 0);
  assert.equal(cleared.clearedStale, true);
  assert.equal(cleared.shouldResetAutoMark, true);
});


