"""State, beans, recipes and brews."""

from xml.etree import ElementTree

from tests.conftest import ok


def test_empty_db_first_start(client):
    state = ok(client.get("/api/state"))
    assert state["beans"] == []
    assert state["jar"] is None
    assert state["low_count"] == 0 and state["total_bags"] == 0
    assert state["settings"]["quick_until"] == "08:30"
    assert state["settings"]["low_at"] == 2
    assert state["settings"]["bag_sizes"] == {"esp": 18, "fil": 15}
    assert state["settings"]["sections"][0] == "A1" and len(state["settings"]["sections"]) == 12
    reminders = ok(client.get("/api/reminders"))
    assert [r["name"] for r in reminders] == [
        "Backflush",
        "Clean the grinder",
        "Clean the shower screen",
        "Descale the boiler",
        "Change the water filter",
    ]
    assert [r["every_days"] for r in reminders] == [7, 21, 14, 60, 60]
    assert all(r["last_done"] == "2026-12-01" and not r["due"] for r in reminders)
    assert ok(client.get("/api/stats"))["cups"]["total"] == 0


def test_health(client):
    health = ok(client.get("/api/health"))
    assert health["status"] == "ok" and health["busy"] is False and health["busy_reason"] is None
    assert health["db"] == "ok"
    assert health["version"] == "dev"
    assert health["ai"] == {"configured": False, "stt": False, "llm": False}


def test_create_frozen_bean_codes_and_sections(client):
    first = ok(client.post("/api/beans", json={"name": "A", "stock": {"18": 4, "15": 2}}))
    assert first["write_code"] == "B01" and first["section"] == "A1"
    bean = first["bean"]
    assert bean["stock"] == {"18": 4, "15": 2} and bean["total_bags"] == 6
    assert bean["recipes"]["esp"]["grind"] == 15 and bean["recipes"]["esp"]["dose"] == 18
    assert bean["recipes"]["esp"]["yield_g"] == 36 and bean["recipes"]["esp"]["time_s"] == 28
    assert bean["recipes"]["fil"]["grind"] == 60 and bean["recipes"]["fil"]["yield_g"] == 250
    assert bean["recipes"]["fil"]["steps"][0] == {"at": 0, "total": 50, "valve": "close", "label": "Bloom"}
    assert bean["color"].startswith("#") and bean["freeze_date"] == "2026-12-01"
    second = ok(client.post("/api/beans", json={"name": "B", "stock": {"18": 1}}))
    assert second["write_code"] == "B02" and second["section"] == "A2"
    shelf = ok(client.post("/api/beans", json={"name": "C", "kind": "shelf", "shelf_grams": 250}))
    assert shelf["write_code"] == "S01" and shelf["section"] is None
    assert shelf["bean"]["shelf_grams"] == 250 and shelf["bean"]["total_bags"] == 0
    assert shelf["bean"]["low"] is False


def test_section_reused_when_bean_runs_out(client, make_bean):
    a = make_bean("A", stock={"18": 1})
    make_bean("B", stock={"18": 1})
    ok(client.post("/api/brews", json={"bean_id": a["id"], "method": "esp"}))
    third = ok(client.post("/api/beans", json={"name": "C", "stock": {"18": 3}}))
    assert third["section"] == "A1"
    assert third["write_code"] == "B03"


