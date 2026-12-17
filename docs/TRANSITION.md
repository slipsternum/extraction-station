# From the Telegram bot to the kiosk

Extraction Station began as a Telegram bot (`legacy/`). The kiosk replaces it with an iPad web app beside the machine. This page says what changes, what carries over, and how to retire the bot.

## What maps to what

| Telegram bot | Kiosk |
|---|---|
| `/setup` equipment (grinder, machine, dripper) | Fixed: Gemilai 3007z, DF54, Hario Switch. The DF54 zero point is in Settings |
| Bean from a bag photo (LLM reads the label) | Add beans: iPad camera frames the bag, vision fills the fields, you confirm and enter bag counts |
| `/brew` with inline buttons | Tap a bag, Espresso or Filter, then a voice note or steppers on the Log screen |
| LLM next-brew tip after every brew | "Grind next time" on the Log screen; the plan shows on the next brew ("Grind 16 today, was 17") |
| Saved brews and history | Recipes per bean and method, brews in the dashboard |
| Progress cards posted to a group | Not carried over. The Stats screen shows deterministic numbers only |
| Bean archive | Hidden beans and the bean manager (All, On Home, Hidden, Empty) |
| Not in the bot | Freezer stock by bag size, codes and sections, shelf packs, odds-and-ends jars, reorder QR codes, quick mode, reminders |

## Data

The kiosk starts with an empty database. Bot data is not imported: the bot tracked beans by label, not frozen bags by code and size, so its beans cannot become kiosk stock without a recount. Add current beans through Add beans as you next open the freezer.

The bot's SQLite file stays where it is. To keep it, copy it once into the kiosk backup folder (`/opt/coffee-kiosk/backups/legacy-bot.sqlite`) before retiring the bot.

## Retiring the bot

The kiosk runs beside the bot; nothing in the kiosk stops or changes it. When the kiosk has replaced it in daily use:

1. Find its service on applepie: `systemctl list-units --type=service | grep -i -E 'extraction|coffee|brew'`.
2. Copy its database as above.
3. `sudo systemctl disable --now <service>`.
4. Revoke the bot token with @BotFather if it will not come back.

The bot's code stays in `legacy/` on the `kiosk` branch; `main` still holds the bot as it was.
