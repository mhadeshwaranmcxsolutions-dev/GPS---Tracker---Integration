-- Runs automatically the FIRST time the database container starts (empty data volume).

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS vehicles (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  plate_number TEXT NOT NULL,
  device_id    TEXT NOT NULL UNIQUE,      -- tracker IMEI or phone app identifier
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS positions (
  id          BIGSERIAL PRIMARY KEY,
  vehicle_id  INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  lat         DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lon         DOUBLE PRECISION NOT NULL CHECK (lon BETWEEN -180 AND 180),
  speed       DOUBLE PRECISION,           -- km/h
  heading     DOUBLE PRECISION,           -- degrees, 0 = north
  ignition    BOOLEAN,                    -- NULL when the tracker does not report it
  recorded_at TIMESTAMPTZ NOT NULL,       -- time the GPS fix was taken (from the tracker)
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  protocol    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS positions_vehicle_time_idx ON positions (vehicle_id, recorded_at);
