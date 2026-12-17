"""Bag photo framing, resizing and colour extraction with Pillow."""

import io
import uuid
from pathlib import Path

from PIL import Image, ImageOps

TARGET_HEIGHT = 600
ASPECT = 4 / 5  # width / height
MAX_WORKING_SIDE = 1600


def open_photo(data: bytes) -> Image.Image:
    img = Image.open(io.BytesIO(data))
    img.draft("RGB", (MAX_WORKING_SIDE, MAX_WORKING_SIDE))
    img = ImageOps.exif_transpose(img).convert("RGB")
    img.thumbnail((MAX_WORKING_SIDE, MAX_WORKING_SIDE))
    return img


def jpeg_bytes(img: Image.Image, quality: int = 85) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality)
    return buf.getvalue()


def _fit_aspect(left: float, top: float, right: float, bottom: float, w: int, h: int) -> tuple[int, ...]:
    """Grow the box to 4:5 around its centre, clamped to the image."""
    bw, bh = right - left, bottom - top
    cx, cy = (left + right) / 2, (top + bottom) / 2
    if bw / bh > ASPECT:
        bh = bw / ASPECT
    else:
        bw = bh * ASPECT
    if bw > w:
        bw, bh = w, w / ASPECT
    if bh > h:
        bh, bw = h, h * ASPECT
    left = min(max(cx - bw / 2, 0), w - bw)
    top = min(max(cy - bh / 2, 0), h - bh)
    return round(left), round(top), round(left + bw), round(top + bh)


def frame(img: Image.Image, box: list[float] | None) -> Image.Image:
    """Crop to the bag box (fractions x0, y0, x1, y1) or a centre crop, at 4:5, 600 px tall."""
    w, h = img.size
    if box and len(box) == 4 and box[2] > box[0] and box[3] > box[1]:
        x0, y0, x1, y1 = (min(max(v, 0.0), 1.0) for v in box)
        crop = _fit_aspect(x0 * w, y0 * h, x1 * w, y1 * h, w, h)
    else:
        crop = _fit_aspect(0, 0, w, h, w, h)
    framed = img.crop(crop)
    width = round(TARGET_HEIGHT * ASPECT)
    return framed.resize((width, TARGET_HEIGHT), Image.Resampling.LANCZOS)


def dominant_color(img: Image.Image) -> str:
    """Commonest colour of a small quantised copy, skipping near-white and near-black."""
    small = img.copy()
    small.thumbnail((64, 64))
    quant = small.quantize(colors=6)
    palette = quant.getpalette() or []
    counts = sorted(quant.getcolors() or [], reverse=True)
    fallback = None
    for _, index in counts:
        r, g, b = palette[index * 3 : index * 3 + 3]
        if fallback is None:
            fallback = (r, g, b)
        if max(r, g, b) > 235 or max(r, g, b) < 25:
            continue
        return f"#{r:02x}{g:02x}{b:02x}"
    r, g, b = fallback or (139, 90, 60)
    return f"#{r:02x}{g:02x}{b:02x}"


def save(img: Image.Image, images_dir: Path) -> str:
    images_dir.mkdir(parents=True, exist_ok=True)
    token = uuid.uuid4().hex
    img.save(images_dir / f"{token}.jpg", "JPEG", quality=82, optimize=True)
    return token


def image_path(images_dir: Path, token: str) -> Path:
    return images_dir / f"{token}.jpg"
