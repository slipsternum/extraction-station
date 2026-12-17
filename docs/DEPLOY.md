# Deploying the kiosk to applepie

applepie is a Raspberry Pi 4B (aarch64). The kiosk runs there as a systemd service on `127.0.0.1:8087`. It is reachable only over Tailscale HTTPS at `https://applepie.<tailnet>.ts.net:8443/` and is never exposed publicly. Existing `tailscale serve` mappings, Nginx and the Cloudflare Tunnel on the Pi stay untouched.

Nothing is built on the Pi. A release tarball is built on cheese-foam and copied over, and the Pi only runs `uv sync --frozen --no-dev`.

Commands run on the Pi as the user who owns the app. The user name on applepie is not recorded here, so every command uses `$USER`. Run them as that user, not as root.

## Layout on the Pi

```
/opt/coffee-kiosk/
├── releases/<version>/      one folder per release (version = 12-char commit hash)
├── current -> releases/<version>
├── shared/.env              secrets and settings, kept across releases
├── shared/data/             kiosk.sqlite and images/ (KIOSK_DATA_DIR)
└── backups/<YYYYmmdd-HHMMSS>/   kiosk.sqlite + images.tar.gz, kept 14 days
```

## 1. Prerequisites check

Read the current state first and change nothing yet:

```bash
uname -m                                  # aarch64
python3 --version                         # used by the backup job; any 3.x works
command -v uv && uv --version             # installed below if missing
tailscale version && tailscale status | head -5
tailscale serve status                    # note every port already in use
ss -ltnp 'sport = :8087'                  # must print no listener
ss -ltnp 'sport = :8443'                  # must print no listener
```

If `uv` is missing, install it for this user. It installs to `~/.local/bin`.

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"
uv --version
```

The app needs Python 3.11 or newer. If the system `python3` is older, `uv sync` downloads a suitable Python into uv's cache automatically.

If port 8087 is taken, stop and report it: the app, the unit and the checks all assume 8087. If port 8443 shows up in `tailscale serve status` or `ss`, pick another free HTTPS port such as 8444 and use it everywhere this document says 8443.

## 2. Build the release (on cheese-foam)

```bash
cd ~/code/.worktrees/extraction-station/<worktree on the branch to ship>
scripts/release.sh            # or: scripts/release.sh <git-ref>
# prints: tarball: dist/coffee-kiosk-<version>.tar.gz  and  version: <version>
```

Copy the tarball to the Pi. cheese-foam has no SSH to applepie, so use Taildrop:

```bash
tailscale file cp dist/coffee-kiosk-<version>.tar.gz applepie:   # on cheese-foam
tailscale file get ~/                                             # on applepie
```

Any other machine that has SSH to the Pi can use `scp` instead.

## 3. First install (on applepie)

```bash
V=<version>                                   # the 12-char hash release.sh printed
sudo mkdir -p /opt/coffee-kiosk/releases /opt/coffee-kiosk/shared/data /opt/coffee-kiosk/backups
sudo chown -R "$USER": /opt/coffee-kiosk

tar -xzf ~/coffee-kiosk-$V.tar.gz -C /opt/coffee-kiosk/releases
mv /opt/coffee-kiosk/releases/coffee-kiosk-$V /opt/coffee-kiosk/releases/$V
cd /opt/coffee-kiosk/releases/$V
uv sync --frozen --no-dev
ln -sfn /opt/coffee-kiosk/releases/$V /opt/coffee-kiosk/current

cp /opt/coffee-kiosk/current/.env.example /opt/coffee-kiosk/shared/.env
chmod 600 /opt/coffee-kiosk/shared/.env
```

Keep the `KIOSK_*` lines in `shared/.env` commented out. The unit sets the data dir, host and port, and a value in the env file would override them. A relative data dir there would put the database inside a release folder.

Install the units. The `sed` fills `__KIOSK_USER__` with the current user:

```bash
cd /opt/coffee-kiosk/current
sed "s/__KIOSK_USER__/$USER/g" deploy/kiosk.service        | sudo tee /etc/systemd/system/kiosk.service >/dev/null
sed "s/__KIOSK_USER__/$USER/g" deploy/kiosk-backup.service | sudo tee /etc/systemd/system/kiosk-backup.service >/dev/null
sudo cp deploy/kiosk-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now kiosk.service kiosk-backup.timer
systemctl status kiosk --no-pager
curl -s http://127.0.0.1:8087/api/health
```

The health check should show `"status":"ok"`, `"version":"<version>"` and `"busy":false`. The database starts empty: no beans, the five default reminders and the default settings.

## 4. HTTPS over Tailscale only

Check the port is free, then add a mapping on its own port. This leaves existing mappings alone.

```bash
tailscale serve status                                      # 8443 must not be listed
sudo tailscale serve --bg --https=8443 http://127.0.0.1:8087
tailscale serve status                                      # now lists :8443 -> 127.0.0.1:8087
```

The kiosk URL is `https://applepie.<tailnet>.ts.net:8443/`, and `tailscale status --self` shows the full name. Never use `tailscale funnel` for the kiosk, and never point Nginx or the Cloudflare Tunnel at 8087.

