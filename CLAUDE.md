# extraction-station: coffee stash kiosk

The kiosk is specified in `docs/KIOSK-SPEC.md`; that spec is the source of truth for behaviour and the API contract. The old Telegram bot lives in `legacy/` and is kept untouched.

## Commands

| What | Command |
|---|---|
| Install | `uv sync` |
| Run locally | `uv run kiosk` (127.0.0.1:8087; `KIOSK_DATA_DIR`, default `./.data`) |
| Gate (lint, API tests, e2e if present) | `scripts/gate.sh` → last line PASS or FAIL |
| API tests only | `uv run pytest tests/api -q` |
| Pre-deploy check | `KIOSK_URL=https://<host> scripts/predeploy_check.sh` |
| Post-deploy check | `KIOSK_URL=https://<host> EXPECTED_VERSION=<12-char hash> scripts/postdeploy_check.sh` |
| Release tarball | `scripts/release.sh [ref]` → `dist/coffee-kiosk-<hash>.tar.gz` |
| Backup (Pi, nightly via timer) | `scripts/backup.sh` |

## Rules

- Production starts with an empty database. Demo data lives only in test fixtures.
- Grinds are stored against the DF54 true zero (`grind_true`); the API shows and accepts `grind_true + zero_point`.
- Tests pin the clock with `KIOSK_FAKE_NOW` (ISO, local time in `KIOSK_TZ`); app code has no test-only hooks.
- AI goes through `kiosk/ai.py` only. Tests fake it by patching that module's functions; never use a real key.
- Nothing is built on the Pi: it receives a release tarball and runs `uv sync --frozen --no-dev`.
