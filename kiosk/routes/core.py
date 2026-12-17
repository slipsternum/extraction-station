"""Health, Home state and settings."""

from fastapi import APIRouter, Depends

from kiosk import ai
from kiosk.config import app_version
from kiosk.deps import Ctx, get_ctx
from kiosk.logic import (
    current_jar,
    list_beans,
    list_reminders,
    load_settings,
    num,
    quick_mode,
    save_settings,
    sweep_auto_hide,
)
from kiosk.models import SettingsPatch, ZeroBody

router = APIRouter(prefix="/api")


@router.get("/health")
async def health(ctx: Ctx = Depends(get_ctx)):
    try:
        await ctx.db.one("SELECT 1")
        db_status = "ok"
    except Exception:
        db_status = "error"
    return {
        "status": "ok" if db_status == "ok" else "degraded",
        "version": app_version(),
        "busy": False,
        "busy_reason": None,
        "db": db_status,
        "ai": ai.status(),
    }


@router.get("/state")
async def state(ctx: Ctx = Depends(get_ctx)):
    await sweep_auto_hide(ctx.db, ctx.settings, ctx.now, ctx.tz)
    beans = await list_beans(ctx.db, ctx.settings, ctx.now, ctx.tz, "home")
    reminders = await list_reminders(ctx.db, ctx.now.date())
    return {
        "now": ctx.now.isoformat(),
        "quick_mode": quick_mode(ctx.settings, ctx.now),
        "settings": ctx.settings,
        "beans": beans,
        "jar": await current_jar(ctx.db, ctx.settings, ctx.now),
        "reminders_due": [r for r in reminders if r["due"]],
        "low_count": sum(1 for b in beans if b["low"]),
        "total_bags": sum(b["total_bags"] for b in beans),
    }


@router.get("/settings")
async def get_settings(ctx: Ctx = Depends(get_ctx)):
    return ctx.settings


@router.patch("/settings")
async def patch_settings(body: SettingsPatch, ctx: Ctx = Depends(get_ctx)):
    changes = body.model_dump(exclude_unset=True)
    if "bag_sizes" in changes:
        changes["bag_sizes"] = {**ctx.settings["bag_sizes"], **changes["bag_sizes"]}
    async with ctx.db.write() as conn:
        await save_settings(conn, changes)
    return await load_settings(ctx.db)


@router.post("/settings/zero")
async def set_zero(body: ZeroBody, ctx: Ctx = Depends(get_ctx)):
    async with ctx.db.write() as conn:
        await save_settings(conn, {"zero_point": num(body.value), "zero_set_at": ctx.now.isoformat()})
        await conn.execute(
            "INSERT INTO zero_resets (value, at) VALUES (?, ?)", (body.value, ctx.now.isoformat())
        )
    return await load_settings(ctx.db)
