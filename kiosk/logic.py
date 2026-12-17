"""Domain rules shared by the routes: settings, grind display, recipes, beans, jars, reminders."""

import json
import re
from datetime import date, datetime, timedelta

from kiosk.db import Database

DEFAULT_SETTINGS: dict = {
    "quick_until": "08:30",
    "low_at": 2,
    "auto_hide_days": 7,
    "jar_days": 60,
    "jar_capacity_g": 150,
    "zero_point": 0,
    "zero_set_at": None,
    "bag_sizes": {"esp": 18, "fil": 15},
    "sections": [f"{row}{n}" for row in "ABC" for n in range(1, 5)],
}

TASTE_TAGS = ["Sour", "Bitter", "Thin", "Balanced", "Sweet", "Syrupy"]
JAR_WARN_DAYS = 7

PALETTE = [
    "#8B5A3C", "#A0522D", "#6F4E37", "#C08552", "#7B3F00", "#B5651D",
    "#5D4037", "#9C6644", "#D2A679", "#4E342E", "#A47551", "#C4A484",
]

FILTER_STEPS = [
    {"at": 0, "total": 50, "valve": "close", "label": "Bloom"},
    {"at": 45, "total": 140, "valve": None, "label": "Pour"},
    {"at": 75, "total": 250, "valve": None, "label": "Pour"},
    {"at": 105, "total": None, "valve": "open", "label": "Drain"},
    {"at": 165, "total": None, "valve": None, "label": "Done"},
]

DEFAULT_RECIPES = {
    "esp": {"grind": 15, "dose": 18, "yield_g": 36, "time_s": 28, "temp_c": 93, "steps": []},
    "fil": {"grind": 60, "dose": 15, "yield_g": 250, "time_s": 165, "temp_c": 94, "steps": FILTER_STEPS},
}


def num(value):
    """Render whole floats as ints so the client shows 18, not 18.0."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


# Settings


async def load_settings(db: Database) -> dict:
    settings = json.loads(json.dumps(DEFAULT_SETTINGS))
    for row in await db.all("SELECT key, value FROM settings"):
        if row["key"] in settings:
            settings[row["key"]] = json.loads(row["value"])
    return settings


async def save_settings(conn, changes: dict) -> None:
    for key, value in changes.items():
        await conn.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, json.dumps(value)),
        )


def quick_mode(settings: dict, now: datetime) -> bool:
    hours, minutes = (int(p) for p in settings["quick_until"].split(":"))
    return (now.hour, now.minute) < (hours, minutes)


# Grind


def to_display(grind_true, zero) -> float | int | None:
    if grind_true is None:
        return None
    return num(round(grind_true + zero, 2))


def to_true(grind, zero) -> float | None:
    if grind is None:
        return None
    return round(float(grind) - zero, 2)


# Recipes


def default_recipe_row(bean_id: int, method: str, zero, now: datetime) -> dict:
    d = DEFAULT_RECIPES[method]
    return {
        "bean_id": bean_id,
        "method": method,
        "grind_true": to_true(d["grind"], zero),
        "dose": d["dose"],
        "yield_g": d["yield_g"],
        "time_s": d["time_s"],
        "temp_c": d["temp_c"],
        "steps": json.dumps(d["steps"]),
        "pour_mode": "total",
        "dialled": 0,
        "prev_grind_true": None,
        "plan_reason": None,
        "updated_at": now.isoformat(),
    }


def recipe_out(row, zero) -> dict:
    return {
        "method": row["method"],
        "grind": to_display(row["grind_true"], zero),
        "grind_true": num(row["grind_true"]),
        "dose": num(row["dose"]),
        "yield_g": num(row["yield_g"]),
        "time_s": row["time_s"],
        "temp_c": num(row["temp_c"]),
        "steps": json.loads(row["steps"]),
        "pour_mode": row["pour_mode"],
        "dialled": bool(row["dialled"]),
        "prev_grind": to_display(row["prev_grind_true"], zero),
        "plan_reason": row["plan_reason"],
    }


async def recipes_for(db: Database, bean_id: int, zero) -> dict:
    rows = await db.all("SELECT * FROM recipes WHERE bean_id = ?", (bean_id,))
    return {row["method"]: recipe_out(row, zero) for row in rows}


def plan_reason(tags: list[str], finer: bool) -> str:
    direction = "going finer" if finer else "going coarser"
    if not tags:
        return direction[0].upper() + direction[1:]
    words = [tags[0]] + [t.lower() for t in tags[1:]]
    joined = words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]
    return f"{joined} last time, {direction}"


# Codes and sections


def code_number(code: str) -> int:
    m = re.fullmatch(r"[BS](\d+)", code)
    return int(m.group(1)) if m else 0


async def next_code(db: Database, prefix: str) -> str:
    rows = await db.all("SELECT code FROM beans WHERE code LIKE ?", (prefix + "%",))
    highest = max((code_number(r["code"]) for r in rows), default=0)
    return f"{prefix}{highest + 1:02d}"


def palette_color(code: str) -> str:
    return PALETTE[(code_number(code) - 1) % len(PALETTE)]


async def assign_section(db: Database, settings: dict) -> str | None:
    """First section no bean with bags left uses, else the one with fewest such beans."""
    sections = settings["sections"]
    if not sections:
        return None
    rows = await db.all(
        "SELECT b.section, COUNT(*) AS n FROM beans b "
        "WHERE b.kind = 'frozen' AND b.section IS NOT NULL "
        "AND (SELECT COALESCE(SUM(count), 0) FROM stock s WHERE s.bean_id = b.id) > 0 "
        "GROUP BY b.section"
    )
    used = {r["section"]: r["n"] for r in rows}
    for section in sections:
        if section not in used:
            return section
    return min(sections, key=lambda s: used.get(s, 0))


# Beans


def local_date(iso: str | None, tz) -> date | None:
    if not iso:
        return None
    dt = datetime.fromisoformat(iso)
    if dt.tzinfo is None:
        return dt.date()
    return dt.astimezone(tz).date()


async def bean_stock(db: Database, bean_id: int) -> dict[int, int]:
    rows = await db.all("SELECT size_g, count FROM stock WHERE bean_id = ? ORDER BY size_g DESC", (bean_id,))
    return {r["size_g"]: r["count"] for r in rows}


def is_empty(row, stock: dict[int, int]) -> bool:
    if row["kind"] == "shelf":
        return (row["shelf_grams"] or 0) <= 0
    return sum(stock.values()) <= 0


def size_out(row, stock: dict[int, int], recipes: dict) -> str | None:
    """A recipe's bag size has run out while other bags remain."""
    if row["kind"] != "frozen" or sum(stock.values()) <= 0:
        return None
    order = [row["usual_method"]] + [m for m in ("esp", "fil") if m != row["usual_method"]]
    for method in order:
        recipe = recipes.get(method)
        if not recipe:
            continue
        size = round(recipe["dose"])
        if size in stock and stock[size] == 0:
            return method
    return None


