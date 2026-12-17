"""Odds-and-ends jar and maintenance reminders."""

from tests.conftest import ok

JAR_KEYS = {
    "id", "number", "started_at", "use_by", "days_left", "warn", "grams", "capacity_g", "items", "recipes",
}
ITEM_KEYS = {"bean_id", "code", "name", "color", "image_url", "grams"}
REMINDER_KEYS = {
    "id", "key", "name", "icon", "every_days", "last_done", "snoozed_until", "days_since", "due_in", "due",
}


def by_name(client, name):
    return next(r for r in ok(client.get("/api/reminders")) if r["name"] == name)


# Jar


def test_no_jar_is_null(client):
    assert ok(client.get("/api/jar")) is None
    assert ok(client.get("/api/state"))["jar"] is None


def test_first_item_opens_jar_one_with_shape(client, make_bean):
    a = make_bean("Alpha")
    jar = ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 20}))
    assert set(jar) == JAR_KEYS
    assert jar["number"] == 1 and jar["started_at"].startswith("2026-12-01")
    assert jar["use_by"] == "2027-01-30" and jar["days_left"] == 60 and jar["warn"] is False
    assert jar["grams"] == 20 and jar["capacity_g"] == 150
    assert set(jar["recipes"]) == {"esp", "fil"}
    assert jar["recipes"]["esp"]["dose"] == 18 and jar["recipes"]["fil"]["dose"] == 15
    assert len(jar["items"]) == 1 and set(jar["items"][0]) == ITEM_KEYS
    assert jar["items"][0] == {
        "bean_id": a["id"], "code": "B01", "name": "Alpha", "color": a["color"], "image_url": None, "grams": 20,
    }
    assert ok(client.get("/api/jar")) == jar
    assert ok(client.get("/api/state"))["jar"] == jar


def test_items_newest_first_and_grams_sum(client, make_bean):
    a, b = make_bean("Alpha"), make_bean("Beta")
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 10}))
    jar = ok(client.post("/api/jar/items", json={"bean_id": b["id"], "grams": 12.5}))
    assert [i["name"] for i in jar["items"]] == ["Beta", "Alpha"]
    assert jar["grams"] == 22.5 and jar["number"] == 1


def test_jar_item_validation(client, make_bean):
    a = make_bean()
    assert client.post("/api/jar/items", json={"bean_id": 999, "grams": 5}).status_code == 404
    assert client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 0}).status_code == 422
    assert ok(client.get("/api/jar")) is None


def test_use_by_warns_within_seven_days(client, set_now, make_bean):
    a = make_bean()
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 20}))
    set_now("2027-01-22T12:00:00")  # 8 days left
    jar = ok(client.get("/api/jar"))
    assert jar["days_left"] == 8 and jar["warn"] is False
    set_now("2027-01-23T12:00:00")  # 7 days left
    jar = ok(client.get("/api/jar"))
    assert jar["days_left"] == 7 and jar["warn"] is True
    set_now("2027-02-02T12:00:00")  # past use-by
    jar = ok(client.get("/api/jar"))
    assert jar["days_left"] == -3 and jar["warn"] is True


def test_jar_days_setting_sets_use_by(client, make_bean):
    a = make_bean()
    ok(client.patch("/api/settings", json={"jar_days": 30}))
    jar = ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 5}))
    assert jar["use_by"] == "2026-12-31"


def test_new_jar_closes_open_one_and_starts_empty(client, set_now, make_bean):
    a = make_bean()
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 20}))
    set_now("2026-12-10T09:00:00")
    jar = ok(client.post("/api/jar/new"))
    assert jar["number"] == 2 and jar["items"] == [] and jar["grams"] == 0
    assert jar["use_by"] == "2027-02-08" and jar["days_left"] == 60
    assert ok(client.get("/api/jar"))["number"] == 2
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 7}))
    assert ok(client.get("/api/jar"))["grams"] == 7
    assert ok(client.post("/api/jar/new"))["number"] == 3


def test_new_jar_without_open_jar_starts_one(client):
    jar = ok(client.post("/api/jar/new"))
    assert jar["number"] == 1 and jar["items"] == []


def test_jar_brew_takes_oldest_first_and_undo_restores(client, make_bean):
    a, b = make_bean("Alpha"), make_bean("Beta")
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 10}))
    ok(client.post("/api/jar/items", json={"bean_id": b["id"], "grams": 20}))
    out = ok(client.post("/api/brews", json={"jar": True, "method": "esp", "dose": 18}))
    assert "bean" not in out and out["brew"]["jar_id"] is not None and out["brew"]["bean_id"] is None
    assert out["brew"]["source"] == "jar"
    assert [(i["name"], i["grams"]) for i in out["jar"]["items"]] == [("Beta", 12)]
    assert out["jar"]["grams"] == 12
    undone = ok(client.post(f"/api/brews/{out['brew']['id']}/undo"))
    assert [(i["name"], i["grams"]) for i in undone["jar"]["items"]] == [("Beta", 20), ("Alpha", 10)]
    assert undone["jar"]["grams"] == 30 and undone["brew"]["undone_at"] is not None


