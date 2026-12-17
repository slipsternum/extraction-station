# Deploying the kiosk to applepie

applepie is a Raspberry Pi 4B (aarch64). Following the house rules, the kiosk lives in `~/programs/coffee-kiosk` and runs as `jayhan` under systemd, on `127.0.0.1:8087`. It is reachable only inside the tailnet, at `https://applepie.minotaur-pomfret.ts.net/coffee-kiosk/` through Nginx (section 4).

A Claude session with SSH to applepie does the deploy. It fetches the `kiosk` branch of `github.com/slipsternum/extraction-station` into a cache clone on the Pi, then packs a release with `scripts/release.sh`. That script only runs `git archive` and `tar`, so nothing is built on the Pi. The only install step is `uv sync --frozen --no-dev`.

Every command below runs on applepie as `jayhan`, who has passwordless sudo. Set these variables first in each shell:

```bash
P=/home/jayhan/programs/coffee-kiosk
UV=${UV:-/home/jayhan/.local/bin/uv}     # uv is not on PATH in non-interactive ssh or systemd
```

The old Telegram bot runs as `extraction-station.service` from `~/programs/extraction-station`. The kiosk never uses that folder or that unit, and nothing here touches them.

applepie (recorded 2026-12-17) runs Debian 13 trixie on aarch64, with Python 3.13.5, uv 0.13.1 at `/home/jayhan/.local/bin/uv`, git and sqlite3. Its time zone is Asia/Singapore.

## Layout

```
/home/jayhan/programs/coffee-kiosk/
├── repo/                    cache clone of the repository (branch kiosk), used only to pack releases
├── releases/<version>/      one folder per release (version = 12-char commit hash)
├── current -> releases/<version>
├── shared/.env              secrets and settings, kept across releases (mode 600)
├── shared/data/             kiosk.sqlite and images/ (KIOSK_DATA_DIR)
└── backups/<YYYYmmdd-HHMMSS>/   kiosk.sqlite + images.tar.gz, kept 14 days
```

## 1. Prerequisites check

Read the current state first and change nothing yet:

```bash
uname -m                                  # aarch64
whoami                                    # jayhan
python3 --version                         # used by the backup job; any 3.x works
git --version
$UV --version                             # 0.13.x
tailscale version && tailscale status --self
tailscale serve status                    # note every port already mapped; :443 is funnelled, :8443 is SMUC
ss -ltnp 'sport = :8087'                  # must print no listener
```

If `$UV` does not exist, install uv for jayhan; it goes to `~/.local/bin`:

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
$UV --version
```

The app needs Python 3.11 or newer. The system Python 3.13 qualifies, and `uv sync` uses it.

If port 8087 is taken, stop and report it, because the app, the units and the checks all assume 8087.

## 2. Pack a release on the Pi (main route)

First time only, create the cache clone:

```bash
mkdir -p $P/releases $P/shared/data $P/backups
git clone --branch kiosk https://github.com/slipsternum/extraction-station.git $P/repo
```

Every deploy:

```bash
git -C $P/repo fetch origin kiosk
git -C $P/repo checkout --detach origin/kiosk         # so scripts/release.sh is the shipped version
V=$(git -C $P/repo rev-parse --short=12 origin/kiosk)
$P/repo/scripts/release.sh origin/kiosk               # writes $P/repo/dist/coffee-kiosk-$V.tar.gz
tar -xzf $P/repo/dist/coffee-kiosk-$V.tar.gz -C $P/releases
mv $P/releases/coffee-kiosk-$V $P/releases/$V
rm $P/repo/dist/coffee-kiosk-$V.tar.gz
(cd $P/releases/$V && $UV sync --frozen --no-dev)
cat $P/releases/$V/VERSION                            # equals $V
```

A release holds the source, `static/`, `deploy/`, `scripts/`, `uv.lock` and a `VERSION` file. It has no tests, `legacy/` or `design/`.

### Alternative: build elsewhere and copy

On cheese-foam or any machine with the repository, run `scripts/release.sh <ref>`. Copy `dist/coffee-kiosk-<version>.tar.gz` to applepie by one of these routes:

- Taildrop: `tailscale file cp <tarball> applepie:` on the sender, then `tailscale file get ~/` on the Pi.
- `scp <tarball> jayhan@applepie:~/`

Then run the `tar`, `mv` and `uv sync` lines above with the tarball path in `~/`.

## 3. First install

After section 2 has produced `$P/releases/$V`:

```bash
ln -sfn $P/releases/$V $P/current
cp $P/current/.env.example $P/shared/.env
chmod 600 $P/shared/.env

