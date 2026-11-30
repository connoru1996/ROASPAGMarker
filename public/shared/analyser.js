import { getWordBankForSubject } from './wordBanks.js';
import { DEFAULT_KEY_STAGE, getKeyStagePreset } from './keyStages.js';

export const VALID_CODES = ['SP', 'P', 'T', 'C', 'Double Tick', '?', '^', 'WW', '//', 'UP'];

const CODE_ALIAS_MAP = {
  sp: 'SP',
  spelling: 'SP',
  spag: 'SP',
  p: 'P',
  punctuation: 'P',
  t: 'T',
  tense: 'T',
  grammar: 'T',
  c: 'C',
  capitals: 'C',
  capitalisation: 'C',
  capitalization: 'C',
  'double tick': 'Double Tick',
  '✓✓': 'Double Tick',
  '✔✔': 'Double Tick',
  tick: 'Double Tick',
  praise: 'Double Tick',
  model: 'Double Tick',
  '?': '?',
  elaborate: '?',
  detail: '?',
  '^': '^',
  missing: '^',
  ww: 'WW',
  'wrong word': 'WW',
  homophone: 'WW',
  '//': '//',
  paragraph: '//',
  up: 'UP',
  upgrade: 'UP',
  vocab: 'UP',
  vocabulary: 'UP',
};

function normalizePolicyCode(rawCode) {
  if (typeof rawCode !== 'string') return 'SP';
  const trimmed = rawCode.trim();
  if (VALID_CODES.includes(trimmed)) return trimmed;
  return CODE_ALIAS_MAP[trimmed.toLowerCase()] || 'SP';
}

function normalizeMatchText(str) {
  return String(str || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u00A0/g, ' ');
}

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds the exact character range [start, end) of a snippet inside source text,
 * respecting word boundaries for word-like snippets, exact case for capitalisation (C)
 * tags, and curly/straight quote normalization.
 */
export function locateSnippetInText(sourceText, snippet, code = 'SP', occupiedRanges = []) {
  const text = String(sourceText || '');
  const cleanSnippet = String(snippet || '').trim();
  if (!text || !cleanSnippet) return null;

  const normText = normalizeMatchText(text);
  const normSnippet = normalizeMatchText(cleanSnippet);

  const startsWord = /^[A-Za-z0-9]/.test(normSnippet);
  const endsWord = /[A-Za-z0-9]$/.test(normSnippet);
  const escaped = escapeRegExp(normSnippet).replace(/\s+/g, '\\s+');
  const patternStr = `${startsWord ? '\\b' : ''}${escaped}${endsWord ? '\\b' : ''}`;

  const overlapsOccupied = (start, end) =>
    occupiedRanges.some((r) => start < r.end && end > r.start);

  // For Capitalisation (C), prefer exact case only so lowercase "i" or "uk" never highlights "I" or "UK".
  // For all other codes, try exact case first, then case-insensitive.
  const flagPassList = code === 'C' ? ['g'] : ['g', 'gi'];

  for (const flags of flagPassList) {
    const regex = new RegExp(patternStr, flags);
    let match;
    while ((match = regex.exec(normText)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (end > start && !overlapsOccupied(start, end)) {
        return {
          start,
          end,
          matchedText: text.slice(start, end),
        };
      }
      if (match[0].length === 0) regex.lastIndex += 1;
    }
  }

  return null;
}

/**
 * Computes sorted, non-overlapping highlight ranges for a paragraph so HTML rendering
 * never corrupts tags, never nests spans, and respects word boundaries & exact case.
 */
export function findSnippetRanges(paragraphText, items = []) {
  const text = String(paragraphText || '');
  if (!text || !Array.isArray(items) || items.length === 0) return [];

  const sortedItems = [...items].sort((a, b) => (b.snippet || '').length - (a.snippet || '').length);
  const ranges = [];

  for (const item of sortedItems) {
    if (!item || !item.snippet) continue;
    const found = locateSnippetInText(text, item.snippet, item.code, ranges);
    if (found) {
      ranges.push({
        start: found.start,
        end: found.end,
        item,
      });
    }
  }

  return ranges.sort((a, b) => a.start - b.start);
}

export function getDefaultGuidanceForCode(code, snippet = '', keyStage = DEFAULT_KEY_STAGE) {
  const safeSnippet = snippet.trim();
  const preset = getKeyStagePreset(keyStage);
  const isKs2 = preset.id === 'ks2';

  switch (code) {
    case 'SP':
      return {
        model: safeSnippet ? `Check accurate UK spelling of "${safeSnippet}"` : 'Accurate UK spelling',
        action: safeSnippet
          ? preset.analysis.spellingAction(safeSnippet)
          : isKs2
          ? 'Practise writing the corrected spelling 3 times in green pen.'
          : 'Rewrite corrected spelling 3x in green pen.',
      };
    case 'P':
      return {
        model: isKs2
          ? 'Check your punctuation (full stops, capital letters, commas, or apostrophes).'
          : 'Check punctuation (full stops, commas, or apostrophes).',
        action: isKs2
          ? 'Fix the punctuation mark carefully in green pen.'
          : 'Correct the punctuation error in green pen.',
      };
    case 'T':
      return {
        model: isKs2
          ? 'Keep your verbs in the same tense (past or present) all the way through.'
          : 'Maintain consistent verb tense throughout this paragraph.',
        action: isKs2
          ? 'Rewrite this part in the right tense in green pen.'
          : 'Rewrite this clause in the consistent verb tense in green pen.',
      };
    case 'C':
      return {
        model: safeSnippet
          ? `Capitalise proper noun / sentence start ("${safeSnippet}")`
          : 'Capitalise proper noun or sentence start.',
        action: isKs2
          ? 'Add the missing capital letters in green pen.'
          : 'Correct capital letters in green pen.',
      };
    case 'Double Tick':
      return {
        model: isKs2
          ? 'Great writing! Clear sentences and super word choice.'
          : 'Strong subject knowledge and clear analytical structure.',
        action: isKs2
          ? 'Brilliant work — keep writing like this!'
          : 'Model standard achieved — keep this level of detail!',
      };
    case '?':
      return {
        model: isKs2
          ? 'Add more detail here — tell the reader why or how.'
          : 'Explain why or how this leads to a specific impact.',
        action: isKs2
          ? 'Add another sentence starting with "because..." or "so that..." in green pen.'
          : 'Extend this sentence using "which leads to..." in green pen.',
      };
    case '^':
      return {
        model: 'Insert missing word so the sentence reads fluently.',
        action: 'Add the missing word in green pen.',
      };
    case 'WW':
      return {
        model: 'Choose the accurate word for this context.',
        action: 'Replace with the accurate word in green pen.',
      };
    case '//':
      return {
        model: preset.analysis.longParagraphModel,
        action: preset.analysis.longParagraphAction,
      };
    case 'UP':
      return {
        model: isKs2
          ? 'Swap this everyday phrase for a stronger, more precise word.'
          : 'Upgrade to precise Tier 3 subject terminology.',
        action: isKs2
          ? 'Rewrite this phrase using a stronger word in green pen.'
          : 'Rewrite using an upgraded Tier 3 key term in green pen.',
      };
    default:
      return {
        model: 'Review teacher guidance.',
        action: 'Complete correction in green pen.',
      };
  }
}

export function getDraftStats(rawText) {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return { wordCount: 0, paragraphCount: 0, sentenceCount: 0 };
  }
  const words = trimmed.split(/\s+/).filter(Boolean);
  const paragraphs = trimmed.split(/\n+/).filter((p) => p.trim().length > 0);
  const sentences = trimmed.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  return {
    wordCount: words.length,
    paragraphCount: paragraphs.length,
    sentenceCount: sentences.length,
  };
}