def test_jar_brew_uses_jar_recipe_when_fields_omitted(client, make_bean):
    a = make_bean()
    ok(client.put("/api/beans/jar/recipes/fil", json={
        "grind": 55, "dose": 12, "yield_g": 200, "time_s": 150, "temp_c": 92}))
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 40}))
    brew = ok(client.post("/api/brews", json={"jar": True, "method": "fil"}))
    assert (brew["brew"]["grind"], brew["brew"]["dose"], brew["brew"]["yield_g"]) == (55, 12, 200)
    assert (brew["brew"]["time_s"], brew["brew"]["temp_c"]) == (150, 92)
    assert brew["jar"]["grams"] == 28
    esp = ok(client.post("/api/brews", json={"jar": True, "method": "esp"}))
    assert (esp["brew"]["grind"], esp["brew"]["dose"], esp["brew"]["yield_g"]) == (15, 18, 36)
    assert esp["jar"]["grams"] == 10


def test_jar_brew_without_open_jar_is_409(client):
    r = client.post("/api/brews", json={"jar": True, "method": "esp"})
    assert r.status_code == 409 and r.json() == {"detail": "No open jar"}


# Reminders


def test_seeded_reminders_shape(client):
    reminders = ok(client.get("/api/reminders"))
    assert len(reminders) == 5
    for r in reminders:
        assert set(r) == REMINDER_KEYS
        assert r["last_done"] == "2026-12-01" and r["snoozed_until"] is None
        assert r["days_since"] == 0 and r["due_in"] == r["every_days"] and r["due"] is False
    backflush = by_name(client, "Backflush")
    assert backflush["every_days"] == 7 and backflush["key"] == "backflush"
    assert all(r["icon"] for r in reminders)
    assert ok(client.get("/api/state"))["reminders_due"] == []


def test_backflush_due_after_seven_days_and_done_resets(client, set_now):
    set_now("2026-12-07T12:00:00")
    r = by_name(client, "Backflush")
    assert r["days_since"] == 6 and r["due_in"] == 1 and r["due"] is False
    set_now("2026-12-08T12:00:00")
    r = by_name(client, "Backflush")
    assert r["days_since"] == 7 and r["due_in"] == 0 and r["due"] is True
    due = ok(client.get("/api/state"))["reminders_due"]
    assert [d["name"] for d in due] == ["Backflush"]
    done = ok(client.post(f"/api/reminders/{r['id']}/done"))
    assert done["last_done"] == "2026-12-08" and done["due"] is False and done["due_in"] == 7
    assert ok(client.get("/api/state"))["reminders_due"] == []


def test_longer_reminders_become_due_later(client, set_now):
    set_now("2026-12-15T12:00:00")  # 14 days: shower screen due, grinder (21) not
    due = {r["name"] for r in ok(client.get("/api/reminders")) if r["due"]}
    assert due == {"Backflush", "Clean the shower screen"}
    set_now("2027-01-30T12:00:00")  # 60 days: everything due
    assert all(r["due"] for r in ok(client.get("/api/reminders")))


def test_snooze_hides_until_tomorrow(client, set_now):
    set_now("2026-12-08T12:00:00")
    r = by_name(client, "Backflush")
    snoozed = ok(client.post(f"/api/reminders/{r['id']}/snooze"))
    assert snoozed["snoozed_until"] == "2026-12-09" and snoozed["due"] is False
    assert snoozed["due_in"] == 0
    assert ok(client.get("/api/state"))["reminders_due"] == []
    set_now("2026-12-09T08:00:00")
    again = by_name(client, "Backflush")
    assert again["due"] is True
    assert [d["name"] for d in ok(client.get("/api/state"))["reminders_due"]] == ["Backflush"]


def test_done_clears_snooze(client, set_now):
    set_now("2026-12-08T12:00:00")
    r = by_name(client, "Backflush")
    ok(client.post(f"/api/reminders/{r['id']}/snooze"))
    done = ok(client.post(f"/api/reminders/{r['id']}/done"))
    assert done["snoozed_until"] is None and done["last_done"] == "2026-12-08"


def test_add_patch_delete_reminder(client, set_now):
    added = ok(client.post("/api/reminders", json={"name": "Wipe the tray", "every_days": 3, "icon": "sparkles"}))
    assert set(added) == REMINDER_KEYS
    assert (added["name"], added["every_days"], added["icon"]) == ("Wipe the tray", 3, "sparkles")
    assert added["key"] is None and added["last_done"] == "2026-12-01" and added["due"] is False
    assert ok(client.get("/api/reminders"))[-1]["id"] == added["id"]
    set_now("2026-12-04T12:00:00")
    assert by_name(client, "Wipe the tray")["due"] is True
    patched = ok(client.patch(f"/api/reminders/{added['id']}", json={"every_days": 10}))
    assert patched["every_days"] == 10 and patched["due"] is False and patched["due_in"] == 7
    remaining = ok(client.delete(f"/api/reminders/{added['id']}"))
    assert len(remaining) == 5 and "Wipe the tray" not in [r["name"] for r in remaining]
    assert [r["name"] for r in remaining] == [r["name"] for r in ok(client.get("/api/reminders"))]


def test_reminder_errors(client):
    assert client.post("/api/reminders/999/done").json() == {"detail": "Reminder not found"}
    assert client.post("/api/reminders/999/snooze").status_code == 404
    assert client.patch("/api/reminders/999", json={"every_days": 2}).status_code == 404
    assert client.delete("/api/reminders/999").status_code == 404
    bad = client.post("/api/reminders", json={"name": "x", "every_days": 0})
    assert bad.status_code == 422 and isinstance(bad.json()["detail"], str)
