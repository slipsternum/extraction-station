"""Beans, recipes and the move to the freezer."""

import io
import json
from typing import Literal

import segno
from fastapi import APIRouter, Depends, HTTPException, Response
from PIL import Image

from kiosk import images
from kiosk.db import insert_recipe
from kiosk.deps import Ctx, get_ctx
from kiosk.logic import (
    assign_section,
    bean_out,
    current_jar,
    default_recipe_row,
    ensure_open_jar,
    get_bean_row,
    list_beans,
    mark_empty_state,
    next_code,
    palette_color,
    recipes_for,
    sweep_auto_hide,
    to_true,
)
from kiosk.models import BeanCreate, BeanPatch, FreezeBody, OrderBody, RecipeBody

router = APIRouter(prefix="/api")

TEXT_FIELDS = ["name", "roaster", "origin", "process", "roast_level", "shop_url", "usual_method", "color"]


async def require_bean(ctx: Ctx, bean_id: int):
    row = await get_bean_row(ctx.db, bean_id)
    if row is None:
        raise HTTPException(404, "Bean not found")
    return row


def parse_stock(stock: dict[str, int]) -> dict[int, int]:
    out = {}
    for key, count in stock.items():
        try:
            size = int(float(key))
        except ValueError:
            raise HTTPException(422, f"Bad bag size: {key}") from None
        if size <= 0 or count < 0:
            raise HTTPException(422, "Bag sizes and counts must be positive")
        out[size] = count
    return out


def image_color(ctx: Ctx, token: str) -> str:
    path = images.image_path(ctx.cfg.images_dir, token)
    if not path.is_file():
        raise HTTPException(422, "Unknown image token")
    with Image.open(path) as img:
        return images.dominant_color(img.convert("RGB"))


async def write_stock(conn, bean_id: int, stock: dict[int, int]) -> None:
    for size, count in stock.items():
        await conn.execute(
            "INSERT INTO stock (bean_id, size_g, count) VALUES (?, ?, ?) "
            "ON CONFLICT(bean_id, size_g) DO UPDATE SET count = excluded.count",
            (bean_id, size, count),
        )


@router.get("/beans")
async def get_beans(filter: Literal["all", "home", "hidden", "empty"] = "all", ctx: Ctx = Depends(get_ctx)):
    await sweep_auto_hide(ctx.db, ctx.settings, ctx.now, ctx.tz)
    return await list_beans(ctx.db, ctx.settings, ctx.now, ctx.tz, filter)


@router.post("/beans")
async def create_bean(body: BeanCreate, ctx: Ctx = Depends(get_ctx)):
    frozen = body.kind == "frozen"
    code = await next_code(ctx.db, "B" if frozen else "S")
    section = await assign_section(ctx.db, ctx.settings) if frozen else None
    stock = {size: n for size, n in parse_stock(body.stock or {}).items() if n > 0} if frozen else {}
    color = body.color
    if body.image_token:
        color = color or image_color(ctx, body.image_token)
    color = color or palette_color(code)
    last = await ctx.db.one("SELECT COALESCE(MAX(sort_order), -1) AS n FROM beans")
    freeze_date = body.freeze_date or (ctx.now.date() if frozen else None)
    async with ctx.db.write() as conn:
        cur = await conn.execute(
            "INSERT INTO beans (code, name, roaster, origin, process, roast_level, roast_date, freeze_date, "
            "notes, color, image, shop_url, section, kind, shelf_grams, sort_order, usual_method, created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                code, body.name, body.roaster, body.origin, body.process, body.roast_level,
                body.roast_date.isoformat() if body.roast_date else None,
                freeze_date.isoformat() if freeze_date else None,
                json.dumps(body.notes or []), color,
                f"{body.image_token}.jpg" if body.image_token else None,
                body.shop_url, section, body.kind,
                None if frozen else (body.shelf_grams or 0),
                last["n"] + 1, body.usual_method or "esp", ctx.now.isoformat(),
            ),
        )
        bean_id = cur.lastrowid
        await write_stock(conn, bean_id, stock)
        for method in ("esp", "fil"):
            await insert_recipe(conn, default_recipe_row(bean_id, method, ctx.zero, ctx.now))
        await mark_empty_state(conn, ctx.db, bean_id, ctx.now)
    bean = await bean_out(ctx.db, await get_bean_row(ctx.db, bean_id), ctx.settings, ctx.now, ctx.tz)
    return {"bean": bean, "write_code": code, "section": section}


