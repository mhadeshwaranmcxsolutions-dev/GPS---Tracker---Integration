# Deploying to the server (step by step)

This guide puts the tracker on one DigitalOcean server at `https://track.yourcompany.com`.
Replace `yourcompany.com` with your real domain everywhere below.
Lines in grey boxes are commands: copy them, paste them into the terminal, press Enter.

Time needed: about 45 minutes.

---

## Step 1: Create the server (DigitalOcean "Droplet")

1. Log in to https://cloud.digitalocean.com and click **Create → Droplets**.
2. **Region:** Singapore (closest to Malaysia).
3. **Image:** Ubuntu **24.04 (LTS) x64**.
4. **Size:** Basic → Regular → **2 GB RAM / 1 CPU** (about US$12/month). 1 GB works for a few lorries but is tight.
5. **Authentication:** choose **SSH Key** if you know how, otherwise **Password** (make it long).
6. Tick **Enable automated backups** (about 20% extra). This is a second safety net on top of the nightly database backups.
7. **Hostname:** `mcx-tracker`. Click **Create Droplet**.
8. When it's ready, copy its **IPv4 address** (e.g. `128.199.10.20`). This guide calls it `YOUR_SERVER_IP`.

## Step 2: Firewall (which doors are open)

In DigitalOcean: **Networking → Firewalls → Create Firewall**. Name it `mcx-tracker`.

Inbound rules (delete anything else):

| Type | Protocol | Port | Why |
|------|----------|------|-----|
| SSH | TCP | 22 | So you can log in |
| HTTP | TCP | 80 | Website (redirects to HTTPS) + certificate checks |
| HTTPS | TCP | 443 | Website |
| Custom | TCP | 5055 | Phones using Traccar Client over plain HTTP |
| Custom | TCP | 5023 | GT06 trackers (only needed once you use them) |

Under **Apply to Droplets**, pick `mcx-tracker`, then **Create Firewall**.

> Use this DigitalOcean firewall rather than `ufw` on the server: Docker opens ports itself and goes around `ufw`.

## Step 3: Add the DNS record in Vercel

1. Go to https://vercel.com → your team → **Domains** (left sidebar) → click `yourcompany.com` → **DNS Records** tab.
2. Click **Add record** and fill in exactly:

   | Field | Value |
   |-------|-------|
   | Name  | `track` |
   | Type  | `A` |
   | Value | `YOUR_SERVER_IP` |
   | TTL   | `60` |
   | Comment | `MCX lorry tracker` |

3. Click **Add record**. Make sure there is no other `A`, `AAAA` or `CNAME` record named `track`.
4. Wait 5 minutes, then check from your laptop:
   ```
   nslookup track.yourcompany.com
   ```
   It should show `YOUR_SERVER_IP`. If it doesn't yet, wait a bit longer. Do not start Step 7 until it does, because the HTTPS certificate needs it.

> If your domain has any `CAA` records, one must say `0 issue "letsencrypt.org"`. Most domains have none, which is fine.

## Step 4: Log in to the server

On your laptop (Windows PowerShell or Mac Terminal):
```
ssh root@YOUR_SERVER_IP
```
Type `yes` the first time, then your password if you chose one. You're now typing on the server.

Update it and install Docker (official installer):
```
apt update && apt upgrade -y
curl -fsSL https://get.docker.com | sh
docker compose version
```
The last line should print a version number.

## Step 5: Download the code

The repository is private, so the server needs a read-only key.

1. On the server, create a key:
   ```
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/github_deploy
   cat ~/.ssh/github_deploy.pub
   ```
2. Copy the line it prints (starts with `ssh-ed25519`).
3. On GitHub, open the `GPS---Tracker---Integration` repo → **Settings → Deploy keys → Add deploy key**. Title `mcx-tracker server`, paste the key, leave **Allow write access** unticked, **Add key**.
4. Back on the server:
   ```
   printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n' >> ~/.ssh/config
   cd /opt
   git clone git@github.com:mhadeshwaranmcxsolutions-dev/GPS---Tracker---Integration.git
   cd GPS---Tracker---Integration
   ```
   Type `yes` if asked about GitHub's fingerprint.

