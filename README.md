# Coffee stash kiosk

A home-screen web app for an iPad beside the espresso machine: frozen single-dose bags, shelf packs, recipes, a brew log and stats. FastAPI + SQLite backend, one static page frontend. The full specification is `docs/KIOSK-SPEC.md`.

## Run locally

```bash
uv sync
cp .env.example .env   # optional: AI features stay "not configured" without OPENAI_API_KEY
uv run kiosk           # http://127.0.0.1:8087
```

Data (SQLite database and bag images) lives in `KIOSK_DATA_DIR` (default `./.data`). A fresh database has no beans, the five default reminders and the default settings.

## Commands

| Command | What it does |
|---|---|
| `scripts/gate.sh` | Lint, API tests, and the e2e suite when present. Prints PASS or FAIL |
| `KIOSK_URL=... scripts/predeploy_check.sh` | PASS when the live service answers and is not busy |
| `KIOSK_URL=... EXPECTED_VERSION=... scripts/postdeploy_check.sh` | Checks the live page, version, state read and a safe settings write |
| `scripts/release.sh [ref]` | Builds `dist/coffee-kiosk-<hash>.tar.gz` (source, static files, `uv.lock`, `VERSION`) |
| `scripts/backup.sh` | Backs up the database and images (run nightly by `deploy/kiosk-backup.timer`) |

## Deploy

The Raspberry Pi runs a release tarball from `/opt/coffee-kiosk/current` under `deploy/kiosk.service` on `127.0.0.1:8087`. Nothing is built on the Pi beyond `uv sync --frozen --no-dev`. Unit install steps are in each unit file's header comment.

The old Telegram bot lives untouched in `legacy/`.
