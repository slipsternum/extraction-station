"""Deterministic brew statistics."""

import json
from collections import Counter, defaultdict
from datetime import date, timedelta
from statistics import mean, median

from kiosk.db import Database
from kiosk.logic import TASTE_TAGS, local_date, num

ROAST_LEVELS = ["light", "medium", "medium-dark", "dark", "unknown"]


def percentages(counts: list[tuple[str, int]]) -> list[tuple[str, int]]:
    """Whole percentages that add up to 100 (largest remainder)."""
    total = sum(c for _, c in counts)
    if not total:
        return []
    raw = [(k, c * 100 / total) for k, c in counts]
    floors = {k: int(v) for k, v in raw}
    spare = 100 - sum(floors.values())
    for k, _ in sorted(raw, key=lambda kv: kv[1] - int(kv[1]), reverse=True)[:spare]:
        floors[k] += 1
    return [(k, floors[k]) for k, _ in counts]


def streaks(days: set[date], today: date) -> tuple[int, int]:
    longest = run = 0
    prev = None
    for d in sorted(days):
        run = run + 1 if prev and d - prev == timedelta(days=1) else 1
        longest = max(longest, run)
        prev = d
    current = 0
    cursor = today if today in days else today - timedelta(days=1)
    while cursor in days:
        current += 1
        cursor -= timedelta(days=1)
    return current, longest


def bean_ref(bean) -> dict:
    return {
        "bean_id": bean["id"],
        "code": bean["code"],
        "name": bean["name"],
        "color": bean["color"],
        "image_url": f"/images/{bean['image']}" if bean["image"] else None,
    }


async def compute(db: Database, tz, today: date) -> dict:
    brews = await db.all("SELECT * FROM brews WHERE undone_at IS NULL ORDER BY id")
    beans = {b["id"]: b for b in await db.all("SELECT * FROM beans")}
    zero_resets = (await db.one("SELECT COUNT(*) AS n FROM zero_resets"))["n"]

    by_method = Counter(b["method"] for b in brews)
    days = {local_date(b["created_at"], tz) for b in brews}
    current, longest = streaks(days, today)

    per_bean: dict[int, Counter] = defaultdict(Counter)
    for b in brews:
        if b["bean_id"] is not None:
            per_bean[b["bean_id"]][b["method"]] += 1
    ranked = sorted(per_bean.items(), key=lambda kv: (-sum(kv[1].values()), kv[0]))
    most_used = [{**bean_ref(beans[bid]), "esp": c["esp"], "fil": c["fil"]} for bid, c in ranked[:8]]

    dial_rows, dial_days = [], []
    for bid, _ in ranked:
        entry = {**bean_ref(beans[bid]), "esp": None, "fil": None}
        for method in ("esp", "fil"):
            mine = [b for b in brews if b["bean_id"] == bid and b["method"] == method]
            if not mine:
                continue
            first = local_date(mine[0]["created_at"], tz)
            done = next((b for b in mine if b["dialled_now"]), None)
            if done is None:
                entry[method] = "in_progress"
            else:
                entry[method] = (local_date(done["created_at"], tz) - first).days
                dial_days.append(entry[method])
        dial_rows.append(entry)

    bean_cups = [(beans[b["bean_id"]], b) for b in brews if b["bean_id"] is not None]
    roast_counts = Counter((bean["roast_level"] or "unknown") for bean, _ in bean_cups)
    roast = [
        {"level": level, "pct": pct}
        for level, pct in percentages([(lv, roast_counts[lv]) for lv in ROAST_LEVELS if roast_counts[lv]])
    ]

    note_cups: Counter = Counter()
    for bean, _ in bean_cups:
        for note in json.loads(bean["notes"]):
            if note.strip():
                note_cups[note.strip().lower()] += 1
    notes = [{"note": n, "cups": c} for n, c in sorted(note_cups.items(), key=lambda kv: (-kv[1], kv[0]))[:8]]

    roaster_counts = Counter((bean["roaster"] or "Unknown") for bean, _ in bean_cups)
    ordered = sorted(roaster_counts.items(), key=lambda kv: (-kv[1], kv[0]))
    if len(ordered) > 4:
        ordered = ordered[:4] + [("Other", sum(c for _, c in ordered[4:]))]
    roasters = [{"roaster": r, "pct": pct} for r, pct in percentages(ordered)]

    def ratio(method):
        values = [b["yield_g"] / b["dose"] for b in brews if b["method"] == method and b["dose"] and b["yield_g"]]
        return round(median(values), 2) if values else None

    freezer = [
        (local_date(b["created_at"], tz) - date.fromisoformat(bean["freeze_date"])).days
        for bean, b in bean_cups
        if bean["kind"] == "frozen" and bean["freeze_date"]
    ]
    tag_counts = Counter(t for b in brews for t in json.loads(b["tags"]))
    top_tag = None
    if tag_counts:
        best = max(tag_counts.values())
        top_tag = next(t for t in TASTE_TAGS + sorted(tag_counts) if tag_counts.get(t) == best)

    return {
        "since": min(days).isoformat() if days else None,
        "cups": {"total": len(brews), "esp": by_method["esp"], "fil": by_method["fil"]},
        "streak": {"current": current, "longest": longest},
        "most_used": most_used,
        "dial_in": {
            "average_days": round(mean(dial_days), 1) if dial_days else None,
            "beans": dial_rows,
        },
        "roast": roast,
        "notes": notes,
        "roasters": roasters,
        "numbers": {
            "coffee_ground_g": num(round(sum(b["dose"] or 0 for b in brews), 1)),
            "median_ratio_esp": ratio("esp"),
            "median_ratio_fil": ratio("fil"),
            "avg_freezer_days": round(mean(freezer), 1) if freezer else None,
            "odds_brewed_g": num(round(sum(b["dose"] or 0 for b in brews if b["jar_id"] is not None), 1)),
            "zero_resets": zero_resets,
            "top_tag": top_tag,
            "beans_tried": len(per_bean),
        },
    }
