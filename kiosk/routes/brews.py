"""Logging brews: stock taken, recipe plan for next time, undo."""

import json
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException

from kiosk.db import insert_recipe
from kiosk.deps import Ctx, get_ctx
from kiosk.logic import (
    TASTE_TAGS,
    bean_out,
    bean_stock,
    current_jar,
    get_bean_row,
    mark_empty_state,
    num,
    open_jar_row,
    plan_reason,
    to_display,
    to_true,
)
from kiosk.models import BrewBody

router = APIRouter(prefix="/api")


def brew_out(row, zero) -> dict:
    return {
        "id": row["id"],
        "bean_id": row["bean_id"],
        "jar_id": row["jar_id"],
        "method": row["method"],
        "grind": to_display(row["grind_true"], zero),
        "grind_true": num(row["grind_true"]),
        "dose": num(row["dose"]),
        "yield_g": num(row["yield_g"]),
        "time_s": row["time_s"],
        "temp_c": num(row["temp_c"]),
        "tags": json.loads(row["tags"]),
        "transcript": row["transcript"],
        "next_grind": to_display(row["next_grind_true"], zero),
        "dialled_now": bool(row["dialled_now"]),
        "bag_size": row["bag_size"],
        "source": row["source"],
        "created_at": row["created_at"],
        "undone_at": row["undone_at"],
    }


def pick_bag(stock: dict[int, int], dose: float) -> int | None:
    """The recipe's dose size if any are left, else the nearest size (larger on a tie)."""
    available = [size for size, count in stock.items() if count > 0]
    if not available:
        return None
    wanted = round(dose)
    if wanted in available:
        return wanted
    return min(available, key=lambda size: (abs(size - dose), -size))


async def take_from_jar(conn, db, jar_id: int, grams: float) -> list[list]:
    """Remove grams oldest first; returns [[item_id, grams_taken], ...] for undo."""
    items = await db.all("SELECT id, grams FROM jar_items WHERE jar_id = ? AND grams > 0 ORDER BY id", (jar_id,))
    taken, left = [], grams
    for item in items:
        if left <= 0:
            break
        take = min(item["grams"], left)
        await conn.execute("UPDATE jar_items SET grams = grams - ? WHERE id = ?", (take, item["id"]))
        taken.append([item["id"], take])
        left -= take
    return taken


async def refresh_usual_method(conn, db, bean_id: int) -> None:
    rows = await db.all(
        "SELECT method FROM brews WHERE bean_id = ? AND undone_at IS NULL ORDER BY id DESC", (bean_id,)
    )
    if rows:
        counts = Counter(r["method"] for r in rows)
        top = max(counts.values())
        usual = next(r["method"] for r in rows if counts[r["method"]] == top)
        await conn.execute("UPDATE beans SET usual_method = ? WHERE id = ?", (usual, bean_id))


