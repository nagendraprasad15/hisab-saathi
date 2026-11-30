import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseUtterance } from '../src/core/parser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

export function createApp() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'hisab-saathi',
      parserMode: 'deterministic-regex',
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/parse', (req, res) => {
    const { transcript, customers } = req.body ?? {};
    if (typeof transcript !== 'string') {
      return res.status(400).json({ error: 'transcript string is required' });
    }
    if (customers !== undefined && !Array.isArray(customers)) {
      return res.status(400).json({ error: 'customers must be an array when provided' });
    }
    const result = parseUtterance(transcript, { customers });
    return res.json(result);
  });

  app.use((err, _req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
      return res.status(400).json({ error: 'Invalid JSON payload' });
    }
    return next(err);
  });

  if (fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.use((req, res, next) => {
      if (req.path.startsWith('/api/')) {
        return next();
      }
      return res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  return app;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const port = Number(process.env.PORT || 3001);
  const host = process.env.HOST || '0.0.0.0';
  const app = createApp();
  app.listen(port, host, () => {
    console.log(`Hisab Saathi server listening on http://${host}:${port}`);
  });
}
