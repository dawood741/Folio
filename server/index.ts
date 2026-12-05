import express from 'express';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createApp } from './app';
import { pool } from './db';

const production = process.argv.includes('--production');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const origin = process.env.APP_ORIGIN || 'http://' + host + ':' + port;
const localOrigin = process.env.APP_LOCAL_ORIGIN;
const app = createApp({
  production,
  demo: process.env.DEMO_MODE === 'true',
  secure: process.env.SECURE_COOKIES === 'true',
  origins: localOrigin ? [origin, localOrigin] : [origin],
});

const root = fileURLToPath(new URL('../', import.meta.url));
if (production) {
  app.use(express.static(resolve(root, 'dist')));
  app.get('/', (_req, res) => res.sendFile(resolve(root, 'dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

await pool.query('SELECT 1');
app.listen(port, host, () => {
  console.log('Folio is running at http://' + host + ':' + port);
  if (localOrigin) console.log('Local address ' + localOrigin);
});
