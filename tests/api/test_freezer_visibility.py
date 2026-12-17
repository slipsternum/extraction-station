"""Moving shelf beans to the freezer, low and empty visibility, auto-hide, quick mode and settings."""

from fastapi.testclient import TestClient

from kiosk.app import create_app
from tests.conftest import ok


def make_shelf(client, name="Shelf", grams=250):
    return ok(client.post("/api/beans", json={"name": name, "kind": "shelf", "shelf_grams": grams}))["bean"]


def empty_bean(client, make_bean, name="Gone"):
    """A one-bag bean brewed empty on the current fake day."""
    bean = make_bean(name, stock={"18": 1})
    ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    return bean


def home_names(client):
    return [b["name"] for b in ok(client.get("/api/state"))["beans"]]


# Freezer


def test_freeze_shelf_bean(client, make_bean):
    make_bean("One")
    make_bean("Two")
    make_bean("Three")
    shelf = make_shelf(client)
    assert shelf["code"] == "S01" and shelf["section"] is None
    out = ok(client.post(f"/api/beans/{shelf['id']}/freeze", json={
        "grams": 60, "n18": 2, "n15": 1, "leftovers_to_jar": True}))
    assert set(out) == {"bean", "write_code", "section", "leftover_g", "jar"}
    assert out["write_code"] == "B04" and out["section"] == "A4"
    bean = out["bean"]
    assert bean["kind"] == "frozen" and bean["code"] == "B04" and bean["section"] == "A4"
    assert bean["stock"] == {"18": 2, "15": 1} and bean["total_bags"] == 3
    assert bean["freeze_date"] == "2026-12-01" and bean["shelf_grams"] is None
    assert out["leftover_g"] == 9
    assert out["jar"]["number"] == 1 and out["jar"]["grams"] == 9
    assert out["jar"]["items"][0]["bean_id"] == shelf["id"] and out["jar"]["items"][0]["code"] == "B04"


def test_freeze_next_code_follows_highest_ever_used(client, make_bean):
    a = make_bean("A", stock={"18": 1})
    make_bean("B")
    ok(client.post("/api/brews", json={"bean_id": a["id"], "method": "esp"}))  # B01 empty but its code is used
    shelf = make_shelf(client)
    out = ok(client.post(f"/api/beans/{shelf['id']}/freeze", json={"grams": 18, "n18": 1}))
    assert out["write_code"] == "B03"
    assert ok(client.get(f"/api/beans/{shelf['id']}"))["code"] == "B03"
    assert ok(client.get("/api/beans/by-code/B03"))["id"] == shelf["id"]


def test_freeze_leftovers_join_open_jar(client, make_bean):
    other = make_bean("Other")
    ok(client.post("/api/jar/items", json={"bean_id": other["id"], "grams": 10}))
    shelf = make_shelf(client)
    out = ok(client.post(f"/api/beans/{shelf['id']}/freeze", json={
        "grams": 100, "n18": 4, "n15": 1, "leftovers_to_jar": True}))
    assert out["leftover_g"] == 13
    assert out["jar"]["number"] == 1 and out["jar"]["grams"] == 23
    assert [i["grams"] for i in out["jar"]["items"]] == [13, 10]


def test_freeze_without_leftovers_to_jar_keeps_jar_null(client):
    shelf = make_shelf(client)
    out = ok(client.post(f"/api/beans/{shelf['id']}/freeze", json={
        "grams": 100, "n18": 4, "n15": 1, "leftovers_to_jar": False}))
    assert out["leftover_g"] == 13 and out["jar"] is None
    assert ok(client.get("/api/jar")) is None


def test_freeze_exact_fit_opens_no_jar(client):
    shelf = make_shelf(client)
    out = ok(client.post(f"/api/beans/{shelf['id']}/freeze", json={
        "grams": 33, "n18": 1, "n15": 1, "leftovers_to_jar": True}))
    assert out["leftover_g"] == 0 and out["jar"] is None


def test_freeze_validation(client, make_bean):
    shelf = make_shelf(client)
    too_many = client.post(f"/api/beans/{shelf['id']}/freeze", json={"grams": 30, "n18": 2})
    assert too_many.status_code == 422 and isinstance(too_many.json()["detail"], str)
    assert client.post(f"/api/beans/{shelf['id']}/freeze", json={"grams": 30}).status_code == 422
    assert ok(client.get(f"/api/beans/{shelf['id']}"))["kind"] == "shelf"
    frozen = make_bean()
    again = client.post(f"/api/beans/{frozen['id']}/freeze", json={"grams": 100, "n18": 1})
    assert again.status_code == 409
    done = ok(client.post(f"/api/beans/{shelf['id']}/freeze", json={"grams": 30, "n15": 2}))
    assert done["bean"]["stock"] == {"18": 0, "15": 2}
    assert client.post(f"/api/beans/{shelf['id']}/freeze", json={"grams": 30, "n15": 2}).status_code == 409
    assert client.post("/api/beans/999/freeze", json={"grams": 30, "n15": 2}).status_code == 404