@router.post("/brews")
async def create_brew(body: BrewBody, ctx: Ctx = Depends(get_ctx)):
    zero = ctx.zero
    unknown = [t for t in body.tags if t not in TASTE_TAGS]
    if unknown:
        raise HTTPException(422, f"Unknown taste tag: {unknown[0]}")
    if body.jar or body.source == "jar":
        jar_row = await open_jar_row(ctx.db)
        if jar_row is None:
            raise HTTPException(409, "No open jar")
        recipe_bean_id, bean_row = 0, None
    elif body.bean_id is not None:
        bean_row = await get_bean_row(ctx.db, body.bean_id)
        if bean_row is None:
            raise HTTPException(404, "Bean not found")
        recipe_bean_id, jar_row = body.bean_id, None
    else:
        raise HTTPException(422, "Give bean_id or jar")

    recipe = await ctx.db.one(
        "SELECT * FROM recipes WHERE bean_id = ? AND method = ?", (recipe_bean_id, body.method)
    )
    grind_true = to_true(body.grind, zero) if body.grind is not None else recipe["grind_true"]
    dose = body.dose if body.dose is not None else recipe["dose"]
    yield_g = body.yield_g if body.yield_g is not None else recipe["yield_g"]
    time_s = body.time_s if body.time_s is not None else recipe["time_s"]
    temp_c = body.temp_c if body.temp_c is not None else recipe["temp_c"]
    next_true = to_true(body.next_grind, zero)

    taken: dict = {}
    bag_size = None
    message = ""
    if bean_row is not None and bean_row["kind"] == "frozen":
        stock = await bean_stock(ctx.db, bean_row["id"])
        bag_size = pick_bag(stock, recipe["dose"])
        if bag_size is None:
            raise HTTPException(409, f"No bags left of {bean_row['code']}")
        taken = {"bag": bag_size}
        left = sum(stock.values()) - 1
        wanted = round(recipe["dose"])
        article = "an" if str(bag_size).startswith(("8", "11", "18")) else "a"
        swapped = f"No {wanted} g bags left, took {article} {bag_size} g bag. " if bag_size != wanted else ""
        message = f"{swapped}{left} {'bag' if left == 1 else 'bags'} of {bean_row['code']} left"
    elif bean_row is not None:
        have = bean_row["shelf_grams"] or 0
        take = min(have, dose)
        taken = {"shelf_g": take}
        message = f"{num(round(have - take, 1))} g of {bean_row['code']} left"

    recipe_before = dict(recipe)
    recipe_changed = False
    new_recipe = dict(recipe)
    if next_true is not None and grind_true is not None and next_true != grind_true:
        new_recipe.update(
            grind_true=next_true,
            prev_grind_true=grind_true,
            plan_reason=plan_reason(body.tags, finer=next_true < grind_true),
        )
        recipe_changed = True
    if body.dialled and not recipe["dialled"]:
        new_recipe["dialled"] = 1
        recipe_changed = True

    async with ctx.db.write() as conn:
        if "bag" in taken:
            await conn.execute(
                "UPDATE stock SET count = count - 1 WHERE bean_id = ? AND size_g = ?", (bean_row["id"], bag_size)
            )
        elif "shelf_g" in taken:
            await conn.execute(
                "UPDATE beans SET shelf_grams = shelf_grams - ? WHERE id = ?", (taken["shelf_g"], bean_row["id"])
            )
        jar_id = None
        if jar_row is not None:
            jar_id = jar_row["id"]
            taken = {"jar": await take_from_jar(conn, ctx.db, jar_id, dose)}
        if recipe_changed:
            new_recipe["updated_at"] = ctx.now.isoformat()
            await insert_recipe(conn, new_recipe)
        cur = await conn.execute(
            "INSERT INTO brews (bean_id, jar_id, method, grind_true, dose, yield_g, time_s, temp_c, tags, "
            "transcript, next_grind_true, dialled_now, bag_size, source, taken, recipe_before, created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                bean_row["id"] if bean_row is not None else None, jar_id, body.method, grind_true, dose,
                yield_g, time_s, temp_c, json.dumps(body.tags), body.transcript, next_true,
                int(body.dialled), bag_size, "jar" if jar_row is not None else body.source,
                json.dumps(taken), json.dumps(recipe_before) if recipe_changed else None, ctx.now.isoformat(),
            ),
        )
        brew_id = cur.lastrowid
        if bean_row is not None:
            await mark_empty_state(conn, ctx.db, bean_row["id"], ctx.now)
            await refresh_usual_method(conn, ctx.db, bean_row["id"])
    return await brew_response(ctx, brew_id, message or "Logged")


async def brew_response(ctx: Ctx, brew_id: int, message: str) -> dict:
    row = await ctx.db.one("SELECT * FROM brews WHERE id = ?", (brew_id,))
    out = {"brew": brew_out(row, ctx.zero), "message": message}
    if row["bean_id"] is not None:
        bean_row = await get_bean_row(ctx.db, row["bean_id"])
        out["bean"] = await bean_out(ctx.db, bean_row, ctx.settings, ctx.now, ctx.tz)
    else:
        out["jar"] = await current_jar(ctx.db, ctx.settings, ctx.now)
    return out


@router.post("/brews/{brew_id}/undo")
async def undo_brew(brew_id: int, ctx: Ctx = Depends(get_ctx)):
    row = await ctx.db.one("SELECT * FROM brews WHERE id = ?", (brew_id,))
    if row is None:
        raise HTTPException(404, "Brew not found")
    if row["undone_at"]:
        raise HTTPException(409, "Already undone")
    taken = json.loads(row["taken"] or "{}")
    async with ctx.db.write() as conn:
        if "bag" in taken:
            await conn.execute(
                "INSERT INTO stock (bean_id, size_g, count) VALUES (?, ?, 1) "
                "ON CONFLICT(bean_id, size_g) DO UPDATE SET count = count + 1",
                (row["bean_id"], taken["bag"]),
            )
        if "shelf_g" in taken:
            await conn.execute(
                "UPDATE beans SET shelf_grams = COALESCE(shelf_grams, 0) + ? WHERE id = ?",
                (taken["shelf_g"], row["bean_id"]),
            )
        for item_id, grams in taken.get("jar", []):
            await conn.execute("UPDATE jar_items SET grams = grams + ? WHERE id = ?", (grams, item_id))
        if row["recipe_before"]:
            await insert_recipe(conn, json.loads(row["recipe_before"]))
        await conn.execute("UPDATE brews SET undone_at = ? WHERE id = ?", (ctx.now.isoformat(), brew_id))
        if row["bean_id"] is not None:
            await mark_empty_state(conn, ctx.db, row["bean_id"], ctx.now)
            await refresh_usual_method(conn, ctx.db, row["bean_id"])
    return await brew_response(ctx, brew_id, "Undone")


@router.get("/brews")
async def list_brews(limit: int = 50, ctx: Ctx = Depends(get_ctx)):
    rows = await ctx.db.all("SELECT * FROM brews ORDER BY id DESC LIMIT ?", (max(1, min(limit, 500)),))
    return [brew_out(r, ctx.zero) for r in rows]