async def bean_out(db: Database, row, settings: dict, now: datetime, tz) -> dict:
    zero = settings["zero_point"]
    stock = await bean_stock(db, row["id"])
    recipes = await recipes_for(db, row["id"], zero)
    total = sum(stock.values()) if row["kind"] == "frozen" else 0
    empty = is_empty(row, stock)
    empty_since = local_date(row["empty_since"], tz)
    stock_out = {str(s): 0 for s in sorted(set(settings["bag_sizes"].values()), reverse=True)}
    stock_out.update({str(size): count for size, count in stock.items()})
    return {
        "id": row["id"],
        "code": row["code"],
        "name": row["name"],
        "roaster": row["roaster"],
        "origin": row["origin"],
        "process": row["process"],
        "roast_level": row["roast_level"],
        "roast_date": row["roast_date"],
        "freeze_date": row["freeze_date"],
        "notes": json.loads(row["notes"]),
        "color": row["color"],
        "image_url": f"/images/{row['image']}" if row["image"] else None,
        "shop_url": row["shop_url"],
        "section": row["section"],
        "kind": row["kind"],
        "shelf_grams": num(row["shelf_grams"]) if row["kind"] == "shelf" else None,
        "stock": stock_out,
        "total_bags": total,
        "size_out": size_out(row, stock, recipes),
        "low": row["kind"] == "frozen" and total <= settings["low_at"],
        "empty": empty,
        "empty_days": (now.date() - empty_since).days if empty and empty_since else None,
        "hidden": bool(row["hidden"]),
        "auto_hidden": bool(row["auto_hidden"]),
        "keep_empty": bool(row["keep_empty"]),
        "sort_order": row["sort_order"],
        "usual_method": row["usual_method"],
        "recipes": recipes,
    }


async def get_bean_row(db: Database, bean_id: int):
    return await db.one("SELECT * FROM beans WHERE id = ?", (bean_id,))


async def mark_empty_state(conn, db: Database, bean_id: int, now: datetime) -> None:
    """Keep empty_since in step with stock after any stock change."""
    row = await get_bean_row(db, bean_id)
    empty = is_empty(row, await bean_stock(db, bean_id))
    if empty and not row["empty_since"]:
        await conn.execute("UPDATE beans SET empty_since = ? WHERE id = ?", (now.isoformat(), bean_id))
    elif not empty and row["empty_since"]:
        unhide = "hidden = 0, " if row["auto_hidden"] and row["hidden"] else ""
        await conn.execute(
            f"UPDATE beans SET {unhide}empty_since = NULL, auto_hidden = 0 WHERE id = ?", (bean_id,)
        )


