"""Stats numbers over a hand-computed dataset."""

from tests.conftest import ok


def brew(client, bean, method, **fields):
    return ok(client.post("/api/brews", json={"bean_id": bean["id"], "method": method, **fields}))


def test_empty_db_stats(client):
    assert ok(client.get("/api/stats")) == {
        "since": None,
        "cups": {"total": 0, "esp": 0, "fil": 0},
        "streak": {"current": 0, "longest": 0},
        "most_used": [],
        "dial_in": {"average_days": None, "beans": []},
        "roast": [],
        "notes": [],
        "roasters": [],
        "numbers": {
            "coffee_ground_g": 0,
            "median_ratio_esp": None,
            "median_ratio_fil": None,
            "avg_freezer_days": None,
            "odds_brewed_g": 0,
            "zero_resets": 0,
            "top_tag": None,
            "beans_tried": 0,
        },
    }


def build_dataset(client, set_now):
    """Three brewed beans plus one never brewed, across 12-01 to 12-06; stats are read on 12-07.

    Beans: A Onyx, light, cherry/jasmine, frozen 11-20. B Hola, medium-dark, cherry/cocoa, frozen 11-25.
    C Onyx, no roast level, no notes, shelf pack. D never brewed.
    """
    set_now("2026-12-01T09:00:00")
    a = ok(client.post("/api/beans", json={
        "name": "Alpha", "roaster": "Onyx", "roast_level": "light", "notes": ["Cherry", "Jasmine"],
        "stock": {"18": 10}, "freeze_date": "2026-11-20"}))["bean"]
    b = ok(client.post("/api/beans", json={
        "name": "Beta", "roaster": "Hola", "roast_level": "medium-dark", "notes": ["cherry", "Cocoa"],
        "stock": {"18": 10, "15": 10}, "freeze_date": "2026-11-25"}))["bean"]
    c = ok(client.post("/api/beans", json={
        "name": "Gamma", "roaster": "Onyx", "kind": "shelf", "shelf_grams": 200}))["bean"]
    ok(client.post("/api/beans", json={"name": "Delta", "roaster": "Zed", "stock": {"18": 1}}))

    set_now("2026-12-01T12:00:00")
    brew(client, a, "esp", dose=18, yield_g=36, tags=["Sour"])
    brew(client, b, "esp", dose=18, yield_g=45, tags=["Sour", "Thin"])
    set_now("2026-12-02T12:00:00")
    brew(client, a, "esp", dose=18, yield_g=40, tags=["Sour"])
    brew(client, b, "fil", dose=15, yield_g=250)
    # 12-03: no brew (gap)
    set_now("2026-12-04T12:00:00")
    brew(client, a, "esp", dose=18, yield_g=37, tags=["Balanced"], dialled=True)
    undone = brew(client, b, "esp", dose=18, yield_g=99, tags=["Bitter"])
    ok(client.post(f"/api/brews/{undone['brew']['id']}/undo"))
    set_now("2026-12-05T12:00:00")
    brew(client, b, "fil", dose=15, yield_g=225, dialled=True)
    brew(client, c, "esp", dose=18, yield_g=30, tags=["Sour"])
    set_now("2026-12-06T12:00:00")
    ok(client.post("/api/jar/items", json={"bean_id": a["id"], "grams": 30}))
    ok(client.post("/api/brews", json={"jar": True, "method": "fil", "dose": 12, "yield_g": 200}))
    ok(client.post("/api/settings/zero", json={"value": 1}))
    ok(client.post("/api/settings/zero", json={"value": 2}))
    set_now("2026-12-07T12:00:00")
    return a, b, c


