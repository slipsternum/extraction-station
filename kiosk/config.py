"""Configuration read from environment variables."""

import os
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Config:
    data_dir: Path
    tz: ZoneInfo
    host: str
    port: int
    static_dir: Path

    @property
    def db_path(self) -> Path:
        return self.data_dir / "kiosk.sqlite"

    @property
    def images_dir(self) -> Path:
        return self.data_dir / "images"


def load_config() -> Config:
    return Config(
        data_dir=Path(os.environ.get("KIOSK_DATA_DIR") or "./.data").resolve(),
        tz=ZoneInfo(os.environ.get("KIOSK_TZ") or "Asia/Singapore"),
        host=os.environ.get("KIOSK_HOST") or "127.0.0.1",
        port=int(os.environ.get("KIOSK_PORT") or "8087"),
        static_dir=ROOT / "static",
    )


def app_version() -> str:
    version_file = ROOT / "VERSION"
    if version_file.is_file():
        text = version_file.read_text().strip()
        if text:
            return text
    return os.environ.get("KIOSK_VERSION") or "dev"


def now_local(tz: ZoneInfo) -> datetime:
    """Current local time; KIOSK_FAKE_NOW (ISO 8601) pins it for tests and demos."""
    fake = os.environ.get("KIOSK_FAKE_NOW")
    if fake:
        dt = datetime.fromisoformat(fake)
        return dt.replace(tzinfo=tz) if dt.tzinfo is None else dt.astimezone(tz)
    return datetime.now(tz).replace(microsecond=0)
