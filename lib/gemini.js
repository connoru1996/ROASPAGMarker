import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { getWordBankForSubject } from '../public/shared/wordBanks.js';
import { normalizeFeedbackItems, VALID_CODES } from '../public/shared/analyser.js';
import { DEFAULT_KEY_STAGE, getKeyStagePreset } from '../public/shared/keyStages.js';

export const GEMINI_MODEL = 'gemini-4-hydrogen';

let cachedClient = null;
let cachedKey = null;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error(
      'Deep AI Scan needs GEMINI_API_KEY in Settings > Secrets. Click "Run Quick Scan Instead" below for instant built-in SPaG marking.'
    );
    err.statusCode = 503;
    throw err;
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }

  return cachedClient;
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    items: {
      type: Type.ARRAY,
      description: 'Structured SPaG, literacy, and vocabulary feedback points grounded in exact excerpts from the student draft.',
      items: {
        type: Type.OBJECT,
        properties: {
          code: {
            type: Type.STRING,
            description: `One of: ${VALID_CODES.join(', ')}`,
          },
          snippet: {
            type: Type.STRING,
            description: 'Exact verbatim word or short phrase (1-8 words) copied character-for-character from the student draft.',
          },
          model: {
            type: Type.STRING,
            description: 'Clear UK English modelled correction, vocabulary suggestion, or age-appropriate teacher prompt.',
          },
          action: {
            type: Type.STRING,
            description: 'Concise age-appropriate green-pen student action.',
          },
        },
        required: ['code', 'snippet', 'model', 'action'],
      },
    },
  },
  required: ['items'],
};

async function callWithRetry(fn, maxAttempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = err?.status ?? err?.statusCode ?? 0;
      const isTransient = status === 429 || (status >= 500 && status < 600);
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError;
}

export async function analyseDraftWithGemini({
  text,
  subject = 'Business & Enterprise',
  unitCode = '',
  keyStage = DEFAULT_KEY_STAGE,
}) {
  const ai = getGeminiClient();
  const preset = getKeyStagePreset(keyStage);
  const wordBank = getWordBankForSubject(subject);
  const tier3Terms = wordBank.map((w) => w.term).join(', ');

  const systemInstruction = [
    preset.analysis.aiSystemRole,
    'You NEVER rewrite whole paragraphs for the learner. You identify targeted SPaG errors, vocabulary upgrade opportunities, extension prompts, and 1-2 examples of strong writing.',
    `Use ONLY these policy codes: ${VALID_CODES.join(', ')}.`,
    'Code guide: SP = UK spelling (action tells learner to practise/rewrite 3x in green pen), P = punctuation / run-on sentences, T = verb tense, C = capitalisation, Double Tick = strong model work, ? = elaborate/explain detail, ^ = missing word, WW = wrong word/homophone, // = new paragraph needed, UP = upgrade everyday phrasing to precise subject vocabulary.',
    `Priority vocabulary for ${subject}: ${tier3Terms}.`,
    'CRITICAL: Every "snippet" MUST appear verbatim (exact spelling and wording) in the draft so it can be highlighted accurately.',
    'Return between 6 and 16 high-impact, non-overlapping feedback points in JSON.',
  ].join('\n');

  const userPrompt = [
    `Key Stage / Level: ${preset.label} (${preset.ageRange})`,
    `Subject: ${subject}`,
    unitCode ? `${preset.labels.taskLabel}: ${unitCode}` : '',
    `${preset.labels.draftLabel}:`,
    '"""',
    text,
    '"""',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      })
    );

    const rawJson = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawJson);
    const items = normalizeFeedbackItems(parsed.items || [], text, 'ai', preset.id);

    return {
      items,
      model: GEMINI_MODEL,
      source: 'gemini',
      keyStage: preset.id,
    };
  } catch (err) {
    if (err.statusCode) throw err;
    const status = err?.status ?? 502;
    const msg = String(err?.message || 'AI analysis request failed.');

    if (status === 403 || status === 400 && /API_KEY_INVALID|API key/i.test(msg)) {
      const wrapped = new Error(
        'The AI service rejected the API key. Please check your key in Settings > Secrets.'
      );
      wrapped.statusCode = status;
      throw wrapped;
    }

    if (status === 429) {
      const wrapped = new Error(
        'AI Scan rate limit reached. Please try again shortly or use Quick Rule & Vocab Scan.'
      );
      wrapped.statusCode = 429;
      throw wrapped;
    }

    const wrapped = new Error('AI Scan could not complete right now. Please try again or use Quick Rule & Vocab Scan.');
    wrapped.statusCode = status >= 400 && status < 600 ? status : 502;
    throw wrapped;
  }
}