# Low and empty


def test_low_flag_and_count(client, make_bean, set_now):
    plenty = make_bean("Plenty", stock={"18": 3})
    two = make_bean("Two", stock={"18": 1, "15": 1})
    gone = make_bean("Gone", stock={})
    shelf = make_shelf(client)
    beans = {b["name"]: b for b in ok(client.get("/api/beans"))}
    assert beans["Plenty"]["low"] is False
    assert beans["Two"]["low"] is True
    assert beans["Gone"]["low"] is True and beans["Gone"]["empty"] is True
    assert beans["Shelf"]["low"] is False and beans["Shelf"]["empty"] is False
    assert ok(client.get("/api/state"))["low_count"] == 2
    # a hidden low bean is not counted
    ok(client.patch(f"/api/beans/{gone['id']}", json={"hidden": True}))
    assert ok(client.get("/api/state"))["low_count"] == 1
    # an empty shelf pack is empty but never low
    ok(client.patch(f"/api/beans/{shelf['id']}", json={"shelf_grams": 0}))
    assert ok(client.get(f"/api/beans/{shelf['id']}"))["low"] is False
    assert ok(client.get(f"/api/beans/{plenty['id']}"))["low"] is False
    assert ok(client.get(f"/api/beans/{two['id']}"))["low"] is True


def test_low_at_setting_changes_threshold(client, make_bean):
    a = make_bean("A", stock={"18": 2})
    b = make_bean("B", stock={"18": 4})
    assert ok(client.get("/api/state"))["low_count"] == 1
    settings = ok(client.patch("/api/settings", json={"low_at": 4}))
    assert settings["low_at"] == 4
    assert ok(client.get(f"/api/beans/{b['id']}"))["low"] is True
    assert ok(client.get("/api/state"))["low_count"] == 2
    ok(client.patch("/api/settings", json={"low_at": 1}))
    assert ok(client.get(f"/api/beans/{a['id']}"))["low"] is False
    assert ok(client.get("/api/state"))["low_count"] == 0


def test_size_out_flag(client, make_bean):
    bean = make_bean(stock={"18": 1, "15": 2})
    assert bean["size_out"] is None
    out = ok(client.patch(f"/api/beans/{bean['id']}", json={"stock": {"18": 0}}))
    assert out["size_out"] == "esp" and out["stock"] == {"18": 0, "15": 2}
    out = ok(client.patch(f"/api/beans/{bean['id']}", json={"stock": {"15": 0}}))
    assert out["size_out"] is None and out["empty"] is True
    out = ok(client.patch(f"/api/beans/{bean['id']}", json={"stock": {"18": 2}}))
    assert out["size_out"] == "fil"  # the filter recipe's 15 g size has run out


# Auto-hide


def test_auto_hide_after_seven_days(client, make_bean, set_now):
    bean = empty_bean(client, make_bean)
    make_bean("Stay")
    day0 = ok(client.get(f"/api/beans/{bean['id']}"))
    assert day0["empty"] is True and day0["empty_days"] == 0 and day0["hidden"] is False
    set_now("2026-12-07T23:00:00")  # day D+6
    assert home_names(client) == ["Gone", "Stay"]
    assert ok(client.get("/api/beans?filter=hidden")) == []
    assert ok(client.get(f"/api/beans/{bean['id']}"))["empty_days"] == 6
    set_now("2026-12-08T00:01:00")  # day D+7
    assert home_names(client) == ["Stay"]
    assert [b["name"] for b in ok(client.get("/api/beans?filter=home"))] == ["Stay"]
    hidden = ok(client.get("/api/beans?filter=hidden"))
    assert [b["name"] for b in hidden] == ["Gone"]
    assert hidden[0]["hidden"] is True and hidden[0]["auto_hidden"] is True
    assert [b["name"] for b in ok(client.get("/api/beans?filter=empty"))] == ["Gone"]


def test_auto_hide_days_setting(client, make_bean, set_now):
    empty_bean(client, make_bean)
    ok(client.patch("/api/settings", json={"auto_hide_days": 2}))
    set_now("2026-12-02T12:00:00")
    assert home_names(client) == ["Gone"]
    set_now("2026-12-03T12:00:00")
    assert home_names(client) == []


def test_keep_empty_prevents_auto_hide(client, make_bean, set_now):
    bean = empty_bean(client, make_bean)
    ok(client.patch(f"/api/beans/{bean['id']}", json={"keep_empty": True}))
    set_now("2026-12-20T12:00:00")
    assert home_names(client) == ["Gone"]
    got = ok(client.get(f"/api/beans/{bean['id']}"))
    assert got["hidden"] is False and got["keep_empty"] is True and got["empty_days"] == 19


def test_reorder_opened_after_empty_prevents_auto_hide(client, make_bean, set_now):
    bean = empty_bean(client, make_bean)
    set_now("2026-12-03T12:00:00")
    ok(client.post(f"/api/beans/{bean['id']}/reorder-opened"))
    set_now("2026-12-20T12:00:00")
    assert home_names(client) == ["Gone"]
    assert ok(client.get("/api/beans?filter=hidden")) == []


