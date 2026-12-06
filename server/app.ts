import express, { type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { randomBytes } from 'node:crypto';
import { comparePassword, hashPassword, hashToken, newPassword, sessionCookie, sessionDuration } from './auth';
import { LedgerError, pool, transaction, type Database } from './db';
import { getDate, getId, getText, postEntry, reverseEntry } from './ledger';
import { readWorkspace } from './read';
import { admin } from './admin';
import type { User } from '../shared/ledger';

type SessionUser = User & { companyId: number; ownerId: string | null };

function publicUser({ actor, isDemo, isAdmin, mustChangePassword }: User): User {
  return { actor, isDemo, isAdmin, mustChangePassword };
}

export function createApp({ production, demo, secure, origins }: {
  production: boolean;
  demo: boolean;
  secure: boolean;
  origins: string[];
}) {
  const app = express();
  const allowedOrigins = new Set(origins);
  const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure, path: '/' };
  const anonymousHash = hashPassword(randomBytes(24).toString('hex'));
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

  async function createSession(db: Database, ownerId: string | null, demoCompanyId: number | null = null) {
    const token = randomBytes(32).toString('base64url');
    await db.query('INSERT INTO folio_sessions (token_hash, owner_id, expires_at, demo_company_id) VALUES ($1, $2, $3, $4)',
      [hashToken(token), ownerId, new Date(Date.now() + sessionDuration), demoCompanyId]);
    return token;
  }

  function setSessionCookie(res: Response, token: string) {
    res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionDuration });
  }

  async function identity(req: Request): Promise<SessionUser | null> {
    const token = req.cookies[sessionCookie];
    if (typeof token !== 'string') return null;
    const { rows: [session] } = await pool.query(
      `SELECT s.owner_id, o.email, o.is_platform_admin, o.must_change_password, COALESCE(o.company_id, s.demo_company_id) AS company_id
       FROM folio_sessions s LEFT JOIN folio_users o ON o.id = s.owner_id
       WHERE s.token_hash = $1 AND s.expires_at > now()
         AND (o.active OR ($2 AND s.owner_id IS NULL AND s.demo_company_id IS NOT NULL))`, [hashToken(token), demo]);
    if (!session) return null;
    return { actor: session.email ?? 'Demo owner', isDemo: session.owner_id == null, companyId: session.company_id,
      ownerId: session.owner_id, isAdmin: session.is_platform_admin === true, mustChangePassword: session.must_change_password === true };
  }

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1 FROM companies LIMIT 1');
    res.json({ ok: true });
  });

  app.get('/api/session', async (req, res) => {
    const user = await identity(req);
    res.json({ user: user ? publicUser(user) : null, demo });
  });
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
    const { token, user } = await transaction(async db => {
      const { rows: [owner] } = await db.query(
        'SELECT id, password_hash, active, is_platform_admin, must_change_password FROM folio_users WHERE email = $1 FOR UPDATE', [email]);
      const valid = await comparePassword(typeof input.password === 'string' ? input.password : password, owner?.password_hash ?? await anonymousHash);
      if (!owner?.active || !valid) throw new LedgerError('Email or password is incorrect.', 401);
      const token = await createSession(db, owner.id);
      return { token, user: { actor: email, isDemo: false, isAdmin: owner.is_platform_admin, mustChangePassword: owner.must_change_password } };
    });
    attempts.delete(key);
    setSessionCookie(res, token);
    res.json({ user });
  });

  app.post('/api/demo', async (_req, res) => {
    if (!demo) throw new LedgerError('Demo access is unavailable.', 404);
    const { rows: [company] } = await pool.query('SELECT id FROM companies WHERE is_demo');
    if (!company) throw new LedgerError('Initialize the demo workspace before opening it.', 503);
    setSessionCookie(res, await createSession(pool, null, company.id));
    res.json({ user: { actor: 'Demo owner', isDemo: true, isAdmin: false, mustChangePassword: false } });
  });

  app.post('/api/logout', async (req, res) => {
    if (typeof req.cookies[sessionCookie] === 'string') {
      await pool.query('DELETE FROM folio_sessions WHERE token_hash = $1', [hashToken(req.cookies[sessionCookie])]);
    }
    res.clearCookie(sessionCookie, cookieOptions).sendStatus(204);
  });

  app.use('/api', async (req, res, next) => {
    const user = await identity(req);
    if (!user) return res.status(401).json({ error: 'Sign in to continue.' });
    res.locals.user = user;
    next();
  });

  app.post('/api/password', async (req, res) => {
    const user: SessionUser = res.locals.user;
    if (!user.ownerId) throw new LedgerError('This account cannot change its password.', 403);
    const input = payload(req);
    getText(input.currentPassword, 'Current password', 256);
    const currentPassword = input.currentPassword as string;
    const password = newPassword(input.newPassword);
    if (currentPassword === password) throw new LedgerError('Choose a different password.');
    const token = await transaction(async db => {
      const { rows: [owner] } = await db.query('SELECT password_hash FROM folio_users WHERE id = $1 AND active FOR UPDATE', [user.ownerId]);
      if (!owner || !(await comparePassword(currentPassword, owner.password_hash))) {
        throw new LedgerError('Current password is incorrect.', 403);
      }
      await db.query('UPDATE folio_users SET password_hash = $2, must_change_password = false WHERE id = $1',
        [user.ownerId, await hashPassword(password)]);
      await db.query('DELETE FROM folio_sessions WHERE owner_id = $1', [user.ownerId]);
      return createSession(db, user.ownerId);
    });
    setSessionCookie(res, token);
    res.json({ user: publicUser({ ...user, mustChangePassword: false }) });
  });

  app.use('/api', (_req, res, next) => {
    if ((res.locals.user as SessionUser).mustChangePassword) throw new LedgerError('Set your new password to continue.', 403);
    next();
  });
  app.use('/api/admin', admin);

  app.get('/api/workspace', async (req, res) => {
    const { asOf, from } = req.query;
    if (from != null && (asOf == null || getDate(from) > getDate(asOf))) throw new LedgerError('Report start must be on or before the end date.');
    res.json(await readWorkspace(res.locals.user.companyId, asOf, from));
  });

  app.post('/api/entries', async (req, res) => {
    const key = req.get('idempotency-key');
    if (!key) throw new LedgerError('Request key is required.');
    const id = await postEntry(res.locals.user.companyId, payload(req), res.locals.user.actor, key);
    res.status(201).json({ id });
  });

  app.post('/api/entries/:id/reverse', async (req, res) => {
    const key = req.get('idempotency-key');
    if (!key) throw new LedgerError('Request key is required.');
    const id = await reverseEntry(res.locals.user.companyId, getId(req.params.id), payload(req), res.locals.user.actor, key);
    res.status(201).json({ id });
  });

  app.post('/api/contacts', async (req, res) => {
    const input = payload(req);
    const name = getText(input.name, 'Name', 100);
    const email = getText(input.email, 'Email', 254, false);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new LedgerError('Enter a valid email address.');
    if (input.kind !== 'customer' && input.kind !== 'supplier') throw new LedgerError('Select customer or supplier.');
    const { rows: [row] } = await pool.query('INSERT INTO contacts (name, kind, email, company_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, input.kind, email || null, res.locals.user.companyId]);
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
    const { rows: [row] } = await pool.query('INSERT INTO accounts (code, name, category, liquid, company_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [code, name, input.category, liquid, res.locals.user.companyId]);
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

  return app;
}
