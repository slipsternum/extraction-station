#!/usr/bin/env bash
# Usage: scripts/backup.sh
# Backs up the kiosk database and images (see kiosk/backup.py for env vars).
# Uses the system python3; no venv needed.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec python3 -m kiosk.backup