def test_patch_list_order_by_code_qr(client, make_bean):
    a = make_bean("A", shop_url="https://shopee.sg/x")
    b = make_bean("B")
    patched = ok(client.patch(f"/api/beans/{a['id']}", json={"notes": ["cherry", "cocoa"], "roast_level": "light"}))
    assert patched["notes"] == ["cherry", "cocoa"] and patched["roast_level"] == "light"
    ok(client.patch(f"/api/beans/{b['id']}", json={"hidden": True}))
    assert [x["name"] for x in ok(client.get("/api/beans?filter=home"))] == ["A"]
    assert [x["name"] for x in ok(client.get("/api/beans?filter=hidden"))] == ["B"]
    assert len(ok(client.get("/api/beans?filter=all"))) == 2
    ordered = ok(client.post("/api/beans/order", json={"ids": [b["id"], a["id"]]}))
    assert [x["name"] for x in ordered] == ["B", "A"]
    assert ok(client.get("/api/beans/by-code/b01"))["id"] == a["id"]
    assert client.get("/api/beans/by-code/B99").status_code == 404
    qr = client.get(f"/api/beans/{a['id']}/qr.svg")
    assert qr.status_code == 200 and qr.headers["content-type"].startswith("image/svg+xml")
    assert client.get(f"/api/beans/{b['id']}/qr.svg").status_code == 404
    assert client.patch("/api/beans/999", json={"name": "x"}).json() == {"detail": "Bean not found"}


def test_qr_is_standalone_svg(client, make_bean):
    bean = make_bean(shop_url="https://shopee.sg/item?a=1&b=<2>")
    r = client.get(f"/api/beans/{bean['id']}/qr.svg")
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml")
    root = ElementTree.fromstring(r.content)
    assert root.tag == "{http://www.w3.org/2000/svg}svg"
    assert int(root.get("width")) > 0 and int(root.get("height")) > 0


def test_validation_error_shape(client):
    r = client.post("/api/beans", json={"kind": "frozen"})
    assert r.status_code == 422
    assert isinstance(r.json()["detail"], str)


def test_put_recipe_stores_true_grind_and_clears_prev(client, make_bean):
    bean = make_bean()
    ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp", "grind": 15, "next_grind": 14}))
    body = {"grind": 13, "dose": 18, "yield_g": 40, "time_s": 30, "temp_c": 94}
    out = ok(client.put(f"/api/beans/{bean['id']}/recipes/esp", json=body))
    recipe = out["recipes"]["esp"]
    assert recipe["grind"] == 13 and recipe["grind_true"] == 13 and recipe["yield_g"] == 40
    assert recipe["prev_grind"] is None and recipe["plan_reason"] is None
    jar = ok(client.put("/api/beans/jar/recipes/fil", json={**body, "grind": 55}))
    assert jar["recipes"]["fil"]["grind"] == 55  # no open jar yet: only the recipes come back
    ok(client.post("/api/jar/items", json={"bean_id": bean["id"], "grams": 20}))
    assert ok(client.get("/api/jar"))["recipes"]["fil"]["grind"] == 55


def test_zero_point_shifts_display_not_storage(client, make_bean):
    bean = make_bean()
    ok(client.put(f"/api/beans/{bean['id']}/recipes/esp", json={
        "grind": 15, "dose": 18, "yield_g": 36, "time_s": 28, "temp_c": 93}))
    settings = ok(client.post("/api/settings/zero", json={"value": 3}))
    assert settings["zero_point"] == 3 and settings["zero_set_at"]
    recipe = ok(client.get(f"/api/beans/{bean['id']}"))["recipes"]["esp"]
    assert recipe["grind_true"] == 15 and recipe["grind"] == 18
    # writes take display values
    out = ok(client.put(f"/api/beans/{bean['id']}/recipes/esp", json={
        "grind": 20, "dose": 18, "yield_g": 36, "time_s": 28, "temp_c": 93}))
    assert out["recipes"]["esp"]["grind_true"] == 17 and out["recipes"]["esp"]["grind"] == 20
    brew = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))["brew"]
    assert brew["grind"] == 20 and brew["grind_true"] == 17
    assert ok(client.get("/api/stats"))["numbers"]["zero_resets"] == 1


def test_brew_takes_recipe_size_bag(client, make_bean):
    bean = make_bean(stock={"18": 2, "15": 3})
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    assert out["brew"]["bag_size"] == 18
    assert out["bean"]["stock"] == {"18": 1, "15": 3}
    assert "B01" in out["message"]
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "fil"}))
    assert out["brew"]["bag_size"] == 15 and out["bean"]["stock"] == {"18": 1, "15": 2}


