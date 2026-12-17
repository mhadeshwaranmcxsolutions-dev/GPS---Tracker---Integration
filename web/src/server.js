// The website. Runs on Vercel in production, or in Docker on your laptop.
// It has no database access: it asks the private API on the server for data,
// using API_URL and the secret API_KEY.

import express from 'express';
import cookieSession from 'cookie-session';
import { readFileSync } from 'node:fs';

const API_URL = (process.env.API_URL || '').replace(/\/$/, '');
const API_KEY = process.env.API_KEY || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';

const problems = [];
if (!API_URL) problems.push('API_URL is not set (e.g. https://gps.mcx-solutions.tech/api)');
if (API_KEY.length < 32 || API_KEY.startsWith('replace-with')) problems.push('API_KEY must be a random string of at least 32 characters, the same as on the server (it is still empty, too short, or the example text)');
if (SESSION_SECRET.length < 32 || SESSION_SECRET.startsWith('replace-with')) problems.push('SESSION_SECRET must be a random string of at least 32 characters (it is still empty, too short, or the example text)');
if (problems.length) console.error('Configuration problem:\n- ' + problems.join('\n- '));

// Pages are read once at start-up (static paths so Vercel bundles them).
const views = {
  login: readFileSync(new URL('../views/login.html', import.meta.url), 'utf8'),
  live: readFileSync(new URL('../views/live.html', import.meta.url), 'utf8'),
  history: readFileSync(new URL('../views/history.html', import.meta.url), 'utf8'),
  vehicles: readFileSync(new URL('../views/vehicles.html', import.meta.url), 'utf8'),
  account: readFileSync(new URL('../views/account.html', import.meta.url), 'utf8'),
};

async function callApi(path, { method = 'GET', body, userId } = {}) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      ...(userId ? { 'X-User-Id': String(userId) } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  if (problems.length) {
    // Only variable names are shown, never their values.
    return res.status(500).type('text').send('Website is not configured yet. Fix these settings, then restart the website:\n\n- ' + problems.join('\n- '));
  }
  next();
});
app.use(cookieSession({
  name: 'mcx_session',
  secret: SESSION_SECRET || 'unset',
  httpOnly: true,
  sameSite: 'strict',
  maxAge: 12 * 60 * 60 * 1000, // 12 hours
}));
app.use((req, _res, next) => { req.sessionOptions.secure = req.secure; next(); });
app.use((_req, res, next) => {
  res.set({ 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Cache-Control': 'no-store' });
  next();
});
app.use(express.urlencoded({ extended: false, limit: '10kb' }));
app.use(express.json({ limit: '10kb' }));

// Static files (Vercel serves public/ itself; this is for laptop testing)
app.use(express.static(new URL('../public', import.meta.url).pathname, { maxAge: '1h' }));

const html = (name) => (_req, res) => res.type('html').send(views[name]);

app.get('/health', (_req, res) => res.send('ok'));
app.get('/login', html('login'));

app.post('/login', async (req, res, next) => {
  try {
    const { status, data } = await callApi('/auth/login', {
      method: 'POST',
      body: { username: String(req.body.username ?? ''), password: String(req.body.password ?? '') },
    });
    if (status === 429) return res.redirect('/login?error=locked');
    if (data.error === 'invalid API key') { console.error('API rejected our API_KEY'); return res.redirect('/login?error=key'); }
    if (status !== 200) return res.redirect(status === 401 ? '/login?error=1' : '/login?error=server');
    req.session = { userId: data.id, username: data.username };
    res.redirect('/');
  } catch (e) { next(e); }
});

app.post('/logout', (req, res) => { req.session = null; res.redirect('/login'); });

// ---------- Everything below needs a login ----------
app.use((req, res, next) => {
  if (req.session?.userId) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'login required' });
  res.redirect('/login');
});

app.get('/', html('live'));
app.get('/history', html('history'));
app.get('/vehicles', html('vehicles'));
app.get('/account', html('account'));

app.get('/api/me', (req, res) => res.json({ username: req.session.username }));

// Forward the browser's data requests to the private API.
const ALLOWED = [
  ['GET', /^\/live$/], ['GET', /^\/history$/], ['GET', /^\/vehicles$/],
  ['POST', /^\/vehicles$/], ['PUT', /^\/vehicles\/\d+$/], ['POST', /^\/password$/],
];
app.use('/api', async (req, res, next) => {
  try {
    if (!ALLOWED.some(([m, re]) => m === req.method && re.test(req.path))) return res.status(404).json({ error: 'not found' });
    if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
    const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
    const { status, data } = await callApi(req.path + query, {
      method: req.method,
      body: req.method === 'GET' ? undefined : req.body,
      userId: req.session.userId,
    });
    res.status(status).json(data);
  } catch (e) { next(e); }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  if (res.headersSent) return;
  const unreachable = err.name === 'TimeoutError' || err.cause?.code;
  res.status(502).json({ error: unreachable ? 'Cannot reach the tracking server. Try again in a minute.' : 'server error' });
});

export default app;

// On Vercel the app is exported; on a laptop/server we start a listener.
if (!process.env.VERCEL) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => console.log(`website listening on port ${port}, using API at ${API_URL}`));
}
