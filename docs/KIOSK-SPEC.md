# Coffee stash kiosk: specification

A home-screen web app on a spare 11-inch iPad (landscape, about 1180x820 CSS px) beside a Gemilai 3007z and a DF54 grinder. One user. It tracks frozen single-dose bags and shelf packs, shows brew recipes, logs brews by voice or by hand, and keeps stats.

The locked design is the mock-up at https://claude.ai/artifact/QV732DbkoUazcYTjS26ZLv, saved in `design/mockup.html`. The app matches it screen for screen; where this spec and the mock-up differ, this spec wins.

Status markers: **Decided** items are built as written. **TBD** items are listed at the end.

## Stack (decided)

- Backend: Python 3.11+, FastAPI, Pydantic v2, SQLite through `aiosqlite`, Pillow for images, `segno` for QR codes, Pydantic AI (OpenAI-compatible provider) for parsing and vision, the `openai` SDK for transcription. Managed with `uv` (`pyproject.toml`, `uv.lock`).
- Frontend: one static page (`static/index.html` + `static/app.js`), plain JavaScript rendering HTML strings like the mock-up, Tailwind CSS v3 built once to `static/dist/app.css` (committed, so the Pi never builds), Lucide icons vendored in `static/vendor/lucide.min.js`, Inter vendored in `static/fonts/`. Light theme, brown `brew` accent palette from the mock-up. No other custom styling beyond the mock-up's few keyframes.
- Served by uvicorn on `127.0.0.1:8087`; Tailscale HTTPS in front (see `docs/DEPLOY.md`).

## Layout

```
kiosk/            Python package: app, db, schema, services, AI provider
static/           index.html, app.js, dist/app.css, vendor/, fonts/, manifest, icons
tests/api/        pytest API tests (demo data built in fixtures only)
tests/e2e/        Playwright (Node, preinstalled) tests at 1180x820; screenshots to docs/screenshots
scripts/          gate.sh, build_css.sh, backup.sh, predeploy_check.sh, postdeploy_check.sh, release.sh
deploy/           systemd units: kiosk.service, kiosk-backup.service, kiosk-backup.timer
legacy/           the old Telegram bot, untouched
design/           mockup.html (the locked design)
```

## Configuration (env, decided)

| Variable | Default | Meaning |
|---|---|---|
| `KIOSK_DATA_DIR` | `./.data` | Holds `kiosk.sqlite` and `images/` |
| `KIOSK_TZ` | `Asia/Singapore` | Local time for quick mode, streaks, dates |
| `KIOSK_HOST` / `KIOSK_PORT` | `127.0.0.1` / `8087` | uvicorn bind |
| `KIOSK_VERSION` | read from `VERSION` file, else `dev` | Shown by `/api/health` |
| `OPENAI_API_KEY` | empty | Enables all AI features. Empty = AI "not configured" |
| `OPENAI_BASE_URL` | empty (OpenAI) | Any OpenAI-compatible endpoint |
| `KIOSK_LLM_MODEL` | `gpt-4.1-mini` | Parsing, recipe dictation and vision |
| `KIOSK_STT_MODEL` | `gpt-4o-mini-transcribe` | Voice note transcription |
| `KIOSK_AI_TIMEOUT` | `45` | Seconds |

## Data model (SQLite, decided)

All grind numbers are stored against the DF54 **true zero** (`grind_true`). The app shows `grind_true + zero_point`. Changing the zero point moves every displayed number; stored recipes never change.