def test_brew_falls_back_to_nearest_size_and_flags_size_out(client, make_bean):
    bean = make_bean(stock={"18": 1, "15": 2})
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    assert out["bean"]["stock"] == {"18": 0, "15": 2}
    assert out["bean"]["size_out"] == "esp"
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    assert out["brew"]["bag_size"] == 15 and out["bean"]["stock"] == {"18": 0, "15": 1}
    assert "No 18 g bags left" in out["message"]
    ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"}))
    r = client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp"})
    assert r.status_code == 409
    empty = ok(client.get(f"/api/beans/{bean['id']}"))
    assert empty["empty"] is True and empty["size_out"] is None and empty["empty_days"] == 0


def test_shelf_brew_loses_grams_and_undo_restores(client):
    bean = ok(client.post("/api/beans", json={"name": "S", "kind": "shelf", "shelf_grams": 30}))["bean"]
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp", "dose": 18}))
    assert out["bean"]["shelf_grams"] == 12 and out["brew"]["bag_size"] is None
    out2 = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "fil", "dose": 15}))
    assert out2["bean"]["shelf_grams"] == 0 and out2["bean"]["empty"] is True
    undone = ok(client.post(f"/api/brews/{out2['brew']['id']}/undo"))
    assert undone["bean"]["shelf_grams"] == 12 and undone["bean"]["empty"] is False
    assert undone["brew"]["undone_at"] is not None


def test_next_grind_plans_recipe_and_undo_restores(client, make_bean):
    bean = make_bean(stock={"18": 3})
    out = ok(client.post("/api/brews", json={
        "bean_id": bean["id"], "method": "esp", "grind": 17, "yield_g": 40, "time_s": 22,
        "tags": ["Sour"], "next_grind": 16, "source": "log",
    }))
    recipe = out["bean"]["recipes"]["esp"]
    assert recipe["grind"] == 16 and recipe["prev_grind"] == 17
    assert recipe["plan_reason"] == "Sour last time, going finer"
    assert out["brew"]["tags"] == ["Sour"] and out["brew"]["next_grind"] == 16
    undone = ok(client.post(f"/api/brews/{out['brew']['id']}/undo"))
    assert undone["bean"]["recipes"]["esp"]["grind"] == 15
    assert undone["bean"]["recipes"]["esp"]["prev_grind"] is None
    assert undone["bean"]["stock"]["18"] == 3
    assert client.post(f"/api/brews/{out['brew']['id']}/undo").status_code == 409
    coarser = ok(client.post("/api/brews", json={
        "bean_id": bean["id"], "method": "esp", "grind": 15, "tags": ["Bitter", "Thin"], "next_grind": 16}))
    assert coarser["bean"]["recipes"]["esp"]["plan_reason"] == "Bitter and thin last time, going coarser"


def test_dialled_flag(client, make_bean):
    bean = make_bean()
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "fil", "dialled": True}))
    assert out["bean"]["recipes"]["fil"]["dialled"] is True
    assert out["bean"]["recipes"]["esp"]["dialled"] is False
    assert out["brew"]["dialled_now"] is True


def test_quick_brew_uses_current_recipe(client, make_bean):
    bean = make_bean()
    out = ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp", "source": "quick"}))
    brew = out["brew"]
    assert brew["source"] == "quick"
    assert (brew["grind"], brew["dose"], brew["yield_g"], brew["time_s"], brew["temp_c"]) == (15, 18, 36, 28, 93)
    assert out["bean"]["total_bags"] == 4


def test_unknown_tag_rejected(client, make_bean):
    bean = make_bean()
    r = client.post("/api/brews", json={"bean_id": bean["id"], "method": "esp", "tags": ["Fruity"]})
    assert r.status_code == 422 and "Fruity" in r.json()["detail"]
