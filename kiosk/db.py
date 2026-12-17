"""SQLite schema, connection and first-start seeding."""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import datetime

import aiosqlite

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS beans (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    roaster TEXT, origin TEXT, process TEXT, roast_level TEXT,
    roast_date TEXT, freeze_date TEXT,
    notes TEXT NOT NULL DEFAULT '[]',
    color TEXT NOT NULL,
    image TEXT, shop_url TEXT, section TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('frozen', 'shelf')),
    shelf_grams REAL,
    hidden INTEGER NOT NULL DEFAULT 0,
    auto_hidden INTEGER NOT NULL DEFAULT 0,
    keep_empty INTEGER NOT NULL DEFAULT 0,
    empty_since TEXT, reorder_opened_at TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    usual_method TEXT NOT NULL DEFAULT 'esp',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock (
    bean_id INTEGER NOT NULL REFERENCES beans(id),
    size_g INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bean_id, size_g)
);
CREATE TABLE IF NOT EXISTS recipes (
    bean_id INTEGER NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('esp', 'fil')),
    grind_true REAL NOT NULL, dose REAL NOT NULL, yield_g REAL NOT NULL,
    time_s INTEGER NOT NULL, temp_c REAL NOT NULL,
    steps TEXT NOT NULL DEFAULT '[]',
    pour_mode TEXT NOT NULL DEFAULT 'total',
    dialled INTEGER NOT NULL DEFAULT 0,
    prev_grind_true REAL, plan_reason TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (bean_id, method)
);
CREATE TABLE IF NOT EXISTS jars (
    id INTEGER PRIMARY KEY,
    number INTEGER NOT NULL,
    started_at TEXT NOT NULL, use_by TEXT NOT NULL,
    closed_at TEXT, binned_g REAL
);
CREATE TABLE IF NOT EXISTS jar_items (
    id INTEGER PRIMARY KEY,
    jar_id INTEGER NOT NULL REFERENCES jars(id),
    bean_id INTEGER REFERENCES beans(id),
    grams REAL NOT NULL,
    added_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS brews (
    id INTEGER PRIMARY KEY,
    bean_id INTEGER REFERENCES beans(id),
    jar_id INTEGER REFERENCES jars(id),
    method TEXT NOT NULL,
    grind_true REAL, dose REAL, yield_g REAL, time_s INTEGER, temp_c REAL,
    tags TEXT NOT NULL DEFAULT '[]',
    transcript TEXT,
    next_grind_true REAL,
    dialled_now INTEGER NOT NULL DEFAULT 0,
    bag_size INTEGER,
    source TEXT NOT NULL,
    taken TEXT,
    recipe_before TEXT,
    created_at TEXT NOT NULL,
    undone_at TEXT
);
CREATE INDEX IF NOT EXISTS brews_bean ON brews(bean_id);
CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY,
    key TEXT, name TEXT NOT NULL, icon TEXT NOT NULL,
    every_days INTEGER NOT NULL,
    last_done TEXT, snoozed_until TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS zero_resets (id INTEGER PRIMARY KEY, value REAL NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""

DEFAULT_REMINDERS = [
    ("backflush", "Backflush", "droplets", 7),
    ("grinder", "Clean the grinder", "brush", 21),
    ("shower", "Clean the shower screen", "shower-head", 14),
    ("descale", "Descale the boiler", "flask-conical", 60),
    ("water_filter", "Change the water filter", "filter", 60),
]


class Database:
    """One shared connection; writes are serialised by a lock and run in a transaction."""

    def __init__(self, conn: aiosqlite.Connection):
        self.conn = conn
        self._lock = asyncio.Lock()

    @asynccontextmanager
    async def write(self):
        async with self._lock:
            await self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield self.conn
            except BaseException:
                await self.conn.rollback()
                raise
            await self.conn.commit()

    async def all(self, sql: str, params=()) -> list[aiosqlite.Row]:
        async with self.conn.execute(sql, params) as cur:
            return list(await cur.fetchall())

    async def one(self, sql: str, params=()) -> aiosqlite.Row | None:
        async with self.conn.execute(sql, params) as cur:
            return await cur.fetchone()

    async def close(self):
        await self.conn.close()


async def open_db(path, now: datetime) -> Database:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = await aiosqlite.connect(path, isolation_level=None)
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA journal_mode=WAL")
    await conn.execute("PRAGMA synchronous=NORMAL")
    await conn.execute("PRAGMA foreign_keys=ON")
    await conn.executescript(SCHEMA)
    db = Database(conn)
    await seed(db, now)
    return db


async def seed(db: Database, now: datetime) -> None:
    """First start only: default reminders and the odds-jar recipes. Settings use code defaults."""
    from kiosk.logic import default_recipe_row  # local import: logic imports db types

    if await db.one("SELECT 1 FROM meta WHERE key = 'seeded'"):
        return
    today = now.date().isoformat()
    async with db.write() as conn:
        for i, (key, name, icon, every) in enumerate(DEFAULT_REMINDERS):
            await conn.execute(
                "INSERT INTO reminders (key, name, icon, every_days, last_done, sort_order) VALUES (?,?,?,?,?,?)",
                (key, name, icon, every, today, i),
            )
        for method in ("esp", "fil"):
            await insert_recipe(conn, default_recipe_row(0, method, 0, now))
        await conn.execute(
            "INSERT INTO meta (key, value) VALUES ('seeded', ?)", (json.dumps(now.isoformat()),)
        )


async def insert_recipe(conn, row: dict) -> None:
    cols = ", ".join(row)
    marks = ", ".join("?" for _ in row)
    await conn.execute(f"INSERT OR REPLACE INTO recipes ({cols}) VALUES ({marks})", tuple(row.values()))