sudo cp $P/current/deploy/kiosk.service $P/current/deploy/kiosk-backup.service \
        $P/current/deploy/kiosk-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kiosk.service kiosk-backup.timer
systemctl status kiosk --no-pager
curl -s http://127.0.0.1:8087/api/health
```

Keep the `KIOSK_*` lines in `shared/.env` commented out. The units set the data dir, host and port, and a value in the env file would override them. A relative data dir there would put the database inside a release folder.

The health response shows `"status":"ok"`, `"version":"<V>"` and `"busy":false`. The database starts empty, with no beans, the five default reminders and the default settings.

The units name `jayhan` and `/home/jayhan/programs/coffee-kiosk` directly. If either ever changes, edit `deploy/*.service` in the repository rather than on the Pi.

## 4. HTTPS inside the tailnet only

The kiosk lives at `https://applepie.minotaur-pomfret.ts.net/coffee-kiosk/`, a path on the Pi's existing origin. That origin is `tailscale serve` on :443 with Funnel on, proxying to Nginx on :80, so internet requests reach Nginx too. The kiosk has no login, so its Nginx location admits only tailnet requests:

- `allow 127.0.0.1; deny all;` admits only tailscaled's proxy, not LAN clients hitting :80 directly.
- Funnel requests carry `Tailscale-Funnel-Request: ?1` and get 403.
- Tailnet requests from user devices carry `Tailscale-User-Login` (tailscaled sets it and strips any client-sent copy). Requests without it get 403. Tagged devices (for example cheese-foam, `tag:agent`) carry no identity, so they get 403 as well. Run HTTPS checks from a user device or from the Pi against `http://127.0.0.1:8087`.

The app uses relative URLs throughout, so it works under any prefix. Nginx strips `/coffee-kiosk` before proxying.

Add this to the `server` block for `applepie.minotaur-pomfret.ts.net` in `/etc/nginx/sites-enabled/default`, beside the other app locations and before the `include` lines:

```nginx
    # Coffee stash kiosk: tailnet users only, never Funnel (docs/DEPLOY.md in extraction-station, branch kiosk)
    location = /coffee-kiosk { return 301 https://$host/coffee-kiosk/; }   # absolute https: Nginx only sees plain http from tailscaled
    location /coffee-kiosk/ {
        allow 127.0.0.1;
        deny all;
        if ($http_tailscale_funnel_request) { return 403; }
        if ($http_tailscale_user_login = "") { return 403; }
        proxy_pass http://127.0.0.1:8087/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        client_max_body_size 20m;
        proxy_read_timeout 90s;
    }
```

Apply it:

```bash
cp /etc/nginx/sites-enabled/default ~/nginx-default-$(date +%Y%m%d-%H%M%S).bak
sudoedit /etc/nginx/sites-enabled/default      # add the block above
sudo nginx -t && sudo systemctl reload nginx
```

Check it:

- From a user device on the tailnet (laptop or iPad): `https://applepie.minotaur-pomfret.ts.net/coffee-kiosk/api/health` returns the health JSON, and the page loads with its styles.
- From outside the tailnet (a phone on mobile data with Tailscale off, or any public fetcher): the same URL returns 403. If it ever loads from outside, remove the block, reload Nginx and report it.

Never run `tailscale funnel` for the kiosk, never give it its own Funnel or `tailscale serve` port, and never point the Cloudflare Tunnel at it. The funnelled `:443` mapping, SMUC's `:8443` and the other Nginx locations stay as they are.

On the iPad (on the tailnet), open the URL in Safari, then Share > Add to Home Screen.

Known limit: `microsocks.service` on the Pi listens on the tailnet address with no auth, and `tag:agent` devices may use it. A client using it reaches Nginx from 127.0.0.1 without passing through tailscaled, so it can forge the identity header. That path exists only inside the tailnet; the internet cannot use it.

## 5. Pre- and post-deploy checks

The checks need `curl` and `python3`. Run them on the Pi against `http://127.0.0.1:8087`, or from a user device on the tailnet against the HTTPS URL. Tagged devices such as cheese-foam get 403 from the HTTPS URL.

```bash
export KIOSK_URL=http://127.0.0.1:8087   # or https://applepie.minotaur-pomfret.ts.net/coffee-kiosk from a user device
$P/current/scripts/predeploy_check.sh                            # PASS = answering and not busy
EXPECTED_VERSION=$V $P/current/scripts/postdeploy_check.sh       # page, version, state read, safe settings write
```

On a first install the pre-deploy check prints FAIL with "unreachable", because nothing is running yet. That is expected.

## 6. Update to a new release

```bash
export KIOSK_URL=http://127.0.0.1:8087
$P/current/scripts/predeploy_check.sh                 # continue only on PASS
sudo systemctl start kiosk-backup.service             # fresh backup before switching
# section 2 "Every deploy" lines: fetch, pack, extract, uv sync -> $P/releases/$V
readlink $P/current                                   # note the previous release for rollback
ln -sfn $P/releases/$V $P/current
sudo systemctl restart kiosk
EXPECTED_VERSION=$V $P/current/scripts/postdeploy_check.sh
```

If `deploy/` changed in the release (check with `git -C $P/repo diff <previous>..$V -- deploy`), copy the units again as in section 3 and run `sudo systemctl daemon-reload` before the restart.

Keep the last three releases and delete older folders under `$P/releases` by hand. Never delete the one `current` points to.

## 7. Restart and logs

```bash
sudo systemctl restart kiosk
systemctl status kiosk --no-pager
journalctl -u kiosk -n 100 --no-pager        # recent log
journalctl -u kiosk -f                       # follow
journalctl -u kiosk-backup -n 50 --no-pager  # last backups
systemctl list-timers kiosk-backup.timer     # next backup run
```

## 8. Backups

The timer runs `kiosk-backup.service` every night at 03:15 local time. Each run writes `$P/backups/<YYYYmmdd-HHMMSS>/` with `kiosk.sqlite` and `images.tar.gz`, and deletes folders older than 14 days. The database copy uses SQLite's online backup API, so it is safe while the service runs.

To run a backup now:

```bash
sudo systemctl start kiosk-backup.service && journalctl -u kiosk-backup -n 5 --no-pager
```

To restore a backup (this replaces the live database and images):

```bash
B=$P/backups/<YYYYmmdd-HHMMSS>
sudo systemctl stop kiosk
cd $P/shared/data
mv kiosk.sqlite kiosk.sqlite.before-restore
rm -f kiosk.sqlite-wal kiosk.sqlite-shm
cp "$B/kiosk.sqlite" kiosk.sqlite
[ -d images ] && mv images images.before-restore
tar -xzf "$B/images.tar.gz" -C .
sudo systemctl start kiosk
curl -s http://127.0.0.1:8087/api/health
```

Delete the `*.before-restore` copies once the restored data looks right in the app.

## 9. Rollback

Point `current` back to the previous release and restart:

```bash
ls -1t $P/releases                           # newest first
ln -sfn $P/releases/<previous version> $P/current
sudo systemctl restart kiosk
EXPECTED_VERSION=<previous version> $P/current/scripts/postdeploy_check.sh
```

The database stays in `shared/data`, so a rollback keeps every brew. If the newer release changed the database in a way the older one cannot read, also restore the backup taken just before the update (section 8).

## 10. Adding the AI key

Until a key is set, the AI features (voice notes, brew and recipe parsing, bag and code reading) show "not configured". Manual entry works without one. To turn them on, fill this line in `$P/shared/.env`:

```
OPENAI_API_KEY=sk-...
```

For a non-OpenAI endpoint, also set `OPENAI_BASE_URL`, plus `KIOSK_LLM_MODEL` and `KIOSK_STT_MODEL` if needed. Then restart and check:

```bash
sudo systemctl restart kiosk
curl -s http://127.0.0.1:8087/api/ai/status      # {"configured":true,"stt":true,"llm":true}
```

The key lives only in `shared/.env` (mode 600) on the Pi. Never commit it, and never copy it into a release or the cache clone.