export function normalizeFeedbackItems(rawItems, rawText = '', idPrefix = 'item', keyStage = DEFAULT_KEY_STAGE) {
  if (!Array.isArray(rawItems)) return [];
  const seen = new Set();
  const normalized = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const code = normalizePolicyCode(raw.code);
    let snippet = typeof raw.snippet === 'string' ? raw.snippet.trim() : '';
    const model = typeof raw.model === 'string' ? raw.model.trim() : '';
    const action = typeof raw.action === 'string' ? raw.action.trim() : '';

    if (!snippet || !model) continue;

    // Strip accidental surrounding quotes added by AI output if unquoted text matches the draft
    if (rawText) {
      let located = locateSnippetInText(rawText, snippet, code);
      if (!located && /^["'“‘].*["'”’]$/.test(snippet) && snippet.length > 2) {
        const unquoted = snippet.slice(1, -1).trim();
        located = locateSnippetInText(rawText, unquoted, code);
      }
      if (!located) continue;
      snippet = located.matchedText;
    }

    const dedupeKey = `${code}::${snippet.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    normalized.push({
      id: `${idPrefix}-${normalized.length + 1}`,
      code,
      snippet,
      model,
      action: action || getDefaultGuidanceForCode(code, snippet, keyStage).action,
      studentResponse: typeof raw.studentResponse === 'string' ? raw.studentResponse : '',
    });
  }

  return normalized;
}

// =========================================================================
// COMPREHENSIVE UK CLASSROOM SPaG RULE SETS (KS2 – GCSE – A-LEVEL – BTEC)
// =========================================================================

// Common UK student misspellings & US -> UK spellings: [wrongPattern, correction, optionalNote]
const SPELLING_DICTIONARY = [
  ['Columbia', 'Colombia', 'Colombia (South American country)', true],
  ['choses', 'chooses'],
  ['highstreets', 'high streets', 'high streets (two words)'],
  ['buisness|bussiness|busness|buisines', 'business'],
  ['recieve|receve', 'receive'],
  ['beleive|belive', 'believe'],
  ['acheive|achive', 'achieve'],
  ['freind|frend', 'friend'],
  ['freinds|frends', 'friends'],
  ['definately|definatly|definetely|definetly', 'definitely'],
  ['seperate|seperately', 'separate'],
  ['goverment|govement|govenment', 'government'],
  ['enviroment|enviorment', 'environment'],
  ['tehnology|tecnology|techonology', 'technology'],
  ['audiance|audence', 'audience'],
  ['advertisment|advertizement', 'advertisement'],
  ['becouse|becuse|becuase|becasue|beacuse', 'because'],
  ['diffrent|diferent', 'different'],
  ['importent|importnat', 'important'],
  ['thier', 'their'],
  ['untill', 'until'],
  ['tommorow|tomorow|tommorrow', 'tomorrow'],
  ['necesary|neccessary|neccesary', 'necessary'],
  ['accomodate|acommodate', 'accommodate'],
  ['arguement', 'argument'],
  ['begining|beggining', 'beginning'],
  ['commited|comitted', 'committed'],
  ['concious', 'conscious'],
  ['disapoint|dissapoint', 'disappoint'],
  ['disapointed|dissapointed', 'disappointed'],
  ['embarass|embarras', 'embarrass'],
  ['existance', 'existence'],
  ['experiance', 'experience'],
  ['foriegn', 'foreign'],
  ['grammer', 'grammar'],
  ['happend|hapened', 'happened'],
  ['immediatly|imediatly', 'immediately'],
  ['independant', 'independent'],
  ['intresting|intersting', 'interesting'],
  ['knowlege|knowlage', 'knowledge'],
  ['libary', 'library'],
  ['managment', 'management'],
  ['noticable', 'noticeable'],
  ['occured|ocurred', 'occurred'],
  ['occurence|ocurrence', 'occurrence'],
  ['oppurtunity|oppertunity', 'opportunity'],
  ['parliment', 'parliament'],
  ['persistant', 'persistent'],
  ['posession|possesion', 'possession'],
  ['prefered', 'preferred'],
  ['probaly|probally|proberly', 'probably'],
  ['recomend|reccommend', 'recommend'],
  ['refered', 'referred'],
  ['realy|relly', 'really'],
  ['rember|remeber', 'remember'],
  ['resturant|restaraunt', 'restaurant'],
  ['rythm|rythem', 'rhythm'],
  ['similiar|simular', 'similar'],
  ['sincerly', 'sincerely'],
  ['speach', 'speech'],
  ['succesful|successfull|sucessful', 'successful'],
  ['suprise|surprize', 'surprise'],
  ['togeather|togather', 'together'],
  ['truely|truley', 'truly'],
  ['unfortunatly|unfortunatley', 'unfortunately'],
  ['usefull', 'useful'],
  ['weard|wierd', 'weird'],
  ['writting|writeing', 'writing'],
  ['wether', 'whether'],
  ['wich|whitch', 'which'],
  ['whith', 'with'],
  ['shoud|shud', 'should'],
  ['woud|wud', 'would'],
  ['coud|cud', 'could'],
  ['thay', 'they'],
  ['peopel|poeple|peple', 'people'],
  ['studants|stundents', 'students'],
  ['scool|shcool', 'school'],
  ['enuf|enuff|enogh', 'enough'],
  ['teh|hte', 'the'],
  ['taht', 'that'],
  ['adn', 'and'],
  ['beutiful|beautifull', 'beautiful'],
  ['comming', 'coming'],
  ['completly', 'completely'],
  ['desparate', 'desperate'],
  ['excercise', 'exercise'],
  ['finaly', 'finally'],
  ['fourty', 'forty'],
  ['greatful', 'grateful'],
  ['gaurd', 'guard'],
  ['hieght', 'height'],
  ['lonly', 'lonely'],
  ['mispell', 'misspell'],
  ['peice', 'piece'],
  ['priviledge', 'privilege'],
  ['reciept', 'receipt'],
  ['religous', 'religious'],
  ['repitition', 'repetition'],
  ['strenght', 'strength'],
  ['tounge', 'tongue'],
  ['vegtable', 'vegetable'],
  ['vehical', 'vehicle'],
  ['visable', 'visible'],
  ['whent', 'went'],
  ['alway', 'always'],
  ['stoped', 'stopped'],
  ['planed', 'planned'],
  ['droped', 'dropped'],
  ['tryed', 'tried'],
  ['cryed', 'cried'],
  ['studyed', 'studied'],
  ['useing', 'using'],
  ['makeing', 'making'],
  ['takeing', 'taking'],
  ['haveing', 'having'],
  ['giveing', 'giving'],
  ['comeing', 'coming'],
  // US -> UK spellings
  ['centers', 'centres', 'centres (UK spelling)'],
  ['center', 'centre', 'centre (UK spelling)'],
  ['color', 'colour', 'colour (UK spelling)'],
  ['colors', 'colours', 'colours (UK spelling)'],
  ['organization', 'organisation', 'organisation (UK spelling)'],
  ['organizations', 'organisations', 'organisations (UK spelling)'],
  ['behavior', 'behaviour', 'behaviour (UK spelling)'],
  ['favorite', 'favourite', 'favourite (UK spelling)'],
  ['analyze', 'analyse', 'analyse (UK spelling)'],
  ['realize', 'realise', 'realise (UK spelling)'],
  ['utilize', 'utilise', 'utilise (UK spelling)'],
  ['recognize', 'recognise', 'recognise (UK spelling)'],
  ['emphasize', 'emphasise', 'emphasise (UK spelling)'],
  ['summarize', 'summarise', 'summarise (UK spelling)'],
  ['defense', 'defence', 'defence (UK spelling)'],
  ['canceled', 'cancelled', 'cancelled (UK spelling)'],
  ['traveling', 'travelling', 'travelling (UK spelling)'],
  ['modeling', 'modelling', 'modelling (UK spelling)'],
  ['theater', 'theatre', 'theatre (UK spelling)'],
  ['neighbor', 'neighbour', 'neighbour (UK spelling)'],
  ['labor', 'labour', 'labour (UK spelling)'],
  ['honor', 'honour', 'honour (UK spelling)'],
  ['humor', 'humour', 'humour (UK spelling)'],
  ['favor', 'favour', 'favour (UK spelling)'],
  ['flavor', 'flavour', 'flavour (UK spelling)'],
  ['gray', 'grey', 'grey (UK spelling)'],
];

// Missing apostrophes in common contractions (P)
const MISSING_APOSTROPHE_CONTRACTIONS = [
  ['dont', "don't"],
  ['cant', "can't"],
  ['wont', "won't"],
  ['didnt', "didn't"],
  ['doesnt', "doesn't"],
  ['isnt', "isn't"],
  ['arent', "aren't"],
  ['wasnt', "wasn't"],
  ['werent', "weren't"],
  ['hasnt', "hasn't"],
  ['havent', "haven't"],
  ['hadnt', "hadn't"],
  ['couldnt', "couldn't"],
  ['wouldnt', "wouldn't"],
  ['shouldnt', "shouldn't"],
  ['im', "I'm"],
  ['ive', "I've"],
  ['theyre', "they're"],
  ['youre', "you're"],
  ['weve', "we've"],
  ['thats', "that's"],
  ['whats', "what's"],
  ['theres', "there's"],
  ['heres', "here's"],
];

// Irregular past tense & subject-verb agreement errors (T)
const VERB_TENSE_RULES = [
  { regex: /\bbuyed\b/gi, model: 'bought (irregular past tense of "buy")', action: 'Replace "buyed" with "bought" in green pen.' },
  { regex: /\bcatched\b/gi, model: 'caught (irregular past tense of "catch")', action: 'Replace "catched" with "caught" in green pen.' },
  { regex: /\bgoed\b/gi, model: 'went (irregular past tense of "go")', action: 'Replace "goed" with "went" in green pen.' },
  { regex: /\brunned\b/gi, model: 'ran (irregular past tense of "run")', action: 'Replace "runned" with "ran" in green pen.' },
  { regex: /\bteached\b/gi, model: 'taught (irregular past tense of "teach")', action: 'Replace "teached" with "taught" in green pen.' },
  { regex: /\bthinked\b/gi, model: 'thought (irregular past tense of "think")', action: 'Replace "thinked" with "thought" in green pen.' },
  { regex: /\bwrited\b/gi, model: 'wrote (irregular past tense of "write")', action: 'Replace "writed" with "wrote" in green pen.' },
  { regex: /\bmaked\b/gi, model: 'made (irregular past tense of "make")', action: 'Replace "maked" with "made" in green pen.' },
  { regex: /\btaked\b/gi, model: 'took (irregular past tense of "take")', action: 'Replace "taked" with "took" in green pen.' },
  { regex: /\bkeeped\b/gi, model: 'kept (irregular past tense of "keep")', action: 'Replace "keeped" with "kept" in green pen.' },
  { regex: /\bfalled\b/gi, model: 'fell (irregular past tense of "fall")', action: 'Replace "falled" with "fell" in green pen.' },
  { regex: /\bdrawed\b/gi, model: 'drew (irregular past tense of "draw")', action: 'Replace "drawed" with "drew" in green pen.' },
  { regex: /\bbreaked\b/gi, model: 'broke (irregular past tense of "break")', action: 'Replace "breaked" with "broke" in green pen.' },
  { regex: /\bfinded\b/gi, model: 'found (irregular past tense of "find")', action: 'Replace "finded" with "found" in green pen.' },
  { regex: /\beated\b/gi, model: 'ate (irregular past tense of "eat")', action: 'Replace "eated" with "ate" in green pen.' },
  { regex: /\bsleeped\b/gi, model: 'slept (irregular past tense of "sleep")', action: 'Replace "sleeped" with "slept" in green pen.' },
  { regex: /\bdrived\b/gi, model: 'drove (irregular past tense of "drive")', action: 'Replace "drived" with "drove" in green pen.' },
  { regex: /\bspeaked\b/gi, model: 'spoke (irregular past tense of "speak")', action: 'Replace "speaked" with "spoke" in green pen.' },
  { regex: /\btelled\b/gi, model: 'told (irregular past tense of "tell")', action: 'Replace "telled" with "told" in green pen.' },
  { regex: /\bfeeled\b/gi, model: 'felt (irregular past tense of "feel")', action: 'Replace "feeled" with "felt" in green pen.' },
  { regex: /\bwe\s+was\b/gi, model: 'we were (subject-verb agreement)', action: 'Change "we was" to "we were" in green pen.' },
  { regex: /\bthey\s+was\b/gi, model: 'they were (subject-verb agreement)', action: 'Change "they was" to "they were" in green pen.' },
  { regex: /\byou\s+was\b/gi, model: 'you were (subject-verb agreement)', action: 'Change "you was" to "you were" in green pen.' },
  { regex: /\b(he|she|it)\s+were\b/gi, model: 'Use "was" with singular subjects (he/she/it was).', action: 'Change "were" to "was" in green pen.' },
  { regex: /\b(they|we)\s+is\b/gi, model: 'Use "are" with plural subjects (they/we are).', action: 'Change "is" to "are" in green pen.' },
  { regex: /\b(he|she|it)\s+don['’]?t\b/gi, model: "Use \"doesn't\" with singular subjects (he/she/it doesn't).", action: "Change \"don't\" to \"doesn't\" in green pen." },
  { regex: /\bi\s+is\b/gi, model: 'I am (subject-verb agreement)', action: 'Change "I is" to "I am" in green pen.' },
];

// Wrong Word / Homophone / Informal Register Rules (WW)
const WRONG_WORD_RULES = [
  { regex: /\bwhich is when it first started\b/gi, model: 'which is where it first started', action: 'Replace "when" (time) with "where" (place) in green pen.' },
  { regex: /\bcoffee form warm\b/gi, model: 'coffee from warm', action: 'Replace "form" with "from" in green pen.' },
  { regex: /\btheir\s+(?:is|are|was|were)\b/gi, model: 'Use "there" (location/existence) instead of "their" (possession).', action: 'Replace "their" with "there" in green pen.' },
  { regex: /\b(could|would|should|might|must)\s+of\b/gi, model: 'Use "have" instead of "of" (e.g. could have / should have).', action: 'Replace "of" with "have" in green pen.' },
  { regex: /\balot\b/gi, model: 'a lot (two words)', action: 'Replace "alot" with "a lot" (two words) in green pen.' },
  { regex: /\bto\s+(much|many)\b/gi, model: 'too much / too many ("too" means excessive)', action: 'Replace "to" with "too" in green pen.' },
  { regex: /\b(better|more|bigger|smaller|faster|slower|worse|less|higher|lower|greater)\s+then\b/gi, model: 'Use "than" for comparisons (not "then").', action: 'Replace "then" with "than" in green pen.' },
  { regex: /\bmore\s+(better|easier|bigger|smaller|faster|worse)\b/gi, model: 'Avoid double comparatives (use "better / easier / bigger" alone).', action: 'Remove "more" before the comparative adjective in green pen.' },
  { regex: /\byour\s+(welcome|going|doing|making|trying)\b/gi, model: "Use \"you're\" (you are) instead of \"your\".", action: "Replace \"your\" with \"you're\" in green pen." },
  { regex: /\b(will|to|could|might)\s+loose\b/gi, model: 'lose (verb) — "loose" means not tight.', action: 'Replace "loose" with "lose" in green pen.' },
  { regex: /\b(will|to|could|might)\s+effect\b/gi, model: 'affect (verb) — "effect" is usually a noun.', action: 'Replace "effect" with "affect" in green pen.' },
  { regex: /\ba\s+(apple|elephant|idea|example|umbrella|essay|animal|island|orange|ocean|hour|honest)\b/gi, model: 'Use "an" before a vowel sound.', action: 'Change "a" to "an" in green pen.' },
  { regex: /\bgonna\b/gi, model: 'going to (formal written English)', action: 'Replace informal "gonna" with "going to" in green pen.' },
  { regex: /\bwanna\b/gi, model: 'want to (formal written English)', action: 'Replace informal "wanna" with "want to" in green pen.' },
  { regex: /\bgotta\b/gi, model: 'have to / must (formal written English)', action: 'Replace informal "gotta" with "have to" in green pen.' },
  { regex: /\bkinda\b/gi, model: 'somewhat / kind of (formal written English)', action: 'Replace informal "kinda" with formal phrasing in green pen.' },
  { regex: /\btho\b/gi, model: 'though (full standard spelling)', action: 'Replace "tho" with "though" in green pen.' },
  { regex: /\bcuz\b|\bcos\b/gi, model: 'because (formal written English)', action: 'Replace informal slang with "because" in green pen.' },
  { regex: /\bu\b/g, model: 'you (avoid text-speak in formal writing)', action: 'Replace "u" with "you" in green pen.' },
  { regex: /\bur\b/gi, model: 'your / you are (avoid text-speak)', action: 'Replace "ur" with "your" in green pen.' },
  { regex: /\b(omg|lol|idk|tbh)\b/gi, model: 'Use formal academic phrasing rather than text abbreviations.', action: 'Rewrite this expression in formal English in green pen.' },
];

// Proper nouns & acronyms that must be capitalised (case-sensitive lowercase matches -> C)
const PROPER_NOUN_CAPITALS = [
  ['uk', 'UK (acronym requires capitals)'],
  ['usa', 'USA (acronym requires capitals)'],
  ['costa', 'Costa (proper noun / brand)'],
  ['rainforest alliance', 'Rainforest Alliance'],
  ['cafe Nero', 'Caffè Nero'],
  ['monday', 'Monday (days of the week need a capital letter)'],
  ['tuesday', 'Tuesday (days of the week need a capital letter)'],
  ['wednesday', 'Wednesday (days of the week need a capital letter)'],
  ['thursday', 'Thursday (days of the week need a capital letter)'],
  ['friday', 'Friday (days of the week need a capital letter)'],
  ['saturday', 'Saturday (days of the week need a capital letter)'],
  ['sunday', 'Sunday (days of the week need a capital letter)'],
  ['january', 'January (months need a capital letter)'],
  ['february', 'February (months need a capital letter)'],
  ['april', 'April (months need a capital letter)'],
  ['june', 'June (months need a capital letter)'],
  ['july', 'July (months need a capital letter)'],
  ['august', 'August (months need a capital letter)'],
  ['september', 'September (months need a capital letter)'],
  ['october', 'October (months need a capital letter)'],
  ['november', 'November (months need a capital letter)'],
  ['december', 'December (months need a capital letter)'],
  ['england', 'England (proper noun — country)'],
  ['scotland', 'Scotland (proper noun — country)'],
  ['wales', 'Wales (proper noun — country)'],
  ['britain', 'Britain (proper noun — country)'],
  ['london', 'London (proper noun — city)'],
  ['europe', 'Europe (proper noun — continent)'],
  ['america', 'America (proper noun — country/continent)'],
  ['english', 'English (proper noun — language/subject)'],
  ['french', 'French (proper noun — language/nationality)'],
  ['spanish', 'Spanish (proper noun — language/nationality)'],
  ['german', 'German (proper noun — language/nationality)'],
  ['christmas', 'Christmas (proper noun — holiday)'],
  ['easter', 'Easter (proper noun — holiday)'],
];

// Specific legacy + general punctuation / elaboration / model patterns
const EXTRA_PATTERN_RULES = [
  { regex: /\bcompanies'\s+costa\b/gi, code: 'P', model: 'companies, Costa (comma needed, not possessive apostrophe)', action: 'Replace the apostrophe with a comma after "companies".' },
  { regex: /\battract locals and tourists\b/gi, code: 'P', model: 'attract locals and tourists. (Full stop needed)', action: 'Add full stops to split up long run-on sentences.' },
  { regex: /\bbuild a stronger brand\b/gi, code: '?', model: 'How does a stronger global brand benefit Costa financially (e.g., customer loyalty, premium pricing)?', action: 'Extend this sentence using "which leads to..." in green pen.' },
  { regex: /\bCosta has many competitors in the field\b/gi, code: 'Double Tick', model: 'Strong multi-tier competitor comparison (global rivals, high-street chains, and independent cafés).', action: 'Model standard achieved — keep this structure!' },
  // General vague phrases needing elaboration (?)
  { regex: /\b(?:it|this)\s+(?:is|was)\s+(?:very\s+)?(?:good|bad|nice)\b/gi, code: '?', model: 'Explain specifically WHY this is effective or problematic with evidence.', action: 'Extend with "because..." and a concrete reason in green pen.' },
  { regex: /\b(?:a lot of things|stuff like that|things like that)\b/gi, code: '?', model: 'Replace vague phrasing with specific examples or key details.', action: 'Name 2 specific examples instead of general phrasing in green pen.' },
];

const STRONG_CONNECTIVES_REGEX =
  /\b(Furthermore|Consequently|Nevertheless|Moreover|In addition|On the other hand|As a result|In conclusion|Significantly|Alternatively),?\b/;

export function analyseDraftLocally(text, subject = 'Business & Enterprise', keyStage = DEFAULT_KEY_STAGE) {
  if (!text || !text.trim()) return [];
  const preset = getKeyStagePreset(keyStage);
  const rawFound = [];

  // 1. Spelling Dictionary (SP) — UK spelling & high-frequency classroom typos
  for (const [pattern, correction, customModel, caseSensitive] of SPELLING_DICTIONARY) {
    const regex = new RegExp(`\\b(?:${pattern})\\b`, caseSensitive ? 'g' : 'gi');
    const match = text.match(regex);
    if (match && match[0]) {
      rawFound.push({
        code: 'SP',
        snippet: match[0],
        model: customModel || correction,
        action: preset.analysis.spellingAction(correction),
      });
    }
  }

  // 2. Missing Apostrophes in Contractions (P)
  for (const [missing, fixed] of MISSING_APOSTROPHE_CONTRACTIONS) {
    const regex = new RegExp(`\\b${missing}\\b`, 'gi');
    const match = text.match(regex);
    if (match && match[0]) {
      rawFound.push({
        code: 'P',
        snippet: match[0],
        model: `${fixed} (missing apostrophe for contraction)`,
        action: `Add the missing apostrophe ("${fixed}") in green pen.`,
      });
    }
  }

  // 3. Verb Tense & Subject-Verb Agreement (T)
  for (const rule of VERB_TENSE_RULES) {
    const match = text.match(rule.regex);
    if (match && match[0]) {
      rawFound.push({
        code: 'T',
        snippet: match[0],
        model: rule.model,
        action: rule.action,
      });
    }
  }

  // 4. Wrong Word, Homophones & Informal Register (WW)
  for (const rule of WRONG_WORD_RULES) {
    const match = text.match(rule.regex);
    if (match && match[0]) {
      rawFound.push({
        code: 'WW',
        snippet: match[0],
        model: rule.model,
        action: rule.action,
      });
    }
  }

  // 5. Repeated consecutive duplicate words (WW), e.g., "the the", "and and"
  const dupMatch = text.match(
    /\b(the|and|to|a|in|is|of|that|it|was|for|on|with|as|be|at|this|have|from|or|but|we|they|he|she)\s+\1\b/i
  );
  if (dupMatch && dupMatch[0]) {
    rawFound.push({
      code: 'WW',
      snippet: dupMatch[0],
      model: `Remove repeated word ("${dupMatch[1]}")`,
      action: 'Cross out the repeated word neatly in green pen.',
    });
  }

  // 6. Capitalisation (C) — Pronoun "I", proper nouns/days/months, and sentence starts
  if (/\bi\b/.test(text)) {
    rawFound.push({
      code: 'C',
      snippet: 'i',
      model: 'I (personal pronoun must always be capitalised)',
      action: 'Capitalise the pronoun "I" in green pen.',
    });
  }

  for (const [lowerTerm, modelLabel] of PROPER_NOUN_CAPITALS) {
    const regex = new RegExp(`\\b${escapeRegExp(lowerTerm)}\\b`);
    const match = text.match(regex);
    if (match && match[0]) {
      const capWord = lowerTerm.toUpperCase() === 'UK' || lowerTerm.toUpperCase() === 'USA'
        ? lowerTerm.toUpperCase()
        : lowerTerm.replace(/\b\w/g, (c) => c.toUpperCase());
      rawFound.push({
        code: 'C',
        snippet: match[0],
        model: modelLabel,
        action: `Capitalise "${capWord}" throughout your work.`,
      });
    }
  }

  // Lowercase sentence starts (start of paragraph or right after . ! ?)
  const paragraphs = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  let foundLowerStartCount = 0;
  for (const para of paragraphs) {
    if (foundLowerStartCount < 2) {
      const paraStartMatch = para.match(/^([a-z][a-z']{1,18})\b/);
      if (paraStartMatch && paraStartMatch[1]) {
        const w = paraStartMatch[1];
        const cap = w.charAt(0).toUpperCase() + w.slice(1);
        rawFound.push({
          code: 'C',
          snippet: w,
          model: `${cap} (start every sentence with a capital letter)`,
          action: `Capitalise "${cap}" at the start of the sentence in green pen.`,
        });
        foundLowerStartCount++;
      }
    }
    if (foundLowerStartCount < 2) {
      const afterStopMatch = para.match(/[.!?]\s+([a-z][a-z']{1,18})\b/);
      if (afterStopMatch && afterStopMatch[1]) {
        const w = afterStopMatch[1];
        const cap = w.charAt(0).toUpperCase() + w.slice(1);
        rawFound.push({
          code: 'C',
          snippet: w,
          model: `${cap} (capital letter needed after ending punctuation)`,
          action: `Capitalise "${cap}" to start the new sentence in green pen.`,
        });
        foundLowerStartCount++;
      }
    }
  }

  // 7. Extra punctuation, elaboration & model rules
  for (const rule of EXTRA_PATTERN_RULES) {
    const match = text.match(rule.regex);
    if (match && match[0]) {
      rawFound.push({
        code: rule.code,
        snippet: match[0],
        model: rule.model,
        action: rule.action,
      });
    }
  }

  // Missing space after punctuation (e.g. "shop.Then", "nice,however") — skip URLs/emails/e.g./i.e.
  const noSpaceMatch = text.match(/\b([a-z]{2,}[.,!?;:][A-Za-z]{2,})\b/);
  if (noSpaceMatch && noSpaceMatch[1] && !/\.(com|org|uk|net|edu|gov|co)$/i.test(noSpaceMatch[1])) {
    rawFound.push({
      code: 'P',
      snippet: noSpaceMatch[1],
      model: 'Add a space after punctuation marks (full stops and commas).',
      action: 'Leave a clear finger-space after every full stop or comma in green pen.',
    });
  }

  // 8. Subject-specific Tier 3 vocabulary upgrade opportunities (UP)
  const wordBank = getWordBankForSubject(subject);
  let usedTier3Term = null;
  for (const entry of wordBank) {
    if (!usedTier3Term) {
      const termRegex = new RegExp(`\\b${escapeRegExp(entry.term)}\\b`, 'i');
      const usedMatch = text.match(termRegex);
      if (usedMatch && usedMatch[0]) {
        usedTier3Term = { term: entry.term, matched: usedMatch[0], definition: entry.definition };
      }
    }
    for (const phrase of entry.everydayPhrases) {
      const match = text.match(new RegExp(`\\b${escapeRegExp(phrase)}\\b`, 'i'));
      if (match && match[0]) {
        rawFound.push({
          code: 'UP',
          snippet: match[0],
          model: `${entry.term} (${entry.definition})`,
          action: preset.analysis.upgradeAction(entry.term),
        });
        break;
      }
    }
  }

  // 9. Paragraph-level checks: missing ending punctuation, long paragraphs (//), and run-on sentences (P)
  let missingEndPunctAdded = false;
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);

    if (!missingEndPunctAdded && words.length >= 4 && !/[.!?:"'”’)]$/.test(para)) {
      const endingSnippet = words.slice(-3).join(' ');
      rawFound.push({
        code: 'P',
        snippet: endingSnippet,
        model: `${endingSnippet}. (missing full stop at the end of the sentence)`,
        action: 'Add a full stop at the end of your sentence in green pen.',
      });
      missingEndPunctAdded = true;
    }

    if (words.length >= preset.analysis.longParagraphWords && !para.includes('\n')) {
      const splitPoint = Math.min(55, Math.floor(words.length / 2));
      const midSnippet = words.slice(splitPoint, splitPoint + 6).join(' ');
      if (midSnippet) {
        rawFound.push({
          code: '//',
          snippet: midSnippet,
          model: preset.analysis.longParagraphModel,
          action: preset.analysis.longParagraphAction,
        });
      }
    }

    const longSentence = para
      .split(/[.!?]+/)
      .find((s) => s.trim().split(/\s+/).filter(Boolean).length >= preset.analysis.runOnWordThreshold);
    if (longSentence) {
      const tailWords = longSentence.trim().split(/\s+/).slice(-6).join(' ');
      if (tailWords) {
        rawFound.push({
          code: 'P',
          snippet: tailWords,
          model: preset.analysis.runOnModel,
          action: preset.analysis.runOnAction,
        });
      }
    }
  }

  // 10. Positive Model Work Recognition (Double Tick) if none added yet
  const hasDoubleTick = rawFound.some((r) => r.code === 'Double Tick');
  if (!hasDoubleTick) {
    if (usedTier3Term) {
      rawFound.push({
        code: 'Double Tick',
        snippet: usedTier3Term.matched,
        model: `Accurate use of Tier 3 vocabulary "${usedTier3Term.term}" (${usedTier3Term.definition}).`,
        action: 'Great subject terminology — keep using key words accurately!',
      });
    } else {
      const connMatch = text.match(STRONG_CONNECTIVES_REGEX);
      if (connMatch && connMatch[0]) {
        rawFound.push({
          code: 'Double Tick',
          snippet: connMatch[0],
          model: `Effective linking connective ("${connMatch[0]}") to structure your ideas clearly.`,
          action: 'Strong paragraph cohesion — keep using academic connectives!',
        });
      }
    }
  }

  // Cap at 18 highest-impact points so long essays remain clear and scannable for learners
  return normalizeFeedbackItems(rawFound, text, 'local', preset.id).slice(0, 18);
}

/**
 * Reconciles existing feedback targets when the draft text is edited or replaced.
 * - Clears all targets if the draft is emptied.
 * - If existing targets no longer match a single snippet in the new text (e.g. a teacher
 *   selected all and pasted a brand-new student's work), drops the stale targets and signals
 *   that the new draft should be auto-marked.
 */
export function reconcileItemsForDraftChange(items, nextText) {
  const safeItems = Array.isArray(items) ? items : [];
  const text = typeof nextText === 'string' ? nextText : '';

  if (!text.trim()) {
    return {
      items: [],
      clearedStale: safeItems.length > 0,
      shouldResetAutoMark: true,
    };
  }

  if (safeItems.length === 0) {
    return {
      items: [],
      clearedStale: false,
      shouldResetAutoMark: false,
    };
  }

  const matchedRanges = findSnippetRanges(text, safeItems);
  if (matchedRanges.length === 0) {
    return {
      items: [],
      clearedStale: true,
      shouldResetAutoMark: true,
    };
  }

  return {
    items: safeItems,
    clearedStale: false,
    shouldResetAutoMark: false,
  };
}