- `settings(key TEXT PK, value TEXT JSON)`: `quick_until` ("08:30"), `low_at` (2), `auto_hide_days` (7), `jar_days` (60), `zero_point` (0), `zero_set_at` (null), `bag_sizes` ({"esp":18,"fil":15}), `sections` (["A1".."A4","B1".."B4","C1".."C4"]).
- `beans`: `id` PK, `code` UNIQUE (`B07` frozen, `S01` shelf), `name`, `roaster`, `origin`, `process`, `roast_level` (light/medium/medium-dark/dark or null), `roast_date`, `freeze_date`, `notes` JSON list of strings, `color` (hex, from image or a palette), `image` (file name or null), `shop_url`, `section`, `kind` ('frozen'|'shelf'), `shelf_grams`, `hidden`, `auto_hidden`, `keep_empty`, `empty_since`, `reorder_opened_at`, `sort_order`, `usual_method` ('esp'|'fil'), `created_at`.
- `stock(bean_id, size_g, count)`, PK (bean_id, size_g). Rows for 18 and 15 stay at 0 once a size has existed (drives the amber "size run out" badge).
- `recipes(bean_id, method, grind_true, dose, yield_g, time_s, temp_c, steps JSON, pour_mode, dialled, prev_grind_true, plan_reason, updated_at)`, PK (bean_id, method). `bean_id` 0 is the odds-and-ends jar recipe.
- `brews(id, bean_id NULL, jar_id NULL, method, grind_true, dose, yield_g, time_s, temp_c, tags JSON, transcript, next_grind_true, dialled_now, bag_size, source ('quick'|'log'|'jar'), created_at, undone_at)`.
- `jars(id, number, started_at, use_by, closed_at, binned_g)`; one open jar at most. `jar_items(jar_id, bean_id, grams)`.
- `reminders(id, key, name, icon, every_days, last_done, snoozed_until, sort_order)`. Seeded once on an empty DB with the five defaults below; that is configuration, not demo data.
- `zero_resets(id, value, at)`.

Production starts with an empty DB: no beans, no brews. Demo data exists only in test fixtures.

## Defaults chosen (decided)

| Item | Default |
|---|---|
| Quick mode | before 08:30 local |
| Running low | 2 bags or fewer (frozen beans only) |
| Auto-hide empty bags | after 7 days empty, unless kept or a reorder QR was opened since it emptied |
| Jar use-by | 60 days from the jar's start; amber within 7 days |
| Bag sizes | espresso 18 g, filter 15 g |
| Freezer sections | A1-A4, B1-B4, C1-C4; a new bean takes the first section no bean with bags left uses, else the one with fewest beans |
| Codes | frozen `B01`, `B02`... (next after the highest ever used); shelf `S01`... |
| New espresso recipe | grind 15, 18 g in, 36 g out, 28 s, 93 °C, not dialled in |
| New filter recipe (Hario Switch) | grind 60, 15 g, 250 g water, 94 °C, steps: 0:00 close + bloom to 50 g; 0:45 to 140 g; 1:15 to 250 g; 1:45 open, Drain; 2:45 Done. Not dialled in |
| Reminders | Backflush every 7 d, Clean the grinder 21 d, Clean the shower screen 14 d, Descale the boiler 60 d, Change the water filter 60 d; first due counts from install day |
| Taste tags | Sour, Bitter, Thin, Balanced, Sweet, Syrupy |
| Bean colours | taken from the bag photo's dominant colour; without a photo, from a fixed palette by code |

## API contract (decided)

JSON over `/api`. Errors are `{"detail": "..."}` with a 4xx code. Every write returns the updated object(s) so the client re-renders without a second fetch.

