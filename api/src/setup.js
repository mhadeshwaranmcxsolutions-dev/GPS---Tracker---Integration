// Runs once at start-up: create the first admin account and (optionally) demo lorries.
import bcrypt from 'bcryptjs';
import { pool } from './db.js';

export async function waitForDb() {
  for (let i = 1; ; i++) {
    try { await pool.query('SELECT 1'); return; } catch (e) {
      if (i >= 30) throw e;
      console.log('waiting for database...');
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

export async function ensureAdmin() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return;
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password) throw new Error('Set ADMIN_USERNAME and ADMIN_PASSWORD in .env to create the first login.');
  if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters.');
  await pool.query('INSERT INTO users (username, password_hash) VALUES ($1, $2)', [username, await bcrypt.hash(password, 12)]);
  console.log(`created admin user "${username}"`);
}

export async function ensureDemoVehicles() {
  if (String(process.env.DEMO_VEHICLES).toLowerCase() !== 'true') return;
  const demo = [
    ['Lorry 1 (demo)', 'WXX 1001', 'SIM001'],
    ['Lorry 2 (demo)', 'WXX 1002', 'SIM002'],
    ['Lorry 3 (demo)', 'WXX 1003', 'SIM003'],
  ];
  for (const [name, plate, device] of demo) {
    await pool.query(
      `INSERT INTO vehicles (name, plate_number, device_id) VALUES ($1, $2, $3) ON CONFLICT (device_id) DO NOTHING`,
      [name, plate, device],
    );
  }
}
