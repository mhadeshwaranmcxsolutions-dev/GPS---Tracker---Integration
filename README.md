# MCX Lorry Tracking

Live GPS tracking for MCX lorries (location only).

- **Live map** of all lorries with name, speed and last-update time (refreshes every 10 s)
- **Trip history**: pick a lorry and a date range, see the route, distance and top speed
- **Vehicles**: add, edit, deactivate lorries
- **Receiver** that only accepts registered device IDs (IMEI)
  - OsmAnd protocol (HTTP) for the **Traccar Client** phone app: on now
  - GT06 (Concox / Jimi) over TCP: prepared, switched off until real trackers arrive
- **Simulator** with 3 fake lorries driving around Kuala Lumpur
- HTTPS (automatic, via Caddy), daily database backups

## How it fits together

```
 phone / tracker ──► receiver (port 5055 HTTP, 5023 TCP) ──► PostgreSQL ◄── website ◄── Caddy (HTTPS) ◄── you
                                                                  │
                                                           backup (nightly)
```

Everything runs with Docker Compose on one machine:

| Folder        | What it is |
|---------------|------------|
| `receiver/`   | Accepts GPS data. One file per tracker type in `receiver/src/protocols/` |
| `web/`        | The website and its API (Node.js + Leaflet maps) |
| `db/init/`    | Database tables, created automatically on first start |
| `caddy/`      | Web server in front, handles HTTPS certificates |
| `backup/`     | Nightly `pg_dump` script |
| `simulator/`  | Fake lorries for testing |
| `docs/DEPLOY.md` | Step-by-step server setup |

---

## 1. Run it on your laptop

**You need:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows or Mac) and [Git](https://git-scm.com/downloads).

1. Open a terminal (Windows: *PowerShell*; Mac: *Terminal*) and download the code:
   ```
   git clone https://github.com/mhadeshwaranmcxsolutions-dev/GPS---Tracker---Integration.git
   cd GPS---Tracker---Integration
   ```
2. Make your settings file:
   ```
   cp .env.example .env
   ```
   Open `.env` in any text editor and change:
   - `POSTGRES_PASSWORD`: any long password
   - `ADMIN_PASSWORD`: the password you'll log in with (8+ characters)
   - `SESSION_SECRET`: a random string of at least 32 characters.
     Mac/Linux: run `openssl rand -hex 32` and paste the result. Windows: just type about 40 random letters and numbers.

   Leave the rest as it is. `DEMO_VEHICLES=true` creates 3 demo lorries for the simulator.
3. Start everything, including the simulator:
   ```
   docker compose --profile demo up -d --build
   ```
   The first time takes a few minutes.
4. Open **http://localhost:8080** and log in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
   Three demo lorries should be moving around KL within a few seconds.

Useful commands:

| Do this | Command |
|---|---|
| See what's running | `docker compose ps` |
| See logs (Ctrl+C to exit) | `docker compose logs -f receiver web` |
| Stop the simulator only | `docker compose stop simulator` |
| Stop everything | `docker compose --profile demo down` |
| Wipe the database and start fresh | `docker compose --profile demo down -v` |

### Test with your phone (Traccar Client)

1. Install **Traccar Client** (Android / iPhone).
2. In the app, note the **Device identifier** (or set your own, e.g. `PHONE01`).
3. On the website's **Vehicles** page, add a lorry with that exact device ID.
4. Find your laptop's local IP address (Windows: `ipconfig`, Mac: System Settings → Wi-Fi → Details), e.g. `192.168.1.20`.
5. In the app set **Server URL** to `http://192.168.1.20:5055`, then turn tracking on.
   Phone and laptop must be on the same Wi-Fi. Your laptop firewall may ask to allow Docker; say yes.
6. Walk around. Your phone appears on the live map.

After deploying, use `https://track.yourcompany.com/osmand` as the Server URL instead.

---

## 2. Put it on the server

Follow **[docs/DEPLOY.md](docs/DEPLOY.md)**. It covers the DigitalOcean server, the Vercel DNS record, HTTPS and backups.

---

## Secrets

All passwords live in `.env`, which is listed in `.gitignore` and is never committed.
Only `.env.example` (with placeholder values) is in git. Never paste real passwords into any other file.

## Adding a new tracker type

1. Create `receiver/src/protocols/<name>.js` that exports
   `{ name, enabled(env), port(env), start({ port, save, log }) }`.
2. Decode each message into
   `{ deviceId, lat, lon, speed (km/h), heading, ignition, recordedAt (Date), protocol }`
   and call `await save(position)`. It returns `'saved'`, `'unknown_device'` or an error text.
3. Add it to the list in `receiver/src/protocols/index.js` and publish its port in `docker-compose.yml`.

`gt06.js` is a complete example. To switch it on for real Concox/Jimi trackers, set `GT06_ENABLED=true` in `.env`,
restart, and set the tracker's server to `<server IP or track.yourcompany.com>` port `5023` (usually by SMS command,
e.g. `SERVER,1,track.yourcompany.com,5023,0#`; check your model's manual). GT06 support has been tested against
the protocol specification but not yet a physical device, so watch `docker compose logs receiver` the first time.

## Tests

```
cd receiver && npm install && npm test
```
