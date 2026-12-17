"""Online-safe backup of the kiosk database and images.

Usage (from the release root): python3 -m kiosk.backup

Env: KIOSK_DATA_DIR (./.data), KIOSK_BACKUP_DIR (/home/jayhan/programs/coffee-kiosk/backups),
KIOSK_BACKUP_KEEP_DAYS (14).
"""

import os
import re
import shutil
import sqlite3
import sys
import tarfile
from datetime import datetime, timedelta
from pathlib import Path

STAMP_FORMAT = "%Y%m%d-%H%M%S"
STAMP_RE = re.compile(r"^\d{8}-\d{6}$")


def backup(data_dir: Path, backup_dir: Path, now: datetime) -> Path:
    src = data_dir / "kiosk.sqlite"
    if not src.is_file():
        raise FileNotFoundError(f"database not found: {src}")
    dest = backup_dir / now.strftime(STAMP_FORMAT)
    dest.mkdir(parents=True, exist_ok=True)

    source = sqlite3.connect(src)
    target = sqlite3.connect(dest / "kiosk.sqlite")
    try:
        source.backup(target)
    finally:
        target.close()
        source.close()

    images = data_dir / "images"
    with tarfile.open(dest / "images.tar.gz", "w:gz") as tar:
        if images.is_dir():
            tar.add(images, arcname="images")
    return dest


def prune(backup_dir: Path, keep_days: int, now: datetime) -> list[Path]:
    cutoff = now - timedelta(days=keep_days)
    removed = []
    for entry in sorted(backup_dir.iterdir()):
        if not entry.is_dir() or not STAMP_RE.match(entry.name):
            continue
        try:
            stamp = datetime.strptime(entry.name, STAMP_FORMAT)
        except ValueError:
            continue
        if stamp < cutoff:
            shutil.rmtree(entry)
            removed.append(entry)
    return removed


def main() -> int:
    data_dir = Path(os.environ.get("KIOSK_DATA_DIR", "./.data"))
    backup_dir = Path(os.environ.get("KIOSK_BACKUP_DIR", "/home/jayhan/programs/coffee-kiosk/backups"))
    keep_days = int(os.environ.get("KIOSK_BACKUP_KEEP_DAYS", "14"))
    now = datetime.now()
    os.umask(0o077)

    try:
        dest = backup(data_dir, backup_dir, now)
    except FileNotFoundError as exc:
        print(f"backup failed: {exc}", file=sys.stderr)
        return 1
    print(f"backup written: {dest}")

    for old in prune(backup_dir, keep_days, now):
        print(f"pruned: {old}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
