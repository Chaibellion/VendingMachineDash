# Changelog

What changed in each version of VendingDash. Each entry says if you need to do anything after
updating (for example sign in again).

## [1.0.0] - 2026-12-28

The first official release. The program is the same as 1.0.0-rc.3, and from now on **`Update.cmd`** gets new versions.
Coming from 1.0.0-rc.2? Read the 1.0.0-rc.3 part below: there is one step to do after updating.

## [1.0.0-rc.3] - 2026-12-28

One step after updating: see **Security** below. You stay signed in, and the dashboard fills in what it can for earlier visits.
The settings `DEFAULT_TIME_ZONE` and `ABORT_SPIKE_THRESHOLD` are gone; lines for them in `.env` do nothing.

### Added
- **How it's calculated** page: where every value on the dashboard comes from, in plain words.
- **Choose which pages each player sees**, for one player or for everyone. Until you tick them, player links no
  longer show Alerts.
- **System** card on Home: processor, memory, drives, graphics card and emulators right now.
- **Update available** note on Home (only for you) when a newer version is out.
- **Any number of characters per farm**, each known by its in-game ID, with alerts for new and missing ones.
- **Tribe**, **Group**, **Tab** and other new columns on Home, and a **Groups** filter in the top bar.
- Tables remember your columns, their order, sorting and widths.
- **Custom themes**, with a colour wheel and a default theme for everyone.
- **Problems** card on Action Config: actions that are on but keep failing, or that the bot skips.
- **Days per CH level** card on Progress, and a **Next level** estimate per character.
- **Bot messages we don't recognise**: warnings and errors no rule knows yet.
- Alerts for the newer Vending Machine versions (1.1), and one when no data has come in for 30 minutes.

### Changed
- The install guide is shorter and clearer, and **Put your dashboard online** now goes click by click, with pictures.
- Pages refresh themselves every minute.
- Everything that said "today" now covers the last 24 hours.
- **Uptime %** and **Success** count a visit as good when at most one action failed, or at least 75% worked.
- The admin page is now three: **Players & farms**, **Bot & alerts** and **Themes**.
- **Many recoveries** alert: 3 or more in 24 hours. You can change the number under **Bot & alerts**.
- Alerts shows the unread ones and the last 8 days; **Show older alerts** loads the rest.
- Player links show the resource columns on Home from the start.

### Fixed
- The installer and updater stop, and say what to do, when they are opened from inside the ZIP or a temporary folder.
- Visits, resources and progress are no longer mixed up between characters on the same farm.
- The 24-hour resource rate is no longer blank.
- An alert only shows as read once that is saved.
- **Bulk assign** says exactly which farms it will change.
- The dashboard also opens in a browser that blocks saved data.

### Security
- Libraries updated: 5 known problems in the previous version are fixed.
- The installer locks its folder, so only administrators can change the program or read its settings. Updating from
  1.0.0-rc.2? Run `Install.cmd` once more and choose **Repair** to lock it now.
- Player links no longer show the bot's profile names.

## [1.0.0-rc.2] - 2026-12-14

First public version.

- Dashboard: Home (every farm's status, last and average cycle, uptime, recoveries), Farms, Players
  (group farms by person, hide a player and all their farms, share a read-only link per player),
  Resources, Actions, Timing, Progress (build, research, training), Auto Rally, Alerts.
- Shipper: reads Vending Machine's farm list, logs and build/research/training every 5 minutes.
- Install, update (with automatic backup and undo), set-password and uninstall double-click files.