@router.patch("/beans/{bean_id}")
async def patch_bean(bean_id: int, body: BeanPatch, ctx: Ctx = Depends(get_ctx)):
    row = await require_bean(ctx, bean_id)
    data = body.model_dump(exclude_unset=True)
    sets: dict = {}
    for field in TEXT_FIELDS:
        if field in data:
            if field == "name" and not data[field]:
                raise HTTPException(422, "Name is required")
            sets[field] = data[field]
    for field in ("roast_date", "freeze_date"):
        if field in data:
            sets[field] = data[field].isoformat() if data[field] else None
    if "notes" in data:
        sets["notes"] = json.dumps(data["notes"] or [])
    if "section" in data:
        sets["section"] = data["section"]
    if data.get("image_token"):
        sets["image"] = f"{data['image_token']}.jpg"
        if "color" not in data:
            sets["color"] = image_color(ctx, data["image_token"])
    if "hidden" in data and data["hidden"] is not None:
        sets["hidden"] = int(data["hidden"])
        if not data["hidden"] and row["auto_hidden"] and not row["empty_since"]:
            sets["auto_hidden"] = 0
    if "keep_empty" in data and data["keep_empty"] is not None:
        sets["keep_empty"] = int(data["keep_empty"])
    if "shelf_grams" in data and row["kind"] == "shelf":
        sets["shelf_grams"] = data["shelf_grams"] or 0
    async with ctx.db.write() as conn:
        if sets:
            assignments = ", ".join(f"{k} = ?" for k in sets)
            await conn.execute(f"UPDATE beans SET {assignments} WHERE id = ?", (*sets.values(), bean_id))
        if data.get("stock") is not None and row["kind"] == "frozen":
            await write_stock(conn, bean_id, parse_stock(data["stock"]))
        await mark_empty_state(conn, ctx.db, bean_id, ctx.now)
    return await bean_out(ctx.db, await get_bean_row(ctx.db, bean_id), ctx.settings, ctx.now, ctx.tz)


@router.post("/beans/order")
async def order_beans(body: OrderBody, ctx: Ctx = Depends(get_ctx)):
    async with ctx.db.write() as conn:
        for index, bean_id in enumerate(body.ids):
            await conn.execute("UPDATE beans SET sort_order = ? WHERE id = ?", (index, bean_id))
    return await list_beans(ctx.db, ctx.settings, ctx.now, ctx.tz, "all")


@router.get("/beans/by-code/{code}")
async def bean_by_code(code: str, ctx: Ctx = Depends(get_ctx)):
    row = await ctx.db.one("SELECT * FROM beans WHERE code = ?", (code.strip().upper(),))
    if row is None:
        raise HTTPException(404, f"No bean with code {code.strip().upper()}")
    return await bean_out(ctx.db, row, ctx.settings, ctx.now, ctx.tz)


@router.get("/beans/{bean_id}")
async def get_bean(bean_id: int, ctx: Ctx = Depends(get_ctx)):
    row = await require_bean(ctx, bean_id)
    return await bean_out(ctx.db, row, ctx.settings, ctx.now, ctx.tz)


@router.post("/beans/{bean_id}/reorder-opened")
async def reorder_opened(bean_id: int, ctx: Ctx = Depends(get_ctx)):
    await require_bean(ctx, bean_id)
    async with ctx.db.write() as conn:
        await conn.execute("UPDATE beans SET reorder_opened_at = ? WHERE id = ?", (ctx.now.isoformat(), bean_id))
    return await bean_out(ctx.db, await get_bean_row(ctx.db, bean_id), ctx.settings, ctx.now, ctx.tz)


