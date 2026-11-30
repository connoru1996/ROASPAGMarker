import { DEFAULT_KEY_STAGE, getKeyStagePreset, isValidKeyStage } from './keyStages.js';

export const COLOR_THEMES = {
  rose: {
    name: 'Rose',
    badge: 'bg-rose-100 text-rose-800 border-rose-300',
    ribbon: 'bg-rose-100 text-rose-800 border-rose-200',
    card: 'bg-rose-50 border-rose-200 text-rose-800',
    bar: 'bg-rose-500',
    highlight: 'bg-rose-100/90 text-rose-950 border-b-2 border-rose-500 px-1 rounded',
    canvasBg: '#ffe4e6',
    canvasBorder: '#f43f5e',
    canvasText: '#881337',
  },
  orange: {
    name: 'Orange',
    badge: 'bg-orange-100 text-orange-800 border-orange-300',
    ribbon: 'bg-orange-100 text-orange-800 border-orange-200',
    card: 'bg-orange-50 border-orange-200 text-orange-800',
    bar: 'bg-orange-500',
    highlight: 'bg-orange-100/90 text-orange-950 border-b-2 border-orange-500 px-1 rounded',
    canvasBg: '#ffedd5',
    canvasBorder: '#f97316',
    canvasText: '#7c2d12',
  },
  indigo: {
    name: 'Indigo',
    badge: 'bg-indigo-100 text-indigo-800 border-indigo-300',
    ribbon: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    card: 'bg-indigo-50 border-indigo-200 text-indigo-800',
    bar: 'bg-indigo-500',
    highlight: 'bg-indigo-100/90 text-indigo-950 border-b-2 border-indigo-500 px-1 rounded',
    canvasBg: '#e0e7ff',
    canvasBorder: '#6366f1',
    canvasText: '#312e81',
  },
  purple: {
    name: 'Purple',
    badge: 'bg-purple-100 text-purple-800 border-purple-300',
    ribbon: 'bg-purple-100 text-purple-800 border-purple-200',
    card: 'bg-purple-50 border-purple-200 text-purple-800',
    bar: 'bg-purple-500',
    highlight: 'bg-purple-100/90 text-purple-950 border-b-2 border-purple-500 px-1 rounded',
    canvasBg: '#f3e8ff',
    canvasBorder: '#a855f7',
    canvasText: '#581c87',
  },
  emerald: {
    name: 'Emerald',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    ribbon: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    card: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    bar: 'bg-emerald-500',
    highlight: 'bg-emerald-100/90 text-emerald-950 border-b-2 border-emerald-500 px-1 rounded',
    canvasBg: '#d1fae5',
    canvasBorder: '#10b981',
    canvasText: '#064e3b',
  },
  sky: {
    name: 'Sky',
    badge: 'bg-sky-100 text-sky-800 border-sky-300',
    ribbon: 'bg-sky-100 text-sky-800 border-sky-200',
    card: 'bg-sky-50 border-sky-200 text-sky-800',
    bar: 'bg-sky-500',
    highlight: 'bg-sky-100/90 text-sky-950 border-b-2 border-sky-500 px-1 rounded',
    canvasBg: '#e0f2fe',
    canvasBorder: '#0ea5e9',
    canvasText: '#0c4a6e',
  },
  teal: {
    name: 'Teal',
    badge: 'bg-teal-100 text-teal-800 border-teal-300',
    ribbon: 'bg-teal-100 text-teal-800 border-teal-200',
    card: 'bg-teal-50 border-teal-200 text-teal-800',
    bar: 'bg-teal-500',
    highlight: 'bg-teal-100/90 text-teal-950 border-b-2 border-teal-500 px-1 rounded',
    canvasBg: '#ccfbf1',
    canvasBorder: '#14b8a6',
    canvasText: '#134e4a',
  },
  red: {
    name: 'Red',
    badge: 'bg-red-100 text-red-800 border-red-300',
    ribbon: 'bg-red-100 text-red-800 border-red-200',
    card: 'bg-red-50 border-red-200 text-red-800',
    bar: 'bg-red-500',
    highlight: 'bg-red-100/90 text-red-950 border-b-2 border-red-500 px-1 rounded',
    canvasBg: '#fee2e2',
    canvasBorder: '#ef4444',
    canvasText: '#7f1d1d',
  },
  slate: {
    name: 'Slate',
    badge: 'bg-slate-200 text-slate-800 border-slate-400',
    ribbon: 'bg-slate-200 text-slate-800 border-slate-300',
    card: 'bg-slate-100 border-slate-300 text-slate-800',
    bar: 'bg-slate-500',
    highlight: 'bg-slate-200 text-slate-900 border-b-2 border-slate-600 px-1 rounded',
    canvasBg: '#e2e8f0',
    canvasBorder: '#475569',
    canvasText: '#0f172a',
  },
  amber: {
    name: 'Amber',
    badge: 'bg-amber-100 text-amber-900 border-amber-300',
    ribbon: 'bg-amber-100 text-amber-900 border-amber-300',
    card: 'bg-amber-50 border-amber-200 text-amber-900',
    bar: 'bg-amber-500',
    highlight: 'bg-amber-100/90 text-amber-950 border-b-2 border-amber-500 px-1 rounded',
    canvasBg: '#fef3c7',
    canvasBorder: '#f59e0b',
    canvasText: '#78350f',
  },
};

