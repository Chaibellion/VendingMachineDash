# Alerts and unknown bot messages

## Where things show up

| Place | What it means |
|---|---|
| **Alerts** inbox | Something the bot could not fix by itself. Read it, fix it, mark it read |
| **Activity log** (on the Alerts page) | Something the bot already dealt with, or a one-off. Good to know, nothing to do |

## Alerts worth knowing

| Alert | What to do |
|---|---|
| **No data from the bot PC for 30 minutes** | The part that reads Vending Machine stopped. See "shows no farms" in [Troubleshooting.md](Troubleshooting.md). You get one alert per outage |
| **Farm skipped, still stuck after restarts** | The bot restarted the game and MuMu and it didn't help. Open that instance yourself and look |
| **Many recoveries in 24 hours** | The bot keeps having to rescue this farm. Look at its instance. At most one alert per farm in 24 hours. Too many or too few? Change the number under **Alert settings** on the **Bot & alerts** page |
| **Login on hold** | Mend the login on Vending Machine's Accounts page. The bot's later reminders go to the activity log |
| **Disk over its limit** | An instance's disk is full. Free space with Vending Machine's own disk tools. At most one alert per farm in 24 hours |

Players see alerts only if you tick **Alerts** for them on **Players & farms**. An alert that isn't about one farm
is then visible to them too. It never names a farm or a player.

## The card "Bot messages we don't recognise"

On the **Bot & alerts** page. Only you see it, never people with a player link. Click its title to fold it.

It lists warnings from Vending Machine that the dashboard has no rule for. That usually happens after a
**bot update** changes the wording of a message. Your farms are not affected by it.

| On the card | Meaning |
|---|---|
| `<farm>`, `<name>`, `N` | Stand for any farm, character or number, so the same message is listed once |
| **Seen** | How often it came |
| **Bot** | The Vending Machine version that wrote it last |
| **Not filed** | The line names a farm the dashboard doesn't know, normally for a few minutes after a rename |

**What to do**

1. Read the message. If it tells you something useful, act on it.
2. Press **Dismiss** if you don't need it. It stays away for good, on every device.
3. Many new ones right after a bot update? Run **`Update.cmd`**: a newer dashboard may know them.
4. Still there? Open an issue on the GitHub page with the message and the bot version. Copy the message
   itself, not the "Newest" line under it, which can show your farm names.

The card starts empty and fills as messages come in. It keeps the 200 most recent ones.