const HANDWRITING_OCR_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    text: {
      type: Type.STRING,
      description:
        'Exact verbatim transcription of the student handwritten body text, preserving ALL original spelling mistakes, punctuation errors, grammar slips, capitalisation, and paragraph breaks.',
    },
    studentName: {
      type: Type.STRING,
      description:
        'Student name if clearly written as a header at the top of the page, otherwise empty string.',
    },
    title: {
      type: Type.STRING,
      description:
        'Lesson title, topic, or task heading if clearly written at the top of the page, otherwise empty string.',
    },
    handwritingNotes: {
      type: Type.STRING,
      description:
        'Optional brief 1-sentence note if any part of the photo was faint, cropped, shadowed, or difficult to read; otherwise empty string.',
    },
  },
  required: ['text', 'studentName', 'title', 'handwritingNotes'],
};

export async function transcribeHandwritingWithGemini({
  buffer,
  mimeType,
  subject = 'General Coursework',
  keyStage = DEFAULT_KEY_STAGE,
}) {
  const ai = getGeminiClient();
  const preset = getKeyStagePreset(keyStage);

  const systemInstruction = [
    'You are an accurate educational handwriting transcription engine assisting UK school teachers with SPaG (Spelling, Punctuation, and Grammar) marking.',
    'CRITICAL VERBATIM RULE: You MUST transcribe the student handwriting character-for-character as written. NEVER auto-correct spelling mistakes, missing full stops, missing capital letters, homophone slips, or grammar errors. Preserving the exact original errors is essential so the teacher can mark SPaG accurately.',
    'Do not include crossed-out words unless nothing replaces them.',
    'Preserve paragraph breaks using blank lines between paragraphs, and join wrapped lines within the same sentence smoothly.',
    'If a word is genuinely unreadable due to blur, shadow, or handwriting, write [illegible] in its place — never invent or guess whole sentences.',
    'If the student wrote their name or a title/date header at the top of the page, put those in "studentName" and "title" and keep "text" focused on the written work itself.',
    'If no readable student handwriting appears in the image, return an empty string for "text".',
  ].join('\n');

  const promptText = [
    `Transcribe this handwritten ${preset.label} (${preset.ageRange}) ${subject} exercise book or worksheet photo verbatim for SPaG marking.`,
    'Keep every original spelling, punctuation, tense, and capitalisation mistake intact.',
  ].join('\n');

  const imagePart = {
    inlineData: {
      mimeType,
      data: buffer.toString('base64'),
    },
  };

  try {
    const response = await callWithRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: {
          parts: [imagePart, { text: promptText }],
        },
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: HANDWRITING_OCR_SCHEMA,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      })
    );

    const rawJson = (response.text ?? '{}').trim();
    const parsed = JSON.parse(rawJson);

    return {
      text: typeof parsed.text === 'string' ? parsed.text : '',
      studentName: typeof parsed.studentName === 'string' ? parsed.studentName : '',
      title: typeof parsed.title === 'string' ? parsed.title : '',
      handwritingNotes: typeof parsed.handwritingNotes === 'string' ? parsed.handwritingNotes : '',
      model: GEMINI_MODEL,
    };
  } catch (err) {
    if (err.statusCode) throw err;
    const status = err?.status ?? 502;
    const msg = String(err?.message || 'Handwriting scan failed.');

    if (status === 403 || (status === 400 && /API_KEY_INVALID|API key/i.test(msg))) {
      const wrapped = new Error(
        'The AI service rejected the API key. Please check your key in Settings > Secrets.'
      );
      wrapped.statusCode = status;
      throw wrapped;
    }

    if (status === 429) {
      const wrapped = new Error(
        'Handwriting scan rate limit reached. Please wait a moment and try again.'
      );
      wrapped.statusCode = 429;
      throw wrapped;
    }

    const wrapped = new Error(
      'Could not read handwriting from this photo right now. Please check lighting and try again.'
    );
    wrapped.statusCode = status >= 400 && status < 600 ? status : 502;
    throw wrapped;
  }
}

