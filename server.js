import express from 'express';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractTextFromDocxBuffer, parseMetadataFromFilename, MAX_DOCX_BYTES } from './lib/docxExtractor.js';
import { extractTextFromPdfBuffer, MAX_PDF_BYTES } from './lib/pdfExtractor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const INDEX_HTML_PATH = path.join(__dirname, 'index.html');
const PUBLIC_DIR = path.join(__dirname, 'public');

function decodeFileNameHeader(headerValue) {
  if (typeof headerValue !== 'string' || !headerValue) return '';
  try {
    return decodeURIComponent(headerValue).slice(0, 200);
  } catch {
    return headerValue.slice(0, 200);
  }
}

export function createApp() {
  const app = express();

  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Serve only browser-safe static assets from /public (at both /public and / for GitHub Pages parity) with no-cache headers
  const staticOptions = {
    dotfiles: 'ignore',
    index: false,
    etag: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
    },
  };
  app.use('/public', express.static(PUBLIC_DIR, staticOptions));
  app.use(express.static(PUBLIC_DIR, staticOptions));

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
