import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { createAuthMiddleware, type TokenVerifier } from './src/server/middleware/auth.ts';
import { createAuthAndOrgRouter, createPublicRouter } from './src/server/routes/authAndOrgRoutes.ts';
import { createOperationsRouter } from './src/server/routes/operationsRoutes.ts';
import { createFinanceAndPlatformRouter } from './src/server/routes/financeAndPlatformRoutes.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (process.env.NODE_ENV === 'test') {
      next();
      return;
    }
    const key = req.ip || 'unknown';
    const now = Date.now();
    const cur = hits.get(key);
    if (!cur || cur.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    cur.count += 1;
    if (cur.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    next();
  };
}

export function createApp(options?: { verifyToken?: TokenVerifier }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'PROGOTI MFI Core' });
  });

  app.use('/api', createRateLimiter(300, 60_000));
  app.use('/api/public', createPublicRouter());

  app.use('/api', createAuthMiddleware(options?.verifyToken));
  app.use('/api', createAuthAndOrgRouter());
  app.use('/api', createOperationsRouter());
  app.use('/api', createFinanceAndPlatformRouter());

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`PROGOTI server running on http://0.0.0.0:${port}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  startServer().catch((err) => {
    console.error('Failed to start PROGOTI server:', err);
    process.exit(1);
  });
}
