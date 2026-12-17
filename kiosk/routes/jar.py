"""The odds-and-ends jar and maintenance reminders."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException

from kiosk.deps import Ctx, get_ctx
from kiosk.logic import (
    current_jar,
    ensure_open_jar,
    get_bean_row,
    list_reminders,
    open_jar_row,
    reminder_out,
    start_jar,
)
from kiosk.models import JarItemBody, ReminderCreate, ReminderPatch

router = APIRouter(prefix="/api")


@router.get("/jar")
async def get_jar(ctx: Ctx = Depends(get_ctx)):
    return await current_jar(ctx.db, ctx.settings, ctx.now)


@router.post("/jar/items")
async def add_jar_item(body: JarItemBody, ctx: Ctx = Depends(get_ctx)):
    if body.bean_id is not None and await get_bean_row(ctx.db, body.bean_id) is None:
        raise HTTPException(404, "Bean not found")
    async with ctx.db.write() as conn:
        jar_id = await ensure_open_jar(conn, ctx.db, ctx.settings, ctx.now)
        await conn.execute(
            "INSERT INTO jar_items (jar_id, bean_id, grams, added_at) VALUES (?, ?, ?, ?)",
            (jar_id, body.bean_id, body.grams, ctx.now.isoformat()),
        )
    return await current_jar(ctx.db, ctx.settings, ctx.now)


@router.post("/jar/new")
async def new_jar(ctx: Ctx = Depends(get_ctx)):
    row = await open_jar_row(ctx.db)
    async with ctx.db.write() as conn:
        if row is not None:
            left = await ctx.db.one(
                "SELECT COALESCE(SUM(grams), 0) AS g FROM jar_items WHERE jar_id = ? AND grams > 0", (row["id"],)
            )
            await conn.execute(
                "UPDATE jars SET closed_at = ?, binned_g = ? WHERE id = ?",
                (ctx.now.isoformat(), left["g"], row["id"]),
            )
        await start_jar(conn, ctx.db, ctx.settings, ctx.now)
    return await current_jar(ctx.db, ctx.settings, ctx.now)


async def require_reminder(ctx: Ctx, reminder_id: int):
    row = await ctx.db.one("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    if row is None:
        raise HTTPException(404, "Reminder not found")
    return row


async def reminder_response(ctx: Ctx, reminder_id: int) -> dict:
    row = await ctx.db.one("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    return reminder_out(row, ctx.now.date())


@router.get("/reminders")
async def get_reminders(ctx: Ctx = Depends(get_ctx)):
    return await list_reminders(ctx.db, ctx.now.date())


@router.post("/reminders")
async def add_reminder(body: ReminderCreate, ctx: Ctx = Depends(get_ctx)):
    last = await ctx.db.one("SELECT COALESCE(MAX(sort_order), -1) AS n FROM reminders")
    async with ctx.db.write() as conn:
        cur = await conn.execute(
            "INSERT INTO reminders (key, name, icon, every_days, last_done, sort_order) VALUES (?,?,?,?,?,?)",
            (None, body.name, body.icon, body.every_days, ctx.now.date().isoformat(), last["n"] + 1),
        )
    return await reminder_response(ctx, cur.lastrowid)


@router.patch("/reminders/{reminder_id}")
async def patch_reminder(reminder_id: int, body: ReminderPatch, ctx: Ctx = Depends(get_ctx)):
    await require_reminder(ctx, reminder_id)
    data = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None}
    if data:
        async with ctx.db.write() as conn:
            assignments = ", ".join(f"{k} = ?" for k in data)
            await conn.execute(f"UPDATE reminders SET {assignments} WHERE id = ?", (*data.values(), reminder_id))
    return await reminder_response(ctx, reminder_id)


@router.post("/reminders/{reminder_id}/done")
async def reminder_done(reminder_id: int, ctx: Ctx = Depends(get_ctx)):
    await require_reminder(ctx, reminder_id)
    async with ctx.db.write() as conn:
        await conn.execute(
            "UPDATE reminders SET last_done = ?, snoozed_until = NULL WHERE id = ?",
            (ctx.now.date().isoformat(), reminder_id),
        )
    return await reminder_response(ctx, reminder_id)


@router.post("/reminders/{reminder_id}/snooze")
async def reminder_snooze(reminder_id: int, ctx: Ctx = Depends(get_ctx)):
    await require_reminder(ctx, reminder_id)
    tomorrow = (ctx.now.date() + timedelta(days=1)).isoformat()
    async with ctx.db.write() as conn:
        await conn.execute("UPDATE reminders SET snoozed_until = ? WHERE id = ?", (tomorrow, reminder_id))
    return await reminder_response(ctx, reminder_id)


@router.delete("/reminders/{reminder_id}")
async def delete_reminder(reminder_id: int, ctx: Ctx = Depends(get_ctx)):
    await require_reminder(ctx, reminder_id)
    async with ctx.db.write() as conn:
        await conn.execute("DELETE FROM reminders WHERE id = ?", (reminder_id,))
    return await list_reminders(ctx.db, ctx.now.date())