export const DEFAULT_POLICY = [
  {
    code: 'SP',
    display: 'SP',
    name: 'Spelling',
    shortRule: 'Spelling (3x)',
    studentHint: 'Rewrite accurate spelling 3x.',
    color: 'rose',
    defaultModel: 'Check accurate UK spelling',
    defaultAction: 'Rewrite corrected spelling 3x in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: 'P',
    display: 'P',
    name: 'Punctuation',
    shortRule: 'Punctuation',
    studentHint: 'Correct punctuation error.',
    color: 'orange',
    defaultModel: 'Check punctuation (full stops, commas, or apostrophes).',
    defaultAction: 'Correct the punctuation error in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: 'T',
    display: 'T',
    name: 'Tense',
    shortRule: 'Tense',
    studentHint: 'Fix verb tense agreement.',
    color: 'indigo',
    defaultModel: 'Maintain consistent verb tense throughout this paragraph.',
    defaultAction: 'Rewrite this clause in the consistent verb tense in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: 'C',
    display: 'C',
    name: 'Capitals',
    shortRule: 'Capitals',
    studentHint: 'Correct capital letters.',
    color: 'purple',
    defaultModel: 'Capitalise proper noun, acronym, or sentence start.',
    defaultAction: 'Correct capital letters in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: 'Double Tick',
    display: '✓✓',
    name: 'Model Work',
    shortRule: 'Model Work',
    studentHint: 'Outstanding / model work.',
    color: 'emerald',
    defaultModel: 'Strong subject knowledge and clear analytical structure.',
    defaultAction: 'Model standard achieved — keep this level of detail!',
    isPositive: true,
    builtIn: true,
  },
  {
    code: '?',
    display: '?',
    name: 'Elaborate',
    shortRule: 'Elaborate',
    studentHint: 'Extend & explain your point.',
    color: 'sky',
    defaultModel: 'Explain why or how this leads to a specific impact.',
    defaultAction: 'Extend this sentence using "which leads to..." in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: '^',
    display: '^',
    name: 'Missing Word',
    shortRule: 'Missing Word',
    studentHint: 'Insert the missing word.',
    color: 'teal',
    defaultModel: 'Insert the missing word so the sentence reads fluently.',
    defaultAction: 'Add the missing word in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: 'WW',
    display: 'WW',
    name: 'Wrong Word',
    shortRule: 'Wrong Word',
    studentHint: 'Replace with accurate word.',
    color: 'red',
    defaultModel: 'Choose the accurate word for this context.',
    defaultAction: 'Replace with the accurate word in green pen.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: '//',
    display: '//',
    name: 'New Paragraph',
    shortRule: 'New Paragraph',
    studentHint: 'Start a new paragraph here.',
    color: 'slate',
    defaultModel: 'Start a new paragraph here to separate distinct ideas.',
    defaultAction: 'Split into a new paragraph with a clear topic sentence.',
    isPositive: false,
    builtIn: true,
  },
  {
    code: 'UP',
    display: 'UP',
    name: 'Tier 3 Vocab',
    shortRule: 'Tier 3 Vocab',
    studentHint: 'Use Tier 3 key vocabulary.',
    color: 'amber',
    defaultModel: 'Upgrade to precise Tier 3 subject terminology.',
    defaultAction: 'Rewrite using an upgraded Tier 3 key term in green pen.',
    isPositive: false,
    builtIn: true,
  },
];