## Step 6: Fill in the settings (`.env`)

```
cp .env.example .env
openssl rand -hex 24      # run 3 times, use the outputs below
nano .env
```
In the editor (arrow keys to move), change these lines:

```
SITE_ADDRESS=track.yourcompany.com
HTTP_PORT=80
POSTGRES_PASSWORD=<first random value>
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<a password you will remember, 12+ characters>
SESSION_SECRET=<second random value><third random value>
DEMO_VEHICLES=false
```
Save: **Ctrl+O**, **Enter**, then exit: **Ctrl+X**.

Protect the file so only root can read it:
```
chmod 600 .env
```

## Step 7: Start it

```
docker compose up -d --build
docker compose ps
```
All services should show `running` (or `healthy`). Check that HTTPS worked:
```
docker compose logs caddy | grep -i certificate
```
You should see "certificate obtained successfully". Now open **https://track.yourcompany.com** and log in.

**First things to do on the website:**
1. **Account → Change password** if you want a different one.
2. **Vehicles → Add a lorry** for each phone/tracker, using its exact device ID / IMEI.

## Step 8: Connect phones and trackers

- **Traccar Client app:** Server URL `https://track.yourcompany.com/osmand`, Device identifier = the ID you registered.
- **GT06 / Concox / Jimi trackers:** in `.env` set `GT06_ENABLED=true`, then run `docker compose up -d`.
  Point the tracker at `track.yourcompany.com` port `5023`. Usually that's done by SMS to the tracker's SIM, for example
  `SERVER,1,track.yourcompany.com,5023,0#` (check your model's manual). Register its 15-digit IMEI on the Vehicles page.
  Watch it connect with `docker compose logs -f receiver`.

---

## Backups

- A backup of the database is made **every night at 02:30** (Malaysia time) into `/opt/GPS---Tracker---Integration/backups/`.
  The last 14 are kept (change `BACKUP_KEEP_DAYS` in `.env`).
- Make one right now / test it:
  ```
  docker compose exec backup sh /backup.sh now
  ls -lh backups/
  ```
- **Copy backups off the server** now and then (run this on your laptop):
  ```
  scp -r root@YOUR_SERVER_IP:/opt/GPS---Tracker---Integration/backups ./mcx-backups
  ```
  With DigitalOcean's weekly droplet backups (Step 1) you also have a full copy of the whole server.

**Restoring a backup** (this replaces all current data):
```
cd /opt/GPS---Tracker---Integration
docker compose stop web receiver
docker compose exec -T db sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backups/tracker-YYYYMMDD-HHMM.dump
docker compose start web receiver
```

## Updating to a new version

```
cd /opt/GPS---Tracker---Integration
git pull
docker compose up -d --build
```

## Everyday commands

| Do this | Command (inside `/opt/GPS---Tracker---Integration`) |
|---|---|
| Is everything running? | `docker compose ps` |
| Live logs | `docker compose logs -f` (Ctrl+C to stop) |
| Restart everything | `docker compose restart` |
| Disk space | `df -h` |

## Troubleshooting

| Problem | Fix |
|---|---|
| Site doesn't load / certificate error | Check `nslookup track.yourcompany.com` shows your server IP, ports 80 and 443 are in the firewall, then `docker compose restart caddy` and read `docker compose logs caddy`. |
| Can't log in | Username/password come from `.env` **only the first time** the site starts. To reset: `docker compose exec db psql -U tracker -d tracker -c "DELETE FROM users;"`, then `docker compose restart web` (recreates the admin from `.env`). |
| Lorry not showing | On the Vehicles page check the device ID matches exactly and the lorry is Active. `docker compose logs receiver` shows "rejected unregistered device …" if the ID is wrong. |
| `web` keeps restarting | `docker compose logs web`. Usually `SESSION_SECRET` is too short or still the example text. |
