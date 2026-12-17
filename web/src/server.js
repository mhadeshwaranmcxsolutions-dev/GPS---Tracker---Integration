import express from 'express';
import cookieSession from 'cookie-session';
import bcrypt from 'bcryptjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';
import { waitForDb, ensureAdmin, ensureDemoVehicles } from './setup.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');
const leafletDir = path.join(here, '..', 'node_modules', 'leaflet', 'dist');

const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32 || SESSION_SECRET.startsWith('replace-with')) {
  console.error('SESSION_SECRET must be set to a random string of at least 32 characters (openssl rand -hex 32).');
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // behind Caddy

app.use(cookieSession({
  name: 'mcx_session',
  secret: SESSION_SECRET,
  httpOnly: true,
  sameSite: 'strict',
  maxAge: 12 * 60 * 60 * 1000, // 12 hours
}));
app.use((req, _res, next) => { req.sessionOptions.secure = req.secure; next(); });
app.use((_req, res, next) => {
  res.set({
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  next();
});
app.use(express.urlencoded({ extended: false, limit: '10kb' }));
app.use(express.json({ limit: '10kb' }));

app.get('/health', (_req, res) => res.send('ok'));
app.use('/vendor/leaflet', express.static(leafletDir, { maxAge: '7d' }));
app.get('/style.css', (_req, res) => res.sendFile(path.join(publicDir, 'style.css')));

// ---------- Login ----------
const failures = new Map(); // ip -> { count, until }
const LOCK_AFTER = 10;
const LOCK_MS = 15 * 60 * 1000;

app.get('/login', (_req, res) => res.sendFile(path.join(publicDir, 'login.html')));

app.post('/login', async (req, res) => {
  const ip = req.ip;
  const f = failures.get(ip);
  if (f && f.count >= LOCK_AFTER && Date.now() < f.until) return res.redirect('/login?error=locked');
  const { username = '', password = '' } = req.body;
  const { rows } = await pool.query('SELECT id, username, password_hash FROM users WHERE username = $1', [String(username)]);
  const user = rows[0];
  const ok = user && await bcrypt.compare(String(password), user.password_hash);
  if (!ok) {
    const n = (f && Date.now() < f.until ? f.count : 0) + 1;
    failures.set(ip, { count: n, until: Date.now() + LOCK_MS });
    return res.redirect('/login?error=1');
  }
  failures.delete(ip);
  req.session = { userId: user.id, username: user.username };
  res.redirect('/');
});

app.post('/logout', (req, res) => { req.session = null; res.redirect('/login'); });

// ---------- Everything below needs a login ----------
app.use((req, res, next) => {
  if (req.session?.userId) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'login required' });
  res.redirect('/login');
});

// Mutating API calls must be JSON (blocks cross-site form posts).
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'JSON required' });
  next();
});

const page = (file) => (_req, res) => res.sendFile(path.join(publicDir, file));
app.get('/', page('live.html'));
app.get('/history', page('history.html'));
app.get('/vehicles', page('vehicles.html'));
app.get('/account', page('account.html'));
app.use('/js', express.static(path.join(publicDir, 'js')));

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

app.get('/api/me', (req, res) => res.json({ username: req.session.username }));

// Latest position of every active lorry
app.get('/api/live', wrap(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT v.id, v.name, v.plate_number, v.device_id,
           p.lat, p.lon, p.speed, p.heading, p.ignition, p.recorded_at
      FROM vehicles v
      LEFT JOIN LATERAL (
        SELECT lat, lon, speed, heading, ignition, recorded_at
          FROM positions WHERE vehicle_id = v.id
         ORDER BY recorded_at DESC LIMIT 1
      ) p ON TRUE
     WHERE v.active
     ORDER BY v.name`);
  res.json({ serverTime: new Date().toISOString(), vehicles: rows });
}));

// Route of one lorry between two times
const MAX_POINTS = 50000;
app.get('/api/history', wrap(async (req, res) => {
  const vehicleId = Number(req.query.vehicle_id);
  const from = new Date(String(req.query.from));
  const to = new Date(String(req.query.to));
  if (!Number.isInteger(vehicleId) || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
    return res.status(400).json({ error: 'choose a lorry and a valid date range' });
  }
  if (to - from > 31 * 24 * 3600 * 1000) return res.status(400).json({ error: 'date range can be at most 31 days' });
  const { rows } = await pool.query(
    `SELECT lat, lon, speed, heading, ignition, recorded_at FROM positions
      WHERE vehicle_id = $1 AND recorded_at BETWEEN $2 AND $3
      ORDER BY recorded_at LIMIT $4`,
    [vehicleId, from, to, MAX_POINTS + 1],
  );
  res.json({ truncated: rows.length > MAX_POINTS, points: rows.slice(0, MAX_POINTS) });
}));

// ---------- Vehicles ----------
function cleanVehicle(body) {
  const name = String(body.name ?? '').trim();
  const plate = String(body.plate_number ?? '').trim().toUpperCase();
  const device = String(body.device_id ?? '').trim();
  if (!name || name.length > 100) return { error: 'Name is required (max 100 characters).' };
  if (!plate || plate.length > 20) return { error: 'Plate number is required (max 20 characters).' };
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(device)) return { error: 'Device ID must be 3-32 letters or digits (usually the 15-digit IMEI).' };
  return { name, plate, device, active: body.active === undefined ? true : Boolean(body.active) };
}

const uniqueError = (e, res) => {
  if (e.code === '23505') { res.status(409).json({ error: 'Another lorry already uses that device ID.' }); return true; }
  return false;
};

app.get('/api/vehicles', wrap(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT v.id, v.name, v.plate_number, v.device_id, v.active,
           (SELECT max(recorded_at) FROM positions WHERE vehicle_id = v.id) AS last_seen
      FROM vehicles v ORDER BY v.active DESC, v.name`);
  res.json(rows);
}));

app.post('/api/vehicles', wrap(async (req, res) => {
  const v = cleanVehicle(req.body);
  if (v.error) return res.status(400).json(v);
  try {
    const { rows } = await pool.query(
      'INSERT INTO vehicles (name, plate_number, device_id, active) VALUES ($1, $2, $3, $4) RETURNING *',
      [v.name, v.plate, v.device, v.active],
    );
    res.status(201).json(rows[0]);
  } catch (e) { if (!uniqueError(e, res)) throw e; }
}));

app.put('/api/vehicles/:id', wrap(async (req, res) => {
  const v = cleanVehicle(req.body);
  if (v.error) return res.status(400).json(v);
  try {
    const { rows } = await pool.query(
      `UPDATE vehicles SET name = $1, plate_number = $2, device_id = $3, active = $4, updated_at = now()
        WHERE id = $5 RETURNING *`,
      [v.name, v.plate, v.device, v.active, Number(req.params.id)],
    );
    if (!rows[0]) return res.status(404).json({ error: 'not found' });
    res.json(rows[0]);
  } catch (e) { if (!uniqueError(e, res)) throw e; }
}));

// ---------- Account ----------
app.post('/api/password', wrap(async (req, res) => {
  const { current = '', next: newPw = '' } = req.body;
  if (String(newPw).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.session.userId]);
  if (!rows[0] || !(await bcrypt.compare(String(current), rows[0].password_hash))) {
    return res.status(400).json({ error: 'Current password is wrong.' });
  }
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(String(newPw), 12), req.session.userId]);
  res.json({ ok: true });
}));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'server error' });
});

await waitForDb();
await ensureAdmin();
await ensureDemoVehicles();
const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => console.log(`website listening on port ${port}`));