- `GET /api/health` → `{status:"ok", version, busy:false, busy_reason:null, db:"ok", ai:{configured:bool, stt:bool, llm:bool}}`
- `GET /api/state` → everything Home needs in one call: `{now, quick_mode:bool, settings, beans:[Bean], jar:Jar|null, reminders_due:[Reminder], low_count, total_bags}`
- `Bean` = `{id, code, name, roaster, origin, process, roast_level, roast_date, freeze_date, notes[], color, image_url, shop_url, section, kind, shelf_grams, stock:{"18":n,"15":n}, total_bags, size_out:'esp'|'fil'|null, low, empty, empty_days, hidden, auto_hidden, keep_empty, sort_order, usual_method, recipes:{esp:Recipe, fil:Recipe}}`
- `Recipe` = `{method, grind, grind_true, dose, yield_g, time_s, temp_c, steps:[{at, total|null, valve:'close'|'open'|null, label}], pour_mode:'total'|'add', dialled, prev_grind, plan_reason}` (grind values are display values; writes accept display values and store true values)
- Beans: `POST /api/beans` (create: fields + `kind` + `stock` or `shelf_grams` + optional `image_token`) → `{bean, write_code, section}`; `PATCH /api/beans/{id}` (any editable field, `hidden`, `keep_empty`); `POST /api/beans/order` `{ids:[...]}`; `GET /api/beans?filter=all|home|hidden|empty`; `POST /api/beans/{id}/reorder-opened`; `GET /api/beans/{id}/qr.svg`; `GET /api/beans/by-code/{code}`.
- Recipes: `PUT /api/beans/{id}/recipes/{method}` (full recipe; clears `prev_grind`); jar recipe at `bean_id` `jar`.
- Brews: `POST /api/brews` `{bean_id|jar:true, method, grind, dose, yield_g, time_s, temp_c, tags[], transcript, next_grind, dialled, source}` → `{brew, bean|jar, message}`. Takes one bag: the recipe's dose size if any are left, else the nearest size; shelf beans lose `dose` grams; the jar loses `dose` grams oldest first. When `next_grind` differs from `grind`, the recipe's grind becomes `next_grind`, `prev_grind` the used grind, `plan_reason` built from the tags ("Sour last time, going finer"). `dialled:true` sets the recipe's dialled flag. `POST /api/brews/{id}/undo` restores stock and the recipe.
- Quick: `POST /api/brews` with `source:"quick"` and only `bean_id` + `method` uses the current recipe.
- Freezer: `POST /api/beans/{id}/freeze` `{grams, n18, n15, leftovers_to_jar}` → shelf bean becomes frozen with the next `B` code and a section; leftovers go to the open jar (opening one if none).
- Jar: `GET /api/jar`, `POST /api/jar/items` `{bean_id, grams}`, `POST /api/jar/new` (bins the open jar, starts the next number).
- Settings: `GET/PATCH /api/settings`; `POST /api/settings/zero` `{value}`.
- Reminders: `GET /api/reminders`, `POST /api/reminders` (add), `PATCH /api/reminders/{id}`, `POST /api/reminders/{id}/done`, `POST /api/reminders/{id}/snooze` (until tomorrow), `DELETE /api/reminders/{id}`.
- Stats: `GET /api/stats` → deterministic numbers only (list below).
- Images: `POST /api/images` (multipart photo) → `{token, url, color}`; frames the bag (AI box if configured, else a centre crop to 4:5), resizes to 600 px tall, saves JPEG. `GET /images/{name}`.
- AI (each returns 503 `{"detail":"AI not configured"}` when no key): `POST /api/ai/transcribe` (audio) → `{text}`; `POST /api/ai/parse-brew` `{text, method, current}` → `{grind, yield_g, time_s, dose, tags[], next_grind, dialled}` (missing fields null); `POST /api/ai/parse-recipe` `{text}` → `{steps, dose, yield_g, grind, temp_c}`; `POST /api/ai/read-bag` (image token) → bean fields + `box`; `POST /api/ai/read-code` (image) → `{code}`; `POST /api/ai/parse-jar` `{text}` → `{bean_code|bean_name, grams}`. `GET /api/ai/status`.

## Screens (decided)

All screens are full-screen dialogs over Home. Main buttons are about 112 px tall (`h-28`), icon buttons 80 px (`h-20 w-20`). Nothing scrolls at 1180x820 except the Settings and Stats pages, which the mock-up also lets scroll. No layout moves when state changes: badges, chips and headers keep fixed heights.

