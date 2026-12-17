# Deploying to the server (step by step)

The system lives in two places:

- **DigitalOcean server** at `gps.yourcompany.com`: receives GPS data, stores it, makes backups, and runs a private API.
- **Vercel** at `track.yourcompany.com`: the website you and your staff log in to.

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
| HTTP | TCP | 80 | HTTPS certificate checks (redirects to HTTPS) |
| HTTPS | TCP | 443 | Phones over HTTPS + the private API the website uses |
| Custom | TCP | 5055 | Phones using Traccar Client over plain HTTP |
| Custom | TCP | 5023 | GT06 trackers (only needed once you use them) |

Under **Apply to Droplets**, pick `mcx-tracker`, then **Create Firewall**.

> Use this DigitalOcean firewall rather than `ufw` on the server: Docker opens ports itself and goes around `ufw`.

## Step 3: Add the server's DNS record in Vercel

1. Go to https://vercel.com → your team → **Domains** (left sidebar) → click `yourcompany.com` → **DNS Records** tab.
2. Click **Add record** and fill in exactly:

   | Field | Value |
   |-------|-------|
   | Name  | `gps` |
   | Type  | `A` |
   | Value | `YOUR_SERVER_IP` |
   | TTL   | `60` |
   | Comment | `MCX GPS server` |

3. Click **Add record**. Make sure there is no other `A`, `AAAA` or `CNAME` record named `gps`.
   (The `track` record for the website is added in Step 9; Vercel does it for you.)
4. Wait 5 minutes, then check from your laptop:
   ```
   nslookup gps.yourcompany.com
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
openssl rand -hex 32      # run 3 times, use the outputs below
nano .env
```
In the editor (arrow keys to move), change these lines:

```
SITE_ADDRESS=gps.yourcompany.com
HTTP_PORT=80
POSTGRES_PASSWORD=<first random value>
API_KEY=<second random value>
ADMIN_USERNAME=admin
ADMIN_PASSWORD=<a password you will remember, 12+ characters>
DEMO_VEHICLES=false
```
Keep the **third** random value for Vercel's `SESSION_SECRET` in Step 9. Copy the `API_KEY` value somewhere safe for a moment too, because Vercel needs the same value.
(`SESSION_SECRET` in this file is only used on your laptop; leave it.)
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
You should see "certificate obtained successfully". Open **https://gps.yourcompany.com** in your browser:
it should just say `MCX GPS server`. That's correct; the website itself goes on Vercel next.

## Step 8: Put the website on Vercel

1. Make sure Vercel can see the repo: in Vercel go to **Account Settings → Authentication / Git** (or follow the prompt in the next step)
   and allow access to `mhadeshwaranmcxsolutions-dev/GPS---Tracker---Integration`.
2. In Vercel, click **Add New… → Project**, find **GPS---Tracker---Integration** and click **Import**.
3. On the setup screen:
   - **Root Directory:** click **Edit** and choose `web`. (Important: not the top folder.)
   - **Framework Preset:** Vercel should pick **Express** by itself. Leave build settings empty.
   - **Environment Variables:** add these three:

     | Name | Value |
     |------|-------|
     | `API_URL` | `https://gps.yourcompany.com/api` |
     | `API_KEY` | exactly the same `API_KEY` as in the server's `.env` |
     | `SESSION_SECRET` | the third random value from Step 6 |

4. Click **Deploy**. When it finishes, open the `….vercel.app` link it shows and log in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
   The website runs in Vercel's Singapore region (set in `web/vercel.json`) so it's close to the server.

## Step 9: Give the website its address (`track.yourcompany.com`)

1. In the Vercel project go to **Settings → Domains → Add Domain**, type `track.yourcompany.com`, and confirm.
2. Because your domain's DNS is already managed by Vercel, Vercel adds the `track` record for you.
   If it shows "Invalid Configuration", check **Domains → yourcompany.com → DNS Records** has no old `track` record, and delete any you find.
3. After a minute, open **https://track.yourcompany.com** and log in.

**First things to do on the website:**
1. **Account → Change password** if you want a different one.
2. **Vehicles → Add a lorry** for each phone/tracker, using its exact device ID / IMEI.

From now on, every push to the `main` branch on GitHub redeploys the website automatically.

> **Vercel plan:** Vercel's free Hobby plan is for personal, non-commercial use. For a company site, use a Pro plan
> (or the same team/plan your other MCX sites use).

## Step 10: Connect phones and trackers

- **Traccar Client app:** Server URL `https://gps.yourcompany.com/osmand`, Device identifier = the ID you registered.
- **GT06 / Concox / Jimi trackers:** in `.env` set `GT06_ENABLED=true`, then run `docker compose up -d`.
  Point the tracker at `gps.yourcompany.com` port `5023`. Usually that's done by SMS to the tracker's SIM, for example
  `SERVER,1,gps.yourcompany.com,5023,0#` (check your model's manual). Register its 15-digit IMEI on the Vehicles page.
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
docker compose stop api receiver
docker compose exec -T db sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backups/tracker-YYYYMMDD-HHMM.dump
docker compose start api receiver
```

## Updating to a new version

- **Website:** automatic. Vercel redeploys whenever `main` changes on GitHub.
- **Server:**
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
| `https://gps.yourcompany.com` doesn't load / certificate error | Check `nslookup gps.yourcompany.com` shows your server IP, ports 80 and 443 are in the firewall, then `docker compose restart caddy` and read `docker compose logs caddy`. |
| Website says "Website is not configured yet" | A Vercel environment variable is missing or too short. Fix it in Vercel → Settings → Environment Variables, then **Deployments → ⋯ → Redeploy**. |
| Website says "Cannot reach the tracking server" | The server is down or `API_URL` is wrong. Open `https://gps.yourcompany.com` (should say `MCX GPS server`) and run `docker compose ps` on the server. |
| Login says "API keys do not match" | `API_KEY` must be **exactly** the same in Vercel and in the server's `.env`. Fix it in Vercel, then redeploy. |
| Login says wrong password | The admin account is created from `.env` **only the first time** the server starts. To reset it: `docker compose exec db psql -U tracker -d tracker -c "DELETE FROM users;"` then `docker compose restart api`. |
| Lorry not showing | On the Vehicles page check the device ID matches exactly and the lorry is Active. `docker compose logs receiver` shows "rejected unregistered device …" if the ID is wrong. |
| `api` keeps restarting | `docker compose logs api`. Usually `API_KEY` is too short or still the example text. |
