import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { comparePassword, hashPassword, hashToken, sessionCookie, sessionDuration } from './auth';
import { LedgerError, pool } from './db';
import { getDate, getId, getText, postEntry, reverseEntry } from './ledger';
import { readWorkspace } from './read';

const app = express();
const production = process.argv.includes('--production');
const demo = process.env.DEMO_MODE === 'true';
const secure = process.env.SECURE_COOKIES === 'true';
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 4173);
const origin = process.env.APP_ORIGIN || 'http://' + host + ':' + port;
const localOrigin = process.env.APP_LOCAL_ORIGIN;
const allowedOrigins = localOrigin ? new Set([origin, localOrigin]) : new Set([origin]);
const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure, path: '/' };
const anonymousHash = await hashPassword(randomBytes(24).toString('hex'));
const attempts = new Map<string, { until: number; count: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
}, 60000).unref();

app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: production ? { directives: {
    fontSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'"],
    upgradeInsecureRequests: secure ? [] : null,
  } } : false,
  strictTransportSecurity: secure ? undefined : false,
}));
app.use('/api', express.json({ limit: '24kb' }), cookieParser());
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && !allowedOrigins.has(req.get('origin') ?? '')) {
    return res.status(403).json({ error: 'Open the app from its configured URL.' });
  }
  next();
});

function payload(req: Request): Record<string, unknown> {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) throw new LedgerError('Invalid request body.');
  return req.body;
}

async function startSession(res: Response, ownerId: string | null) {
  const token = randomBytes(32).toString('base64url');
  await pool.query('INSERT INTO sessions VALUES ($1, $2, $3)', [hashToken(token), ownerId, new Date(Date.now() + sessionDuration)]);
  res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionDuration });
}

async function identity(req: Request) {
  const token = req.cookies[sessionCookie];
  if (typeof token !== 'string') return null;
  const { rows: [session] } = await pool.query(
    `SELECT s.owner_id, o.email FROM sessions s LEFT JOIN owners o ON o.id = s.owner_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]);
  if (!session || (session.owner_id == null && !demo)) return null;
  return { actor: session.email ?? 'Demo owner', isDemo: session.owner_id == null };
}

app.get('/api/health', async (_req, res) => {
  await pool.query('SELECT 1 FROM business LIMIT 1');
  res.json({ ok: true });
});

app.get('/api/session', async (req, res) => res.json({ user: await identity(req), demo }));
app.post('/api/login', async (req, res) => {
  const key = req.ip ?? 'local';
  const now = Date.now();
  const previous = attempts.get(key);
  const attempt = previous && previous.until > now ? previous : { until: now + 15 * 60 * 1000, count: 0 };
  if (++attempt.count > 8) throw new LedgerError('Too many sign-in attempts. Try again in 15 minutes.', 429);
  attempts.set(key, attempt);
  const input = payload(req);
  const email = getText(input.email, 'Email', 254).toLowerCase();
  const password = getText(input.password, 'Password', 256, false);
  const { rows: [owner] } = await pool.query('SELECT id, password_hash FROM owners WHERE email = $1', [email]);
  const valid = await comparePassword(typeof input.password === 'string' ? input.password : password, owner?.password_hash ?? anonymousHash);
  if (!owner || !valid) throw new LedgerError('Email or password is incorrect.', 401);
  attempts.delete(key);
  await startSession(res, owner.id);
  res.json({ user: { actor: email, isDemo: false } });
});

app.post('/api/demo', async (_req, res) => {
  if (!demo) throw new LedgerError('Demo access is unavailable.', 404);
  await startSession(res, null);
  res.json({ user: { actor: 'Demo owner', isDemo: true } });
});

app.post('/api/logout', async (req, res) => {
  if (typeof req.cookies[sessionCookie] === 'string') {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(req.cookies[sessionCookie])]);
  }
  res.clearCookie(sessionCookie, cookieOptions).sendStatus(204);
});

app.use('/api', async (req, res, next) => {
  const user = await identity(req);
  if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
  res.locals.user = user;
  next();
});

app.get('/api/workspace', async (req, res) => {
  const { asOf, from } = req.query;
  if (from != null && (asOf == null || getDate(from) > getDate(asOf))) throw new LedgerError('Report start must be on or before the end date.');
  res.json(await readWorkspace(asOf, from));
});

app.post('/api/entries', async (req, res) => {
  const key = req.get('idempotency-key');
  if (!key) throw new LedgerError('Request key is required.');
  const id = await postEntry(payload(req), res.locals.user.actor, key);
  res.status(201).json({ id });
});

app.post('/api/entries/:id/reverse', async (req, res) => {
  const key = req.get('idempotency-key');
  if (!key) throw new LedgerError('Request key is required.');
  const id = await reverseEntry(getId(req.params.id), payload(req), res.locals.user.actor, key);
  res.status(201).json({ id });
});

app.post('/api/contacts', async (req, res) => {
  const input = payload(req);
  const name = getText(input.name, 'Name', 100);
  const email = getText(input.email, 'Email', 254, false);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LedgerError('Enter a valid email address.');
  if (input.kind !== 'customer' && input.kind !== 'supplier') throw new LedgerError('Select customer or supplier.');
  const { rows: [row] } = await pool.query('INSERT INTO contacts (name, kind, email) VALUES ($1, $2, $3) RETURNING id',
    [name, input.kind, email || null]);
  res.status(201).json(row);
});

app.post('/api/accounts', async (req, res) => {
  const input = payload(req);
  const code = getText(input.code, 'Account code', 12);
  const name = getText(input.name, 'Account name', 100);
  if (!/^\d{3,12}$/.test(code)) throw new LedgerError('Use a numeric account code with at least three digits.');
  if (typeof input.category !== 'string' || !['asset', 'liability', 'equity', 'income', 'expense'].includes(input.category)) {
    throw new LedgerError('Select an account category.');
  }
  const liquid = input.liquid === true && input.category === 'asset';
  const { rows: [row] } = await pool.query('INSERT INTO accounts (code, name, category, liquid) VALUES ($1, $2, $3, $4) RETURNING id',
    [code, name, input.category, liquid]);
  res.status(201).json(row);
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Route not found.' }));
app.use('/api', (error: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
  if (error instanceof LedgerError) return res.status(error.status).json({ error: error.message });
  if (error instanceof SyntaxError) return res.status(400).json({ error: 'Invalid JSON.' });
  if ((error as { code?: string })?.code === '23505') return res.status(409).json({ error: 'A matching record already exists.' });
  if ((error as { status?: number })?.status === 413) return res.status(413).json({ error: 'Request is too large.' });
  console.error('API request failed', error);
  res.status(500).json({ error: 'An internal error occurred.' });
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