To remove only this mapping: `sudo tailscale serve --https=8443 off`.

On the iPad, open the URL in Safari, then Share > Add to Home Screen.

## 5. Pre- and post-deploy checks

The checks run from any machine on the tailnet: cheese-foam, or the Pi itself. They need `curl` and `python3`.

```bash
export KIOSK_URL=https://applepie.<tailnet>.ts.net:8443
scripts/predeploy_check.sh                                  # PASS = answering and not busy
EXPECTED_VERSION=<version> scripts/postdeploy_check.sh      # page, version, state read, safe settings write
```

On a first install, the pre-deploy check prints FAIL with "unreachable" because nothing is running yet. That is expected. On the Pi itself, `KIOSK_URL=http://127.0.0.1:8087` also works.

## 6. Update to a new release

Build and copy as in step 2, then run on applepie:

```bash
export KIOSK_URL=http://127.0.0.1:8087
/opt/coffee-kiosk/current/scripts/predeploy_check.sh        # deploy only on PASS
sudo systemctl start kiosk-backup.service                   # fresh backup before switching

V=<new version>
tar -xzf ~/coffee-kiosk-$V.tar.gz -C /opt/coffee-kiosk/releases
mv /opt/coffee-kiosk/releases/coffee-kiosk-$V /opt/coffee-kiosk/releases/$V
(cd /opt/coffee-kiosk/releases/$V && uv sync --frozen --no-dev)
readlink /opt/coffee-kiosk/current                          # note the previous release for rollback
ln -sfn /opt/coffee-kiosk/releases/$V /opt/coffee-kiosk/current
sudo systemctl restart kiosk
EXPECTED_VERSION=$V /opt/coffee-kiosk/current/scripts/postdeploy_check.sh
```

If a release changes a unit file, install it again with the `sed` commands from step 3, then run `sudo systemctl daemon-reload`.

Keep the last three releases and delete older folders under `releases/` by hand. Never delete the one `current` points to.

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

The timer runs `kiosk-backup.service` every night at 03:15 local time. It writes `/opt/coffee-kiosk/backups/<YYYYmmdd-HHMMSS>/` holding `kiosk.sqlite` and `images.tar.gz`, and deletes folders older than 14 days. The database copy uses SQLite's online backup API, so it is safe while the service runs.

Run a backup now:

```bash
sudo systemctl start kiosk-backup.service && journalctl -u kiosk-backup -n 5 --no-pager
```

or directly:

```bash
cd /opt/coffee-kiosk/current
KIOSK_DATA_DIR=/opt/coffee-kiosk/shared/data KIOSK_BACKUP_DIR=/opt/coffee-kiosk/backups scripts/backup.sh
```

Restore a backup. This replaces the live database and images:

```bash
B=/opt/coffee-kiosk/backups/<YYYYmmdd-HHMMSS>
sudo systemctl stop kiosk
cd /opt/coffee-kiosk/shared/data
mv kiosk.sqlite kiosk.sqlite.before-restore
rm -f kiosk.sqlite-wal kiosk.sqlite-shm
cp "$B/kiosk.sqlite" kiosk.sqlite
mv images images.before-restore && tar -xzf "$B/images.tar.gz" -C .
sudo systemctl start kiosk
curl -s http://127.0.0.1:8087/api/health
```

Delete the `*.before-restore` copies once the restored data looks right in the app.

## 9. Rollback

Point `current` back at the previous release and restart:

```bash
ls -1t /opt/coffee-kiosk/releases                # newest first
ln -sfn /opt/coffee-kiosk/releases/<previous version> /opt/coffee-kiosk/current
sudo systemctl restart kiosk
EXPECTED_VERSION=<previous version> /opt/coffee-kiosk/current/scripts/postdeploy_check.sh
```

The database stays in `shared/data`, so a rollback keeps every brew. If the newer release changed the database in a way the older one cannot read, also restore the backup taken just before the update (step 8).

## 10. Adding the AI key

AI features (voice notes, brew and recipe parsing, bag and code reading) show "not configured" until a key is set. Manual entry works without one. To enable them, edit `/opt/coffee-kiosk/shared/.env` and fill in this line:

```
OPENAI_API_KEY=sk-...
```

For a non-OpenAI endpoint, also set `OPENAI_BASE_URL`, and set `KIOSK_LLM_MODEL` and `KIOSK_STT_MODEL` if needed. Then restart and check:

```bash
sudo systemctl restart kiosk
curl -s http://127.0.0.1:8087/api/ai/status      # {"configured":true,"stt":true,"llm":true}
```

The key lives only in `shared/.env` (mode 600) on the Pi. Never commit it or copy it into a release.
