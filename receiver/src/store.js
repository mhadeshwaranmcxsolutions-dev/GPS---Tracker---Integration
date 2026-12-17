// The one place that turns a decoded position into a database row.
// Every protocol hands positions here in the same "normalized" shape:
//
//   { deviceId, lat, lon, speed (km/h|null), heading (deg|null),
//     ignition (bool|null), recordedAt (Date), protocol }
//
// Unknown or deactivated devices are rejected.

import { pool } from './db.js';

const CACHE_MS = 30_000;
const cache = new Map(); // deviceId -> { vehicleId|null, at }

export async function findActiveVehicle(deviceId) {
  const hit = cache.get(deviceId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.vehicleId;
  const { rows } = await pool.query(
    'SELECT id FROM vehicles WHERE device_id = $1 AND active = TRUE',
    [deviceId],
  );
  const vehicleId = rows[0]?.id ?? null;
  cache.set(deviceId, { vehicleId, at: Date.now() });
  return vehicleId;
}

export function validatePosition(p) {
  if (!p || typeof p.deviceId !== 'string' || !p.deviceId.trim()) return 'missing device id';
  if (!Number.isFinite(p.lat) || p.lat < -90 || p.lat > 90) return 'invalid latitude';
  if (!Number.isFinite(p.lon) || p.lon < -180 || p.lon > 180) return 'invalid longitude';
  if (!(p.recordedAt instanceof Date) || Number.isNaN(p.recordedAt.getTime())) return 'invalid time';
  return null;
}

/** @returns {Promise<'saved'|'unknown_device'|string>} */
export async function savePosition(p) {
  const problem = validatePosition(p);
  if (problem) return problem;
  const vehicleId = await findActiveVehicle(p.deviceId);
  if (!vehicleId) return 'unknown_device';
  await pool.query(
    `INSERT INTO positions (vehicle_id, lat, lon, speed, heading, ignition, recorded_at, protocol)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [vehicleId, p.lat, p.lon, p.speed ?? null, p.heading ?? null, p.ignition ?? null, p.recordedAt, p.protocol],
  );
  return 'saved';
}