def test_unhiding_auto_hidden_bean_stays_visible(client, make_bean, set_now):
    bean = empty_bean(client, make_bean)
    set_now("2026-12-09T12:00:00")
    assert home_names(client) == []
    out = ok(client.patch(f"/api/beans/{bean['id']}", json={"hidden": False}))
    assert out["hidden"] is False
    assert home_names(client) == ["Gone"]
    set_now("2026-12-15T12:00:00")
    assert home_names(client) == ["Gone"]
    assert ok(client.get("/api/beans?filter=hidden")) == []


def test_restock_clears_empty_and_auto_hide(client, make_bean, set_now):
    bean = empty_bean(client, make_bean)
    set_now("2026-12-09T12:00:00")
    assert home_names(client) == []
    out = ok(client.patch(f"/api/beans/{bean['id']}", json={"stock": {"18": 3}}))
    assert out["empty"] is False and out["empty_days"] is None
    assert out["hidden"] is False and out["auto_hidden"] is False
    assert home_names(client) == ["Gone"]
    # a later emptying starts a fresh clock
    for _ in range(3):
        ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    set_now("2026-12-12T12:00:00")
    assert home_names(client) == ["Gone"]
    set_now("2026-12-16T12:00:00")
    assert home_names(client) == []


def test_undo_of_last_bag_clears_empty(client, make_bean):
    bean = make_bean("A", stock={"18": 1})
    brew = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    assert brew["bean"]["empty"] is True
    undone = ok(client.post(f"/api/brews/{brew['brew']['id']}/undo"))
    assert undone["bean"]["empty"] is False and undone["bean"]["empty_days"] is None


# Quick mode


def test_quick_mode_cutoff(client, set_now):
    set_now("2026-12-01T08:29:00")
    assert ok(client.get("/api/state"))["quick_mode"] is True
    set_now("2026-12-01T08:30:00")
    assert ok(client.get("/api/state"))["quick_mode"] is False
    set_now("2026-12-01T12:00:00")
    assert ok(client.get("/api/state"))["quick_mode"] is False
    set_now("2026-12-01T00:00:00")
    assert ok(client.get("/api/state"))["quick_mode"] is True


def test_quick_until_setting_moves_cutoff(client, set_now):
    set_now("2026-12-01T09:00:00")
    assert ok(client.get("/api/state"))["quick_mode"] is False
    assert ok(client.patch("/api/settings", json={"quick_until": "10:00"}))["quick_until"] == "10:00"
    assert ok(client.get("/api/state"))["quick_mode"] is True
    set_now("2026-12-01T10:00:00")
    assert ok(client.get("/api/state"))["quick_mode"] is False


def test_fake_now_offset_converts_to_kiosk_tz(client, set_now):
    set_now("2026-12-01T00:15:00+00:00")  # 08:15 in Singapore
    state = ok(client.get("/api/state"))
    assert state["quick_mode"] is True and state["now"].startswith("2026-12-01T08:15:00")
    set_now("2026-12-01T01:00:00+00:00")  # 09:00 in Singapore
    assert ok(client.get("/api/state"))["quick_mode"] is False


def test_kiosk_tz_env_is_honoured(tmp_path, monkeypatch):
    monkeypatch.setenv("KIOSK_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("KIOSK_TZ", "UTC")
    monkeypatch.setenv("KIOSK_FAKE_NOW", "2026-12-01T08:15:00+00:00")
    with TestClient(create_app()) as c:
        state = ok(c.get("/api/state"))
    assert state["quick_mode"] is True and state["now"].startswith("2026-12-01T08:15:00")
    monkeypatch.setenv("KIOSK_TZ", "Asia/Singapore")
    monkeypatch.setenv("KIOSK_DATA_DIR", str(tmp_path / "data2"))
    with TestClient(create_app()) as c:
        state = ok(c.get("/api/state"))
    assert state["quick_mode"] is False and state["now"].startswith("2026-12-01T16:15:00")


# Settings validation


def test_settings_patch_roundtrip(client):
    out = ok(client.patch("/api/settings", json={"low_at": 3, "auto_hide_days": 5, "bag_sizes": {"esp": 20}}))
    assert out["low_at"] == 3 and out["auto_hide_days"] == 5
    assert out["bag_sizes"] == {"esp": 20, "fil": 15}
    assert ok(client.get("/api/settings")) == out
    assert ok(client.get("/api/state"))["settings"] == out


def test_settings_patch_rejects_bad_input(client):
    for body in (
        {"nope": 1},
        {"zero_point": 5},
        {"quick_until": "25:00"},
        {"quick_until": "8:30"},
        {"quick_until": "noon"},
        {"low_at": -1},
        {"auto_hide_days": 0},
    ):
        r = client.patch("/api/settings", json=body)
        assert r.status_code == 422, body
        assert isinstance(r.json()["detail"], str), body
    assert ok(client.get("/api/settings"))["quick_until"] == "08:30"
