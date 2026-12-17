"""Request bodies. Responses are plain dicts built in kiosk.logic."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Method = Literal["esp", "fil"]
RoastLevel = Literal["light", "medium", "medium-dark", "dark"]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BeanFields(Body):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    roaster: str | None = None
    origin: str | None = None
    process: str | None = None
    roast_level: RoastLevel | None = None
    roast_date: date | None = None
    freeze_date: date | None = None
    notes: list[str] | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    shop_url: str | None = None
    usual_method: Method | None = None
    image_token: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    stock: dict[str, int] | None = None
    shelf_grams: float | None = Field(default=None, ge=0)


class BeanCreate(BeanFields):
    name: str = Field(min_length=1, max_length=120)
    kind: Literal["frozen", "shelf"] = "frozen"


class BeanPatch(BeanFields):
    section: str | None = None
    hidden: bool | None = None
    keep_empty: bool | None = None


class OrderBody(Body):
    ids: list[int]


class Step(Body):
    at: int = Field(ge=0)
    total: float | None = None
    valve: Literal["close", "open"] | None = None
    label: str = ""


class RecipeBody(Body):
    grind: float
    dose: float = Field(gt=0)
    yield_g: float = Field(gt=0)
    time_s: int = Field(ge=0)
    temp_c: float
    steps: list[Step] = []
    pour_mode: Literal["total", "add"] = "total"
    dialled: bool | None = None


class BrewBody(Body):
    bean_id: int | None = None
    jar: bool = False
    method: Method
    grind: float | None = None
    dose: float | None = Field(default=None, gt=0)
    yield_g: float | None = Field(default=None, ge=0)
    time_s: int | None = Field(default=None, ge=0)
    temp_c: float | None = None
    tags: list[str] = []
    transcript: str | None = None
    next_grind: float | None = None
    dialled: bool = False
    source: Literal["quick", "log", "jar"] = "log"


class FreezeBody(Body):
    grams: float = Field(gt=0)
    n18: int = Field(default=0, ge=0)
    n15: int = Field(default=0, ge=0)
    leftovers_to_jar: bool = False


class JarItemBody(Body):
    bean_id: int | None = None
    grams: float = Field(gt=0)


class SettingsPatch(Body):
    quick_until: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    low_at: int | None = Field(default=None, ge=0)
    auto_hide_days: int | None = Field(default=None, ge=1)
    jar_days: int | None = Field(default=None, ge=1)
    jar_capacity_g: int | None = Field(default=None, ge=0)
    bag_sizes: dict[Method, int] | None = None
    sections: list[str] | None = None


class ZeroBody(Body):
    value: float


class ReminderCreate(Body):
    name: str = Field(min_length=1, max_length=80)
    every_days: int = Field(ge=1)
    icon: str = "bell"


class ReminderPatch(Body):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    every_days: int | None = Field(default=None, ge=1)
    icon: str | None = None
    sort_order: int | None = None


class TextBody(Body):
    text: str = Field(min_length=1)


class ParseBrewBody(Body):
    text: str = Field(min_length=1)
    method: Method
    current: dict | None = None


class TokenBody(Body):
    token: str = Field(pattern=r"^[0-9a-f]{32}$")
