// Private data API. Runs on the server next to the database.
// Only the website may call it: every request must carry  Authorization: Bearer <API_KEY>.
// The website tells the API which user is signed in with the X-User-Id header.

import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { pool } from './db.js';
import { waitForDb, ensureAdmin, ensureDemoVehicles } from './setup.js';

const API_KEY = process.env.API_KEY || '';
if (API_KEY.length < 32 || API_KEY.startsWith('replace-with')) {
  console.error('API_KEY must be set to a random string of at least 32 characters (openssl rand -hex 32).');
  process.exit(1);
}
const keyHash = crypto.createHash('sha256').update(API_KEY).digest();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));

app.get('/health', (_req, res) => res.send('ok'));

// Every other route needs the API key.
app.use((req, res, next) => {
  const given = (req.get('authorization') || '').replace(/^Bearer /, '');
  const ok = crypto.timingSafeEqual(crypto.createHash('sha256').update(given).digest(), keyHash);
  if (!ok) return res.status(401).json({ error: 'invalid API key' });
  next();
});

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

// ---------- Login check ----------
const failures = new Map(); // username -> { count, until }
const LOCK_AFTER = 10;
const LOCK_MS = 15 * 60 * 1000;

app.post('/auth/login', wrap(async (req, res) => {
  const username = String(req.body.username ?? '');
  const password = String(req.body.password ?? '');
  const f = failures.get(username);
  if (f && f.count >= LOCK_AFTER && Date.now() < f.until) return res.status(429).json({ error: 'locked' });
  const { rows } = await pool.query('SELECT id, username, password_hash FROM users WHERE username = $1', [username]);
  const user = rows[0];
  const ok = user && (await bcrypt.compare(password, user.password_hash));
  if (!ok) {
    const n = (f && Date.now() < f.until ? f.count : 0) + 1;
    failures.set(username, { count: n, until: Date.now() + LOCK_MS });
    return res.status(401).json({ error: 'wrong username or password' });
  }
  failures.delete(username);
  res.json({ id: user.id, username: user.username });
}));

// Routes below act for a signed-in user.
app.use((req, res, next) => {
  req.userId = Number(req.get('x-user-id'));
  if (!Number.isInteger(req.userId) || req.userId <= 0) return res.status(400).json({ error: 'missing user' });
  next();
});

// Latest position of every active lorry
app.get('/live', wrap(async (_req, res) => {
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
app.get('/history', wrap(async (req, res) => {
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

app.get('/vehicles', wrap(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT v.id, v.name, v.plate_number, v.device_id, v.active,
           (SELECT max(recorded_at) FROM positions WHERE vehicle_id = v.id) AS last_seen
      FROM vehicles v ORDER BY v.active DESC, v.name`);
  res.json(rows);
}));

app.post('/vehicles', wrap(async (req, res) => {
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

app.put('/vehicles/:id', wrap(async (req, res) => {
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
app.post('/password', wrap(async (req, res) => {
  const { current = '', next: newPw = '' } = req.body;
  if (String(newPw).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.userId]);
  if (!rows[0] || !(await bcrypt.compare(String(current), rows[0].password_hash))) {
    return res.status(400).json({ error: 'Current password is wrong.' });
  }
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(String(newPw), 12), req.userId]);
  res.json({ ok: true });
}));

app.use((_req, res) => res.status(404).json({ error: 'not found' }));
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'server error' });
});

await waitForDb();
await ensureAdmin();
await ensureDemoVehicles();
const port = Number(process.env.PORT || 4000);
app.listen(port, '0.0.0.0', () => console.log(`API listening on port ${port}`));