export const DEFAULT_COMMENT_BANK = [
  {
    id: 'cb-1',
    code: 'P',
    title: 'Split run-on sentence',
    model: 'Break this run-on sentence into two concise analytical sentences using a full stop.',
    action: 'Add full stops and re-read aloud to check sentence boundaries in green pen.',
  },
  {
    id: 'cb-2',
    code: '?',
    title: 'Link to financial impact',
    model: 'Develop your chain of analysis: how does this affect sales, profit margins, or brand loyalty?',
    action: 'Extend this point using "which leads to... and therefore..." in green pen.',
  },
  {
    id: 'cb-3',
    code: 'UP',
    title: 'Upgrade informal phrasing',
    model: 'Replace conversational wording with precise subject Tier 3 terminology for Merit/Distinction.',
    action: 'Rewrite this phrase using a Tier 3 key term from the word bank in green pen.',
  },
  {
    id: 'cb-4',
    code: 'C',
    title: 'Proper nouns & acronyms',
    model: 'Brand names, countries, and acronyms (e.g., UK, NHS, BBC) always need capitals.',
    action: 'Capitalise all proper nouns and acronyms consistently in green pen.',
  },
  {
    id: 'cb-5',
    code: 'Double Tick',
    title: 'Clear Merit-level comparison',
    model: 'Well-structured comparison supported with specific real-world business examples.',
    action: 'Model standard achieved — replicate this analytical structure in your next criterion.',
  },
  {
    id: 'cb-6',
    code: '//',
    title: 'Separate topic paragraphs',
    model: 'Each new factor (e.g., location, supply chain, competition) should begin in its own paragraph.',
    action: 'Start a new paragraph with a clear topic sentence in green pen.',
  },
];

export const SEED_CLASS_ROSTER = [];

export function sanitizePolicyCode(rawCode = '') {
  return String(rawCode).trim().slice(0, 14);
}

export function getPolicyMap(policyList = DEFAULT_POLICY) {
  const map = {};
  for (const entry of policyList) {
    const theme = COLOR_THEMES[entry.color] || COLOR_THEMES.slate;
    map[entry.code] = {
      ...theme,
      themeName: theme.name,
      ...entry,
      label: `${entry.display || entry.code} (${entry.name})`,
    };
  }
  return map;
}

export function upsertRosterRecord(roster, record) {
  const list = Array.isArray(roster) ? [...roster] : [];
  const id = record.id || `student-${Date.now()}`;
  const safeKeyStage = isValidKeyStage(record.keyStage) ? record.keyStage : DEFAULT_KEY_STAGE;
  const preset = getKeyStagePreset(safeKeyStage);
  const normalized = {
    ...record,
    id,
    classGroupId: typeof record.classGroupId === 'string' ? record.classGroupId.trim() : '',
    keyStage: safeKeyStage,
    studentName: (record.studentName || 'Unnamed Student').trim(),
    studentEmail: (record.studentEmail || '').trim(),
    unitCode: (record.unitCode || preset.labels.defaultTaskTitle).trim(),
    subject: record.subject || 'Business & Enterprise',
    status: record.status || 'Marked',
    rawText: record.rawText || '',
    items: Array.isArray(record.items) ? record.items.map((i) => ({ ...i })) : [],
    updatedAt: record.updatedAt || new Date().toISOString(),
  };

  const idx = list.findIndex((r) => r.id === id);
  if (idx >= 0) {
    list[idx] = normalized;
  } else {
    list.unshift(normalized);
  }
  return { roster: list, savedRecord: normalized };
}

