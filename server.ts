import 'dotenv/config';
import express, { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import workspaceRoutes from './src/server/routes/workspaceRoutes.ts';
import reconciliationRoutes from './src/server/routes/reconciliationRoutes.ts';
import billingAndAdminRoutes from './src/server/routes/billingAndAdminRoutes.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Capture raw body for Razorpay HMAC-SHA256 webhook signature verification
  app.use(
    express.json({
      limit: '15mb',
      verify: (req: Request & { rawBody?: Buffer }, _res, buf) => {
        if (req.originalUrl?.startsWith('/api/webhooks/razorpay')) {
          req.rawBody = buf;
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '15mb' }));

  // Rate limiting on API routes
  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again in a moment.' },
  });
  app.use('/api', apiLimiter);

  // Health probe
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'LedgerFlow' });
  });

  // Domain API Routers
  app.use('/api', workspaceRoutes);
  app.use('/api', reconciliationRoutes);
  app.use('/api', billingAndAdminRoutes);

  // Return JSON 404 for unknown API paths
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LedgerFlow server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