def test_full_stats(client, set_now):
    a, b, c = build_dataset(client, set_now)
    stats = ok(client.get("/api/stats"))

    # Counted brews (undone 12-04 B espresso excluded), 8 cups:
    #   12-01 A esp 18/36 Sour; B esp 18/45 Sour+Thin
    #   12-02 A esp 18/40 Sour; B fil 15/250
    #   12-04 A esp 18/37 Balanced dialled
    #   12-05 B fil 15/225 dialled; C esp 18/30 Sour
    #   12-06 jar fil 12/200
    assert stats["since"] == "2026-12-01"
    assert stats["cups"] == {"total": 8, "esp": 5, "fil": 3}
    # Brew days 12-01, 12-02, 12-04, 12-05, 12-06: longest run 3 (04-06); today 12-07 has none, run ends yesterday.
    assert stats["streak"] == {"current": 3, "longest": 3}

    # Per bean (jar brew has no bean): A 3 esp; B 1 esp + 2 fil; C 1 esp. A and B tie on 3, lower id first.
    def ref(bean):
        return {
            "bean_id": bean["id"], "code": bean["code"], "name": bean["name"],
            "color": bean["color"], "image_url": None,
        }

    assert stats["most_used"] == [
        {**ref(a), "esp": 3, "fil": 0},
        {**ref(b), "esp": 1, "fil": 2},
        {**ref(c), "esp": 1, "fil": 0},
    ]
    # Dial-in: A esp first 12-01, dialled 12-04 = 3 days. B esp brewed, never dialled. B fil first 12-02,
    # dialled 12-05 = 3 days. C esp in progress. Average of the finished ones (3, 3) = 3.0. Delta not brewed.
    assert stats["dial_in"] == {
        "average_days": 3.0,
        "beans": [
            {**ref(a), "esp": 3, "fil": None},
            {**ref(b), "esp": "in_progress", "fil": 3},
            {**ref(c), "esp": "in_progress", "fil": None},
        ],
    }
    # Roast over 7 bean cups: light 3 (42.86), medium-dark 3 (42.86), unknown 1 (14.29).
    # Floors 42+42+14 = 98; the two largest remainders take the spare 2: 43, 43, 14.
    assert stats["roast"] == [
        {"level": "light", "pct": 43},
        {"level": "medium-dark", "pct": 43},
        {"level": "unknown", "pct": 14},
    ]
    assert sum(r["pct"] for r in stats["roast"]) == 100
    # Notes weighted by cups, lower-cased: cherry = A 3 + B 3 = 6; cocoa 3 (B); jasmine 3 (A). Ties by name.
    assert stats["notes"] == [
        {"note": "cherry", "cups": 6},
        {"note": "cocoa", "cups": 3},
        {"note": "jasmine", "cups": 3},
    ]
    # Roasters by cups: Onyx = A 3 + C 1 = 4 (57.14), Hola = 3 (42.86). Floors 57+42, spare 1 to Hola: 57, 43.
    assert stats["roasters"] == [{"roaster": "Onyx", "pct": 57}, {"roaster": "Hola", "pct": 43}]
    assert stats["numbers"] == {
        # doses: 5 espresso x 18 + 2 x 15 + jar 12 = 132
        "coffee_ground_g": 132,
        # esp ratios 2.0, 2.5, 2.222, 2.0556, 1.6667 -> median 2.0556
        "median_ratio_esp": 2.06,
        # fil ratios 16.667, 15.0, 16.667 -> median 16.667
        "median_ratio_fil": 16.67,
        # days from freeze_date to brew, frozen beans only: A 11, 12, 14; B 6, 7, 10 -> 60 / 6
        "avg_freezer_days": 10.0,
        "odds_brewed_g": 12,
        "zero_resets": 2,
        # Sour x4 (A twice, B, C), Thin 1, Balanced 1; the undone Bitter does not count
        "top_tag": "Sour",
        "beans_tried": 3,
    }


def test_undo_removes_brew_from_every_number(client, set_now):
    build_dataset(client, set_now)
    before = ok(client.get("/api/stats"))
    brews = ok(client.get("/api/brews"))
    jar_brew = next(x for x in brews if x["jar_id"] is not None)
    ok(client.post(f"/api/brews/{jar_brew['id']}/undo"))
    after = ok(client.get("/api/stats"))
    assert after["cups"] == {"total": 7, "esp": 5, "fil": 2}
    assert after["numbers"]["coffee_ground_g"] == 120 and after["numbers"]["odds_brewed_g"] == 0
    assert after["numbers"]["median_ratio_fil"] == 15.83  # (15.0 + 16.667) / 2
    assert before["numbers"]["odds_brewed_g"] == 12


def test_streak_current_requires_today_or_yesterday(client, set_now, make_bean):
    bean = make_bean(stock={"18": 10})
    for day in ("2026-12-01", "2026-12-02", "2026-12-03"):
        set_now(f"{day}T10:00:00")
        brew(client, bean, "esp")
    set_now("2026-12-03T20:00:00")
    assert ok(client.get("/api/stats"))["streak"] == {"current": 3, "longest": 3}
    set_now("2026-12-04T20:00:00")
    assert ok(client.get("/api/stats"))["streak"] == {"current": 3, "longest": 3}
    set_now("2026-12-05T08:00:00")
    assert ok(client.get("/api/stats"))["streak"] == {"current": 0, "longest": 3}


def test_roasters_fold_into_other_beyond_four(client, make_bean):
    # R1 5 cups, R2 4, R3 3, R4 2, R5 1; total 15. Raw 33.3, 26.7, 20, 13.3, Other 6.7.
    # Floors 33+26+20+13+6 = 98; the spare 2 go to the largest remainders (R2 and Other).
    for i, cups in enumerate([5, 4, 3, 2, 1], start=1):
        bean = make_bean(f"Bean {i}", roaster=f"R{i}", stock={"18": 10})
        for _ in range(cups):
            brew(client, bean, "esp")
    stats = ok(client.get("/api/stats"))
    assert stats["roasters"] == [
        {"roaster": "R1", "pct": 33},
        {"roaster": "R2", "pct": 27},
        {"roaster": "R3", "pct": 20},
        {"roaster": "R4", "pct": 13},
        {"roaster": "Other", "pct": 7},
    ]
    assert stats["roast"] == [{"level": "unknown", "pct": 100}]
    assert stats["numbers"]["beans_tried"] == 5


def test_most_used_and_notes_cap_at_eight(client, make_bean):
    for i in range(1, 10):
        bean = make_bean(f"Bean {i}", notes=[f"n{i}"], stock={"18": 2})
        brew(client, bean, "esp")
    stats = ok(client.get("/api/stats"))
    assert len(stats["most_used"]) == 8
    assert [n["note"] for n in stats["notes"]] == [f"n{i}" for i in range(1, 9)]
    assert len(stats["dial_in"]["beans"]) == 9
    assert stats["numbers"]["beans_tried"] == 9