async def sweep_auto_hide(db: Database, settings: dict, now: datetime, tz) -> None:
    """Hide beans empty for auto_hide_days, unless kept or a reorder QR was opened since they emptied."""
    rows = await db.all(
        "SELECT * FROM beans WHERE empty_since IS NOT NULL AND hidden = 0 AND auto_hidden = 0 AND keep_empty = 0"
    )
    due = []
    for row in rows:
        since = local_date(row["empty_since"], tz)
        if (now.date() - since).days < settings["auto_hide_days"]:
            continue
        opened = row["reorder_opened_at"]
        if opened and datetime.fromisoformat(opened) >= datetime.fromisoformat(row["empty_since"]):
            continue
        due.append(row["id"])
    if due:
        async with db.write() as conn:
            for bean_id in due:
                await conn.execute("UPDATE beans SET hidden = 1, auto_hidden = 1 WHERE id = ?", (bean_id,))


async def list_beans(db: Database, settings: dict, now: datetime, tz, flt: str = "all") -> list[dict]:
    rows = await db.all("SELECT * FROM beans ORDER BY sort_order, id")
    beans = [await bean_out(db, row, settings, now, tz) for row in rows]
    if flt == "home":
        return [b for b in beans if not b["hidden"]]
    if flt == "hidden":
        return [b for b in beans if b["hidden"]]
    if flt == "empty":
        return [b for b in beans if b["empty"]]
    return beans


# Jar


async def open_jar_row(db: Database):
    return await db.one("SELECT * FROM jars WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1")


async def start_jar(conn, db: Database, settings: dict, now: datetime) -> int:
    last = await db.one("SELECT COALESCE(MAX(number), 0) AS n FROM jars")
    use_by = now.date() + timedelta(days=settings["jar_days"])
    cur = await conn.execute(
        "INSERT INTO jars (number, started_at, use_by) VALUES (?, ?, ?)",
        (last["n"] + 1, now.isoformat(), use_by.isoformat()),
    )
    return cur.lastrowid


async def ensure_open_jar(conn, db: Database, settings: dict, now: datetime) -> int:
    row = await open_jar_row(db)
    return row["id"] if row else await start_jar(conn, db, settings, now)


async def jar_out(db: Database, row, settings: dict, now: datetime) -> dict | None:
    if row is None:
        return None
    items = await db.all(
        "SELECT ji.bean_id, ji.grams, b.code, b.name, b.color, b.image FROM jar_items ji "
        "LEFT JOIN beans b ON b.id = ji.bean_id WHERE ji.jar_id = ? AND ji.grams > 0 ORDER BY ji.id DESC",
        (row["id"],),
    )
    days_left = (date.fromisoformat(row["use_by"]) - now.date()).days
    capacity = settings.get("jar_capacity_g")
    return {
        "id": row["id"],
        "number": row["number"],
        "started_at": row["started_at"],
        "use_by": row["use_by"],
        "days_left": days_left,
        "warn": days_left <= JAR_WARN_DAYS,
        "grams": num(round(sum(i["grams"] for i in items), 1)),
        "capacity_g": capacity or None,
        "items": [
            {
                "bean_id": i["bean_id"],
                "code": i["code"],
                "name": i["name"],
                "color": i["color"],
                "image_url": f"/images/{i['image']}" if i["image"] else None,
                "grams": num(i["grams"]),
            }
            for i in items
        ],
        "recipes": await recipes_for(db, 0, settings["zero_point"]),
    }


async def current_jar(db: Database, settings: dict, now: datetime) -> dict | None:
    return await jar_out(db, await open_jar_row(db), settings, now)


# Reminders


def reminder_out(row, today: date) -> dict:
    last = date.fromisoformat(row["last_done"]) if row["last_done"] else today
    days_since = (today - last).days
    due_in = row["every_days"] - days_since
    snoozed = bool(row["snoozed_until"]) and today < date.fromisoformat(row["snoozed_until"])
    return {
        "id": row["id"],
        "key": row["key"],
        "name": row["name"],
        "icon": row["icon"],
        "every_days": row["every_days"],
        "last_done": row["last_done"],
        "snoozed_until": row["snoozed_until"],
        "days_since": days_since,
        "due_in": due_in,
        "due": due_in <= 0 and not snoozed,
    }


async def list_reminders(db: Database, today: date) -> list[dict]:
    rows = await db.all("SELECT * FROM reminders ORDER BY sort_order, id")
    return [reminder_out(r, today) for r in rows]