@router.get("/beans/{bean_id}/qr.svg")
async def bean_qr(bean_id: int, ctx: Ctx = Depends(get_ctx)):
    row = await require_bean(ctx, bean_id)
    if not row["shop_url"]:
        raise HTTPException(404, "No shop link")
    # A standalone document (XML declaration + xmlns): svg_inline omits xmlns, which breaks <img src>.
    buf = io.BytesIO()
    segno.make(row["shop_url"], error="m").save(buf, kind="svg", scale=8, border=2)
    return Response(buf.getvalue(), media_type="image/svg+xml")


@router.put("/beans/{bean_ref}/recipes/{method}")
async def put_recipe(
    bean_ref: str, method: Literal["esp", "fil"], body: RecipeBody, ctx: Ctx = Depends(get_ctx)
):
    if bean_ref == "jar":
        bean_id = 0
    else:
        try:
            bean_id = int(bean_ref)
        except ValueError:
            raise HTTPException(404, "Bean not found") from None
        await require_bean(ctx, bean_id)
    existing = await ctx.db.one("SELECT dialled FROM recipes WHERE bean_id = ? AND method = ?", (bean_id, method))
    dialled = body.dialled if body.dialled is not None else bool(existing and existing["dialled"])
    row = {
        "bean_id": bean_id,
        "method": method,
        "grind_true": to_true(body.grind, ctx.zero),
        "dose": body.dose,
        "yield_g": body.yield_g,
        "time_s": body.time_s,
        "temp_c": body.temp_c,
        "steps": json.dumps([s.model_dump() for s in body.steps]),
        "pour_mode": body.pour_mode,
        "dialled": int(dialled),
        "prev_grind_true": None,
        "plan_reason": None,
        "updated_at": ctx.now.isoformat(),
    }
    async with ctx.db.write() as conn:
        await insert_recipe(conn, row)
    if bean_id == 0:
        jar = await current_jar(ctx.db, ctx.settings, ctx.now)
        return jar or {"recipes": await recipes_for(ctx.db, 0, ctx.zero)}
    return await bean_out(ctx.db, await get_bean_row(ctx.db, bean_id), ctx.settings, ctx.now, ctx.tz)


@router.post("/beans/{bean_id}/freeze")
async def freeze_bean(bean_id: int, body: FreezeBody, ctx: Ctx = Depends(get_ctx)):
    row = await require_bean(ctx, bean_id)
    if row["kind"] != "shelf":
        raise HTTPException(409, "Only shelf beans can move to the freezer")
    if body.n18 + body.n15 == 0:
        raise HTTPException(422, "Enter at least one bag")
    leftover = round(body.grams - 18 * body.n18 - 15 * body.n15, 1)
    if leftover < 0:
        raise HTTPException(422, f"{body.n18} x 18 g and {body.n15} x 15 g is more than {body.grams:g} g")
    code = await next_code(ctx.db, "B")
    section = await assign_section(ctx.db, ctx.settings)
    async with ctx.db.write() as conn:
        await conn.execute(
            "UPDATE beans SET kind = 'frozen', code = ?, section = ?, freeze_date = ?, shelf_grams = NULL "
            "WHERE id = ?",
            (code, section, ctx.now.date().isoformat(), bean_id),
        )
        await write_stock(conn, bean_id, {s: n for s, n in ((18, body.n18), (15, body.n15)) if n > 0})
        await mark_empty_state(conn, ctx.db, bean_id, ctx.now)
        if body.leftovers_to_jar and leftover > 0:
            jar_id = await ensure_open_jar(conn, ctx.db, ctx.settings, ctx.now)
            await conn.execute(
                "INSERT INTO jar_items (jar_id, bean_id, grams, added_at) VALUES (?, ?, ?, ?)",
                (jar_id, bean_id, leftover, ctx.now.isoformat()),
            )
    bean = await bean_out(ctx.db, await get_bean_row(ctx.db, bean_id), ctx.settings, ctx.now, ctx.tz)
    return {
        "bean": bean,
        "write_code": code,
        "section": section,
        "leftover_g": leftover,
        "jar": await current_jar(ctx.db, ctx.settings, ctx.now),
    }