1. **Home.** Header (fixed 80 px): greeting and bag total; Reorder pill; Quick mode pill; Scan, Add, Stats, Settings as labelled 80 px icon buttons. Grid 4 per row: due reminder tiles (Done / Tomorrow), bean cards (bag photo or the drawn bag in the bean's colour; name; flavour chips on one line; one count badge = total bags, red when low, "Fresh" for shelf; amber alert badge only when a recipe's bag size has run out; status pill bottom-left of the image: "Dialling in" with method icons, or "Empty"), then the odds jar tile. Empty DB: a single "Add your first beans" tile.
2. **Pick.** Bean head (image, name, chips, stock tiles: espresso bags x 18 g, filter bags x 15 g, freezer section + code; shelf: grams). Two big buttons Espresso / Filter with grind chip, dialling chip, "No 15 g bags" chip. Shelf beans add "Move to freezer".
3. **Recipe.** Bean image first, then tiles: espresso grind, dose, out, time, temp; filter grind, dose, water, temp plus the Hario Switch vertical timeline (time, big scale total, valve chip, stage label, "+N g"). "Take an 18 g bag" box (amber when the size is out). Primary "Pull the shot" / "Brew". Edit opens the recipe editor.
4. **Log.** No timer, no stars, no text boxes. Big mic: records one voice note, uploads it, shows the transcript, fills fields (highlighted), the user confirms. Taste tags. Steppers for grind, out/water, time (filter shown as m:ss), grind next time (amber when it differs). Each number: plus/minus, press-and-drag ruler that pops up, tap to type (times accept `1:45`). "Dialled in" toggle. Save takes one bag off. Mic shows "Voice not configured" when there is no key; manual entry works.
5. **Quick mode** (before the cutoff, or toggled): Home shows each bean's usual method and grind; Pick shows the usual recipe, big "Used one" with Undo toast, small buttons for the other method, "With a note" and "Full".
6. **Dialling in** per method, both at once possible: planned grind banner "Grind 16 today (was 17). Sour last time, going finer"; Dialled-in tick on the log.
7. **Recipe editor.** Espresso: five steppers. Filter: step list + selected-step editor (time, scale total or water added, valve close/open/no change, stage label), add/remove step, toggle Scale total vs Water added. Mic "Dictate recipe" uses the AI parser.
8. **Add beans.** Camera (getUserMedia, rear camera) with a frame guide; capture uploads the photo, which is framed and becomes the bag image. Vision fills name, roaster, origin, process, roast date, notes when configured. The user confirms fields (on-screen keyboard is the one place text entry is allowed: bean details) and enters bag counts by size with steppers (or grams for a shelf pack), optional Shopee link. On save the app shows "Write B11 on each bag, section C1".
9. **Scan.** Camera; vision reads the handwritten code and opens that bean. Without AI, a code keypad (B/S + digits) opens it.
10. **Reorder.** Shown when any bean is low. Toggle greys the other header buttons and non-low beans and shows a QR of the Shopee link on low beans (a "No link" note when missing). Opening a QR records `reorder_opened_at`. The header never changes size.
11. **Move to freezer.** From a shelf bean: grams in the pack, how many 18 g and 15 g bags, leftover grams one tap into the odds jar, shows the new code and section.
12. **Odds and ends.** Numbered jars, one open; use-by date, amber within 7 days; contents drawn as coloured layers; add leftovers by bean + grams or by voice; brew espresso or filter from it; "Bin the rest and start Jar N".
13. **Arrange.** Press and hold a card lifts it, it follows the finger, others slide (FLIP); eye-off hides; Done. Hidden beans screen with Show again.
14. **Settings.** Quick mode time, running low N, auto-hide after N days, jar use-by days, DF54 zero point screen, bean manager link, reminders with their own cadence (Done, edit cadence, add, remove).
15. **Stats.** Tabs Stats / Beans. Stats: total, espresso, filter cups; day streak (current, longest); most used beans split by method; days to dial in per bean and method; roast split; favourite notes; roasters; by the numbers: coffee ground, median espresso ratio, median filter ratio, average time in the freezer, odds brewed, zero resets, most used feedback, beans tried. No cups by weekday. No generated captions. Beans tab: manager with All / On Home / Hidden / Empty, On Home and Keep empty toggles.

## Stats definitions (decided)

- Cups: brews not undone. Streak: consecutive local days with a brew, ending today or yesterday.
- Days to dial in: days from the first brew of that bean and method to the brew that set dialled; "In progress" when brewed but not dialled.
- Roast split: share of cups by bean `roast_level`; beans with none count as "Unknown".
- Favourite notes: note words across brewed beans weighted by cups. Roasters: share of cups.
- Coffee ground: sum of brew doses. Ratios: median `yield/dose` per method. Freezer time: mean days from `freeze_date` to the brew, frozen beans only. Odds brewed: grams brewed from jars. Zero resets: count. Most used feedback: commonest tag. Beans tried: beans with at least one brew.

## TBD

- Shopee links are entered by hand; no price or stock lookup.
- Voice notes are recorded and uploaded; there is no wake word or hands-free start.
