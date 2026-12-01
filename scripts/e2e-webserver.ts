import 'dotenv/config';
import express from 'express';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createApp } from '../src/server/app.ts';
import { createIsolatedTestDb } from '../src/test/testDb.ts';

async function main() {
  if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'test';
  }
  const port = Number(process.env.E2E_PORT ?? 3100);
  const photoRoot = path.resolve(process.cwd(), 'storage', 'e2e-private-photos');
  await fs.rm(photoRoot, { recursive: true, force: true }).catch(() => {});
  await fs.mkdir(photoRoot, { recursive: true });

  const { db, pool, reset } = await createIsolatedTestDb();
  await reset();

  const app = createApp(db, { photoRoot });
  const httpServer = http.createServer(app);

  const distDir = path.resolve(process.cwd(), 'dist');
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });

  const shutdown = async () => {
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await pool.end();
    await fs.rm(photoRoot, { recursive: true, force: true }).catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  httpServer.listen(port, '127.0.0.1', () => {
    console.log(`FleetKM E2E server listening on http://127.0.0.1:${port}`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
