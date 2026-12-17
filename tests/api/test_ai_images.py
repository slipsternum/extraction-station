"""AI endpoints (provider faked at the kiosk.ai boundary) and bag photo uploads."""

import io
import re

import pytest
from PIL import Image

from kiosk import ai
from tests.conftest import ok

BROWN = (139, 90, 60)
BLUE = (30, 90, 200)
NOT_CONFIGURED = {"detail": "AI not configured"}


def jpeg(size=(1200, 900), colour=BROWN, left=None) -> bytes:
    """A JPEG of one colour, or `left` colour on the left half and `colour` on the right."""
    img = Image.new("RGB", size, colour)
    if left:
        img.paste(Image.new("RGB", (size[0] // 2, size[1]), left), (0, 0))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=95)
    return buf.getvalue()


def upload(client, data=None, name="bag.jpg", content_type="image/jpeg"):
    return client.post("/api/images", files={"photo": (name, jpeg() if data is None else data, content_type)})


def close_to(colour, rgb, tolerance=12) -> bool:
    """colour is a #rrggbb string or an (r, g, b) tuple."""
    if isinstance(colour, str):
        colour = tuple(int(colour[i : i + 2], 16) for i in (1, 3, 5))
    return all(abs(g - w) <= tolerance for g, w in zip(colour, rgb, strict=True))


@pytest.fixture
def keyed(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")


def fake(monkeypatch, name, result=None, error=None):
    """Replace kiosk.ai.<name> with an async fake; returns the list of recorded calls."""
    calls = []

    async def _fake(*args):
        calls.append(args)
        if error:
            raise error
        return result

    monkeypatch.setattr(ai, name, _fake)
    return calls


# Without a key


def test_ai_status_off_without_key(client):
    assert ok(client.get("/api/ai/status")) == {"configured": False, "stt": False, "llm": False}


def test_every_ai_endpoint_is_503_without_key(client):
    token = "a" * 32
    photo = {"photo": ("c.jpg", jpeg(), "image/jpeg")}
    calls = [
        client.post("/api/ai/transcribe", files={"audio": ("n.webm", b"abc", "audio/webm")}),
        client.post("/api/ai/parse-brew", json={"text": "sour", "method": "esp"}),
        client.post("/api/ai/parse-recipe", json={"text": "bloom to 50"}),
        client.post("/api/ai/read-bag", json={"token": token}),
        client.post("/api/ai/read-code", files=photo),
        client.post("/api/ai/parse-jar", json={"text": "ten grams of the kenya"}),
    ]
    for r in calls:
        assert r.status_code == 503, r.request.url
        assert r.json() == NOT_CONFIGURED, r.request.url


# With a faked provider


def test_ai_status_on_with_key(client, keyed):
    assert ok(client.get("/api/ai/status")) == {"configured": True, "stt": True, "llm": True}
    assert ok(client.get("/api/health"))["ai"] == {"configured": True, "stt": True, "llm": True}


def test_transcribe_passes_audio_through(client, keyed, monkeypatch):
    calls = fake(monkeypatch, "transcribe", "pulled a shot, a bit sour")
    out = ok(client.post("/api/ai/transcribe", files={"audio": ("note.webm", b"voice-bytes", "audio/webm")}))
    assert out == {"text": "pulled a shot, a bit sour"}
    assert calls == [(b"voice-bytes", "note.webm", "audio/webm")]
    empty = client.post("/api/ai/transcribe", files={"audio": ("note.webm", b"", "audio/webm")})
    assert empty.status_code == 422 and len(calls) == 1


def test_parse_brew_returns_faked_output(client, keyed, monkeypatch):
    result = ai.BrewParse(grind=16, yield_g=38, time_s=27, tags=["Sour", "Thin"], next_grind=15, dialled=False)
    calls = fake(monkeypatch, "parse_brew", result)
    out = ok(client.post("/api/ai/parse-brew", json={
        "text": "sixteen, thirty eight out, twenty seven seconds", "method": "esp", "current": {"grind": 17}}))
    assert calls == [("sixteen, thirty eight out, twenty seven seconds", "esp", {"grind": 17})]
    assert out == {
        "grind": 16, "yield_g": 38, "time_s": 27, "dose": None, "tags": ["Sour", "Thin"],
        "next_grind": 15, "dialled": False,
    }
    assert client.post("/api/ai/parse-brew", json={"text": "x", "method": "turkish"}).status_code == 422


def test_parse_recipe_returns_faked_output(client, keyed, monkeypatch):
    result = ai.RecipeParse(
        steps=[ai.StepParse(at=0, total=50, valve="close", label="Bloom"), ai.StepParse(at=45, total=250)],
        dose=15, yield_g=250, grind=58, temp_c=94,
    )
    calls = fake(monkeypatch, "parse_recipe", result)
    out = ok(client.post("/api/ai/parse-recipe", json={"text": "close, bloom 50, at 45 up to 250"}))
    assert calls == [("close, bloom 50, at 45 up to 250",)]
    assert out["dose"] == 15 and out["yield_g"] == 250 and out["grind"] == 58 and out["temp_c"] == 94
    assert out["steps"][0] == {"at": 0, "total": 50, "valve": "close", "label": "Bloom"}
    assert out["steps"][1] == {"at": 45, "total": 250, "valve": None, "label": ""}


@pytest.mark.parametrize(
    ("said", "expected"),
    [("b7", "B07"), (" B 07 ", "B07"), ("s12", "S12"), ("B123", "B123"), ("hello", None), (None, None)],
)
def test_read_code_normalises(client, keyed, monkeypatch, said, expected):
    calls = fake(monkeypatch, "read_code", said)
    out = ok(client.post("/api/ai/read-code", files={"photo": ("code.jpg", jpeg((600, 400)), "image/jpeg")}))
    assert out == {"code": expected}
    assert len(calls) == 1 and isinstance(calls[0][0], bytes) and calls[0][0][:2] == b"\xff\xd8"


def test_read_code_rejects_non_image(client, keyed, monkeypatch):
    calls = fake(monkeypatch, "read_code", "B01")
    r = client.post("/api/ai/read-code", files={"photo": ("code.txt", b"not an image", "text/plain")})
    assert r.status_code == 422 and isinstance(r.json()["detail"], str) and calls == []


def test_parse_jar_resolves_bean(client, keyed, monkeypatch, make_bean):
    make_bean("Kenya Kiambu")
    second = make_bean("Ethiopia Guji")
    calls = fake(monkeypatch, "parse_jar", ai.JarParse(bean_code="b02", grams=15))
    out = ok(client.post("/api/ai/parse-jar", json={"text": "fifteen grams of the guji"}))
    assert out == {"bean_code": "b02", "bean_name": None, "grams": 15, "bean_id": second["id"]}
    text, beans = calls[0]
    assert text == "fifteen grams of the guji"
    assert [(b["code"], b["name"]) for b in beans] == [("B01", "Kenya Kiambu"), ("B02", "Ethiopia Guji")]


def test_parse_jar_falls_back_to_name_then_none(client, keyed, monkeypatch, make_bean):
    first = make_bean("Kenya Kiambu")
    fake(monkeypatch, "parse_jar", ai.JarParse(bean_name="kenya kiambu", grams=8))
    assert ok(client.post("/api/ai/parse-jar", json={"text": "x"}))["bean_id"] == first["id"]
    fake(monkeypatch, "parse_jar", ai.JarParse(bean_code="B99", grams=8))
    assert ok(client.post("/api/ai/parse-jar", json={"text": "x"}))["bean_id"] is None


def test_provider_errors_become_502(client, keyed, monkeypatch):
    boom = RuntimeError("provider down")
    token = "b" * 32
    fake(monkeypatch, "transcribe", error=boom)
    fake(monkeypatch, "parse_brew", error=boom)
    fake(monkeypatch, "parse_recipe", error=boom)
    fake(monkeypatch, "read_code", error=boom)
    fake(monkeypatch, "parse_jar", error=boom)
    fake(monkeypatch, "read_bag", error=boom)
    uploaded = ok(upload(client))  # framing falls back to a centre crop when the provider fails
    responses = [
        client.post("/api/ai/transcribe", files={"audio": ("n.webm", b"abc", "audio/webm")}),
        client.post("/api/ai/parse-brew", json={"text": "x", "method": "esp"}),
        client.post("/api/ai/parse-recipe", json={"text": "x"}),
        client.post("/api/ai/read-code", files={"photo": ("c.jpg", jpeg((200, 200)), "image/jpeg")}),
        client.post("/api/ai/parse-jar", json={"text": "x"}),
        client.post("/api/ai/read-bag", json={"token": uploaded["token"]}),
    ]
    for r in responses:
        assert r.status_code == 502, r.request.url
        assert r.json() == {"detail": "AI request failed"}
    assert client.post("/api/ai/read-bag", json={"token": token}).status_code == 404


def test_not_configured_raised_by_provider_is_503(client, keyed, monkeypatch):
    fake(monkeypatch, "parse_recipe", error=ai.NotConfigured())
    r = client.post("/api/ai/parse-recipe", json={"text": "x"})
    assert r.status_code == 503 and r.json() == NOT_CONFIGURED


def test_read_bag_after_plain_upload_reads_once_then_caches(client, keyed, monkeypatch):
    uploaded = ok(upload(client))  # no fake yet: the real provider call fails, framing is a centre crop
    reading = ai.BagReading(name="Kiambu AA", roaster="Onyx", origin="Kenya", roast_level="light",
                            notes=["cherry"], box=[0.1, 0.1, 0.9, 0.9])
    calls = fake(monkeypatch, "read_bag", reading)
    first = ok(client.post("/api/ai/read-bag", json={"token": uploaded["token"]}))
    assert first["name"] == "Kiambu AA" and first["roaster"] == "Onyx" and first["notes"] == ["cherry"]
    assert first["box"] == [0.1, 0.1, 0.9, 0.9]
    assert len(calls) == 1 and isinstance(calls[0][0], bytes)
    assert ok(client.post("/api/ai/read-bag", json={"token": uploaded["token"]})) == first
    assert len(calls) == 1
    assert client.post("/api/ai/read-bag", json={"token": "c" * 32}).status_code == 404
    assert client.post("/api/ai/read-bag", json={"token": "nothex"}).status_code == 422


# Images


def test_upload_frames_bag_and_serves_jpeg(client):
    out = ok(upload(client))
    assert set(out) == {"token", "url", "color"}
    assert re.fullmatch(r"[0-9a-f]{32}", out["token"])
    assert out["url"] == f"images/{out['token']}.jpg"
    assert re.fullmatch(r"#[0-9a-f]{6}", out["color"]) and close_to(out["color"], BROWN)
    r = client.get(out["url"])
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    img = Image.open(io.BytesIO(r.content))
    assert img.format == "JPEG" and img.size == (480, 600)
    assert client.get("/images/" + "0" * 32 + ".jpg").status_code == 404


def test_upload_portrait_and_small_images_are_framed(client):
    for size in ((900, 1600), (300, 200), (600, 750)):
        out = ok(upload(client, jpeg(size)))
        assert Image.open(io.BytesIO(client.get(out["url"]).content)).size == (480, 600), size


def test_upload_rejects_non_images(client):
    r = upload(client, b"just text", "note.txt", "text/plain")
    assert r.status_code == 422 and isinstance(r.json()["detail"], str)
    assert upload(client, b"", "empty.jpg").status_code == 422


def test_bean_takes_image_and_colour_from_token(client):
    out = ok(upload(client))
    bean = ok(client.post("/api/beans", json={"name": "Pictured", "stock": {"18": 1}, "image_token": out["token"]}))[
        "bean"
    ]
    assert bean["image_url"] == out["url"] and bean["color"] == out["color"]
    assert client.get("/" + bean["image_url"]).status_code == 200
    plain = ok(client.post("/api/beans", json={"name": "Plain", "stock": {"18": 1}}))["bean"]
    assert plain["image_url"] is None and plain["color"] != out["color"]
    pinned = ok(client.post("/api/beans", json={
        "name": "Pinned", "stock": {"18": 1}, "image_token": out["token"], "color": "#112233"}))["bean"]
    assert pinned["image_url"] == out["url"] and pinned["color"] == "#112233"
    bad = client.post("/api/beans", json={"name": "Ghost", "image_token": "d" * 32})
    assert bad.status_code == 422


def test_patch_bean_image_token_sets_image(client, make_bean):
    bean = make_bean()
    out = ok(upload(client))
    patched = ok(client.patch(f"/api/beans/{bean['id']}", json={"image_token": out["token"]}))
    assert patched["image_url"] == out["url"] and patched["color"] == out["color"]


def test_upload_uses_ai_box_and_caches_reading(client, keyed, monkeypatch):
    reading = ai.BagReading(name="Boxed", roaster="Hola", box=[0.0, 0.0, 0.5, 1.0])
    calls = fake(monkeypatch, "read_bag", reading)
    # Left half brown, right half blue: the box keeps (almost) only the brown half.
    data = jpeg((1200, 900), colour=BLUE, left=BROWN)
    out = ok(upload(client, data))
    assert len(calls) == 1 and isinstance(calls[0][0], bytes)
    assert close_to(out["color"], BROWN)
    assert Image.open(io.BytesIO(client.get(out["url"]).content)).size == (480, 600)
    again = ok(client.post("/api/ai/read-bag", json={"token": out["token"]}))
    assert again["name"] == "Boxed" and again["roaster"] == "Hola" and again["box"] == [0.0, 0.0, 0.5, 1.0]
    assert len(calls) == 1


def test_upload_without_box_falls_back_to_centre_crop_when_ai_fails(client, keyed, monkeypatch):
    fake(monkeypatch, "read_bag", error=RuntimeError("vision down"))
    out = ok(upload(client, jpeg((1200, 900), colour=BLUE, left=BROWN)))
    img = Image.open(io.BytesIO(client.get(out["url"]).content))
    assert img.size == (480, 600)
    left, right = img.getpixel((10, 300)), img.getpixel((470, 300))
    assert close_to(left, BROWN, 25) and close_to(right, BLUE, 25)
