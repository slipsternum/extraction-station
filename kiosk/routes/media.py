"""Photo upload, stats and the AI endpoints."""

import asyncio
import logging
import re
from collections import OrderedDict

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from PIL import UnidentifiedImageError

from kiosk import ai, images, stats
from kiosk.deps import Ctx, get_ctx
from kiosk.models import ParseBrewBody, TextBody, TokenBody

router = APIRouter(prefix="/api")
log = logging.getLogger("kiosk")

MAX_UPLOAD = 15 * 1024 * 1024
_bag_readings: OrderedDict[str, dict] = OrderedDict()


def remember_reading(token: str, reading: dict) -> None:
    _bag_readings[token] = reading
    while len(_bag_readings) > 20:
        _bag_readings.popitem(last=False)


async def read_upload(upload: UploadFile) -> bytes:
    data = await upload.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File too large")
    if not data:
        raise HTTPException(422, "Empty file")
    return data


def require_ai() -> None:
    if not ai.is_configured():
        raise HTTPException(503, "AI not configured")


async def call_ai(coro):
    try:
        return await coro
    except ai.NotConfigured:
        raise HTTPException(503, "AI not configured") from None
    except Exception as exc:  # provider, network or parse failure
        log.warning("AI request failed: %s", exc)
        raise HTTPException(502, "AI request failed") from None


@router.get("/stats")
async def get_stats(ctx: Ctx = Depends(get_ctx)):
    return await stats.compute(ctx.db, ctx.tz, ctx.now.date())


@router.post("/images")
async def upload_image(photo: UploadFile = File(...), ctx: Ctx = Depends(get_ctx)):
    data = await read_upload(photo)
    try:
        img = await asyncio.to_thread(images.open_photo, data)
    except (UnidentifiedImageError, OSError):
        raise HTTPException(422, "Not an image") from None
    reading = None
    if ai.is_configured():
        try:
            jpeg = await asyncio.to_thread(images.jpeg_bytes, img)
            reading = (await ai.read_bag(jpeg)).model_dump()
        except Exception as exc:
            log.warning("Bag framing fell back to a centre crop: %s", exc)
    framed = await asyncio.to_thread(images.frame, img, reading["box"] if reading else None)
    token = await asyncio.to_thread(images.save, framed, ctx.cfg.images_dir)
    color = await asyncio.to_thread(images.dominant_color, framed)
    if reading:
        remember_reading(token, reading)
    return {"token": token, "url": f"/images/{token}.jpg", "color": color}


@router.get("/ai/status")
async def ai_status():
    return ai.status()


@router.post("/ai/transcribe")
async def ai_transcribe(audio: UploadFile = File(...)):
    require_ai()
    data = await read_upload(audio)
    text = await call_ai(
        ai.transcribe(data, audio.filename or "note.webm", audio.content_type or "application/octet-stream")
    )
    return {"text": text}


@router.post("/ai/parse-brew")
async def ai_parse_brew(body: ParseBrewBody):
    require_ai()
    result = await call_ai(ai.parse_brew(body.text, body.method, body.current))
    return result.model_dump()


@router.post("/ai/parse-recipe")
async def ai_parse_recipe(body: TextBody):
    require_ai()
    result = await call_ai(ai.parse_recipe(body.text))
    return result.model_dump()


@router.post("/ai/read-bag")
async def ai_read_bag(body: TokenBody, ctx: Ctx = Depends(get_ctx)):
    require_ai()
    if body.token in _bag_readings:
        return _bag_readings[body.token]
    path = images.image_path(ctx.cfg.images_dir, body.token)
    if not path.is_file():
        raise HTTPException(404, "Unknown image token")
    result = await call_ai(ai.read_bag(path.read_bytes()))
    reading = result.model_dump()
    remember_reading(body.token, reading)
    return reading


@router.post("/ai/read-code")
async def ai_read_code(photo: UploadFile = File(...)):
    require_ai()
    data = await read_upload(photo)
    try:
        img = await asyncio.to_thread(images.open_photo, data)
    except (UnidentifiedImageError, OSError):
        raise HTTPException(422, "Not an image") from None
    jpeg = await asyncio.to_thread(images.jpeg_bytes, img)
    raw = await call_ai(ai.read_code(jpeg))
    code = (raw or "").strip().upper().replace(" ", "")
    match = re.fullmatch(r"([BS])0*(\d{1,3})", code)
    return {"code": f"{match.group(1)}{int(match.group(2)):02d}" if match else None}


@router.post("/ai/parse-jar")
async def ai_parse_jar(body: TextBody, ctx: Ctx = Depends(get_ctx)):
    require_ai()
    beans = [dict(r) for r in await ctx.db.all("SELECT id, code, name FROM beans")]
    result = await call_ai(ai.parse_jar(body.text, beans))
    out = result.model_dump()
    match = None
    if out.get("bean_code"):
        match = next((b for b in beans if b["code"] == out["bean_code"].strip().upper()), None)
    if match is None and out.get("bean_name"):
        wanted = out["bean_name"].strip().lower()
        match = next((b for b in beans if b["name"].lower() == wanted), None)
    out["bean_id"] = match["id"] if match else None
    return out
