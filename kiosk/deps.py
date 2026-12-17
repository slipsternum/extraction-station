"""Request context shared by every route."""

from dataclasses import dataclass
from datetime import datetime

from fastapi import Request

from kiosk.config import Config, now_local
from kiosk.db import Database
from kiosk.logic import load_settings


@dataclass
class Ctx:
    db: Database
    cfg: Config
    now: datetime
    settings: dict

    @property
    def tz(self):
        return self.cfg.tz

    @property
    def zero(self):
        return self.settings["zero_point"]


async def get_ctx(request: Request) -> Ctx:
    state = request.app.state
    return Ctx(state.db, state.cfg, now_local(state.cfg.tz), await load_settings(state.db))