export function aggregateClassSpag(roster = [], policyList = DEFAULT_POLICY) {
  const policyMap = getPolicyMap(policyList);
  const countsByCode = {};
  const snippetCounts = new Map();
  const modelSpotlights = [];

  let totalActionTargets = 0;
  let totalDoubleTicks = 0;
  let dirtCompleteCount = 0;

  for (const student of roster) {
    if (student.status === 'DIRT Complete') dirtCompleteCount++;
    const items = Array.isArray(student.items) ? student.items : [];

    for (const item of items) {
      const policy = policyMap[item.code];
      const isPositive = policy ? Boolean(policy.isPositive) : item.code === 'Double Tick';

      countsByCode[item.code] = (countsByCode[item.code] || 0) + 1;

      if (isPositive) {
        totalDoubleTicks++;
        if (item.snippet && item.model) {
          modelSpotlights.push({
            snippet: item.snippet,
            model: item.model,
            unitCode: student.unitCode || '',
          });
        }
      } else {
        totalActionTargets++;
        const key = `${item.code}::${(item.snippet || '').trim().toLowerCase()}`;
        const existing = snippetCounts.get(key);
        if (existing) {
          existing.count += 1;
        } else if (item.snippet) {
          snippetCounts.set(key, {
            code: item.code,
            snippet: item.snippet,
            model: item.model,
            count: 1,
          });
        }
      }
    }
  }

  const codeBreakdown = Object.entries(countsByCode)
    .map(([code, count]) => {
      const policy = policyMap[code] || {
        ...COLOR_THEMES.slate,
        code,
        display: code,
        name: code,
        shortRule: code,
        color: 'slate',
        isPositive: false,
      };
      return {
        code,
        display: policy.display || code,
        name: policy.name || code,
        shortRule: policy.shortRule || code,
        color: policy.color || 'slate',
        isPositive: Boolean(policy.isPositive),
        count,
        pctOfActions:
          !policy.isPositive && totalActionTargets > 0
            ? Math.round((count / totalActionTargets) * 100)
            : 0,
      };
    })
    .sort((a, b) => b.count - a.count);

  const errorBreakdown = codeBreakdown.filter((c) => !c.isPositive);
  const topErrorCode = errorBreakdown[0] || null;

  const recurringSnippets = [...snippetCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  return {
    totalStudents: roster.length,
    dirtCompleteCount,
    totalActionTargets,
    totalDoubleTicks,
    avgTargetsPerStudent:
      roster.length > 0 ? Number((totalActionTargets / roster.length).toFixed(1)) : 0,
    codeBreakdown,
    errorBreakdown,
    topErrorCode,
    recurringSnippets,
    modelSpotlights: modelSpotlights.slice(0, 3),
  };
}

export function generateStarterSlide(summary, subjectLabel = 'Whole-Class Coursework') {
  const topCodes = (summary.errorBreakdown || []).slice(0, 3);
  const tasks = [];

  topCodes.forEach((entry, idx) => {
    const matchingSnippets = (summary.recurringSnippets || [])
      .filter((s) => s.code === entry.code)
      .slice(0, 3);

    if (entry.code === 'SP') {
      const examples = matchingSnippets.map((s) => `"${s.snippet}"`).join(', ') || 'key coursework spellings';
      tasks.push({
        number: idx + 1,
        code: entry.code,
        display: entry.display,
        heading: `Spelling Fix-It (${entry.count} class flags)`,
        prompt: `Correct these recurring class misspellings in green pen (3x each): ${examples}.`,
      });
    } else if (entry.code === 'UP') {
      const examples =
        matchingSnippets.map((s) => `"${s.snippet}" → ${s.model.split('(')[0].trim()}`).join(' | ') ||
        'Upgrade everyday phrases to Tier 3 vocabulary';
      tasks.push({
        number: idx + 1,
        code: entry.code,
        display: entry.display,
        heading: `Tier 3 Vocabulary Upgrade (${entry.count} opportunities)`,
        prompt: `Rewrite one sentence from your draft upgrading: ${examples}.`,
      });
    } else if (entry.code === 'C') {
      const examples = matchingSnippets.map((s) => `"${s.snippet}"`).join(', ') || 'brand names and acronyms (UK)';
      tasks.push({
        number: idx + 1,
        code: entry.code,
        display: entry.display,
        heading: `Capitalisation Check (${entry.count} class flags)`,
        prompt: `Scan your draft and capitalise proper nouns & acronyms such as ${examples}.`,
      });
    } else if (entry.code === 'P') {
      tasks.push({
        number: idx + 1,
        code: entry.code,
        display: entry.display,
        heading: `Punctuation & Run-On Sentences (${entry.count} class flags)`,
        prompt: `Find your longest sentence and split it into two clear analytical statements using full stops or semicolons.`,
      });
    } else {
      const firstExample = matchingSnippets[0]
        ? ` Example spotted: "${matchingSnippets[0].snippet}" → ${matchingSnippets[0].model}.`
        : '';
      tasks.push({
        number: idx + 1,
        code: entry.code,
        display: entry.display,
        heading: `${entry.name} Focus (${entry.count} class flags)`,
        prompt: `Review all [${entry.display}] tags on your feedback sheet and apply green-pen fixes.${firstExample}`,
      });
    }
  });

  if (tasks.length === 0) {
    tasks.push({
      number: 1,
      code: 'UP',
      display: 'UP',
      heading: 'Whole-Class Literacy Check',
      prompt: 'Save marked learners to the Class Roster to generate tailored starter tasks automatically.',
    });
  }

  const spotlight = summary.modelSpotlights?.[0] || null;
  const title = `Do Now (5 Mins): ${subjectLabel} — SPaG & Tier 3 Fix-It`;
  const subtitle = `Based on ${summary.totalStudents} marked learner${
    summary.totalStudents === 1 ? '' : 's'
  } • ${summary.totalActionTargets} class literacy targets`;

  const plainLines = [
    title,
    subtitle,
    '============================================================',
    ...tasks.map((t) => `${t.number}. [${t.display}] ${t.heading}\n   ${t.prompt}`),
  ];

  if (spotlight) {
    plainLines.push(
      '',
      `Anonymous Model Work Spotlight (✓✓):`,
      `"${spotlight.snippet}" — ${spotlight.model}`
    );
  }

  return {
    title,
    subtitle,
    tasks,
    spotlight,
    plainText: plainLines.join('\n'),
  };
}
