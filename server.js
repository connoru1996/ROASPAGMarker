import express from 'express';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SUBJECT_LIST } from './public/shared/wordBanks.js';
import { DEFAULT_KEY_STAGE, isValidKeyStage } from './public/shared/keyStages.js';
import { extractTextFromDocxBuffer, parseMetadataFromFilename, MAX_DOCX_BYTES } from './lib/docxExtractor.js';
import { extractTextFromPdfBuffer, MAX_PDF_BYTES } from './lib/pdfExtractor.js';
import { validateImageBuffer, normalizeOcrResult, MAX_IMAGE_BYTES } from './lib/imageExtractor.js';
import { analyseDraftWithGemini, transcribeHandwritingWithGemini } from './lib/gemini.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INDEX_HTML_PATH = path.join(__dirname, 'index.html');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_ANALYSE_CHARS = 30000;

function decodeFileNameHeader(headerValue) {
  if (typeof headerValue !== 'string' || !headerValue) return '';
  try {
    return decodeURIComponent(headerValue).slice(0, 200);
  } catch {
    return headerValue.slice(0, 200);
  }
}

export function createApp(options = {}) {
  const analyseFn = options.analyseFn || analyseDraftWithGemini;
  const transcribeImageFn = options.transcribeImageFn || transcribeHandwritingWithGemini;
  const app = express();

  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Serve only browser-safe static assets from /public with no-cache headers so live deployments never run stale ES modules
  app.use(
    express.static(PUBLIC_DIR, {
      dotfiles: 'ignore',
      index: false,
      etag: false,
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
      },
    })
  );

  // Read-only .docx extraction endpoint (processes strictly in memory)
  app.post(
    '/api/extract-docx',
    express.raw({ limit: MAX_DOCX_BYTES, type: '*/*' }),
    async (req, res, next) => {
      try {
        const extracted = await extractTextFromDocxBuffer(req.body);
        const rawFilename = decodeFileNameHeader(req.headers['x-file-name']);
        const meta = parseMetadataFromFilename(rawFilename);

        res.json({
          ...extracted,
          suggestedStudentName: meta.studentName,
          suggestedUnitCode: meta.unitCode,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Read-only .pdf extraction endpoint (processes strictly in memory)
  app.post(
    '/api/extract-pdf',
    express.raw({ limit: MAX_PDF_BYTES, type: '*/*' }),
    async (req, res, next) => {
      try {
        const extracted = await extractTextFromPdfBuffer(req.body);
        const rawFilename = decodeFileNameHeader(req.headers['x-file-name']);
        const meta = parseMetadataFromFilename(rawFilename);

        res.json({
          ...extracted,
          suggestedStudentName: meta.studentName,
          suggestedUnitCode: meta.unitCode,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Read-only handwritten exercise book photo OCR endpoint (processes strictly in memory)
  app.post(
    '/api/extract-image',
    express.raw({ limit: MAX_IMAGE_BYTES, type: '*/*' }),
    async (req, res, next) => {
      try {
        const { mimeType } = validateImageBuffer(req.body);
        const rawFilename = decodeFileNameHeader(req.headers['x-file-name']);
        const rawSubject = decodeFileNameHeader(req.headers['x-subject']);
        const rawKeyStage = decodeFileNameHeader(req.headers['x-key-stage']);

        const safeSubject = SUBJECT_LIST.includes(rawSubject) ? rawSubject : 'General Coursework';
        const safeKeyStage = isValidKeyStage(rawKeyStage) ? rawKeyStage : DEFAULT_KEY_STAGE;
        const filenameMeta = parseMetadataFromFilename(rawFilename);

        const ocrRaw = await transcribeImageFn({
          buffer: req.body,
          mimeType,
          subject: safeSubject,
          keyStage: safeKeyStage,
        });

        const normalized = normalizeOcrResult(ocrRaw, filenameMeta);
        res.json(normalized);
      } catch (err) {
        next(err);
      }
    }
  );

  // Server-side Gemini SPaG & Tier 3 analysis endpoint
  app.post('/api/analyse', express.json({ limit: '100kb' }), async (req, res, next) => {
    try {
      const { text, subject, unitCode, keyStage } = req.body || {};

      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Please paste or import student work first.' });
      }

      if (text.length > MAX_ANALYSE_CHARS) {
        return res.status(400).json({
          error: `Draft exceeds the maximum length of ${MAX_ANALYSE_CHARS.toLocaleString()} characters.`,
        });
      }

      const safeSubject = SUBJECT_LIST.includes(subject) ? subject : 'General Coursework';
      const safeUnitCode = typeof unitCode === 'string' ? unitCode.trim().slice(0, 100) : '';
      const safeKeyStage = isValidKeyStage(keyStage) ? keyStage : DEFAULT_KEY_STAGE;

      const result = await analyseFn({
        text: text.trim(),
        subject: safeSubject,
        unitCode: safeUnitCode,
        keyStage: safeKeyStage,
      });

      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get(['/', '/index.html', '/Index.html'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.sendFile(INDEX_HTML_PATH);
  });

  app.use((_req, res) => {
    res.status(404).type('text/plain').send('Not Found');
  });

  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Uploaded file or request exceeds the size limit.' });
    }
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
    const status = err?.statusCode || err?.status || 500;
    const message = status < 500 || err?.statusCode ? err.message : 'Unexpected server error.';
    res.status(status).json({ error: message });
  });

  return app;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = '0.0.0.0';
  const app = createApp();

  app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
  });
}
