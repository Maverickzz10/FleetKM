import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './src/db/index.ts';
import { createApp } from './src/server/app.ts';
import {
  hasConfiguredPhotoSigningSecret,
  isUsingSupabaseStorage,
} from './src/services/photoStorageService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  if (process.env.NODE_ENV === 'production' && !isUsingSupabaseStorage()) {
    if (!hasConfiguredPhotoSigningSecret()) {
      console.warn(
        '[FleetKM] PHOTO_SIGNING_SECRET and SUPABASE_* storage variables are unset. Local fallback photos are ephemeral on container restarts.'
      );
    }
  }
  const port = Number(process.env.PORT ?? 3000);
  const app = createApp(db);
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server: httpServer },
      },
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

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`FleetKM server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
