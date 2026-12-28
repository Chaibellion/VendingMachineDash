# VendingDash

A dashboard for the **Vending Machine** farm bot. It shows what every farm is doing, how long a cycle
takes, resources, build/research/training progress, Auto Rally, and alerts when something stops, in
your browser, on your own PC.

It only **reads** what Vending Machine writes (its settings, logs and database). It never changes the
bot, never reads your account logins, and masks email addresses before anything leaves the bot's folder.
Everything stays on your PC unless you choose to put it online. Once a day it asks GitHub if there is a newer
version; that sends nothing about you or your farms ([how to switch it off](docs/Updating.md)).

Version 1.0.0-rc.3. What changed: [CHANGELOG.md](CHANGELOG.md).

## What you need

- A Windows PC running Vending Machine: **Windows 10, Windows 11 or Windows Server 2016 or newer**.
- About 500 MB of free disk space, growing slowly with your history.
- An internet connection during install (to fetch Node.js and the dashboard's libraries).

The installer gets everything else (Node.js 26).

## Install

**New here? Follow the [install guide](docs/Install.md)**: five simple steps from nothing to your dashboard.

In short: install Node.js (LTS) from nodejs.org, download this repo with **Code → Download ZIP**,
extract it to `C:\VendingMachineDash`, double-click **`Install.cmd`**, choose a password, and open
**http://localhost:3000**.

## Everyday use

| To... | Do this |
|---|---|
| Open the dashboard | `http://localhost:3000` on this PC (the installer tells you if it chose another port) |
| Update to a new version | Double-click **`Update.cmd`** ([docs/Updating.md](docs/Updating.md)) |
| Go back after a bad update | Double-click **`Undo-Update.cmd`** |
| Change or reset the password | Double-click **`Set-Password.cmd`** |
| Open it from your phone or anywhere | [Put your dashboard online](docs/Remote_Access.md) |
| Stop and remove it | Double-click **`Uninstall.cmd`** (keeps your data until you delete the folder) |
| See how any number is calculated | Open **How it's calculated** in the dashboard's menu |
| Understand the Farms table and filters | [docs/Farm_Table.md](docs/Farm_Table.md) |
| See which actions each farm runs | [docs/Action_Config.md](docs/Action_Config.md) |
| Understand alerts and unknown bot messages | [docs/Alerts.md](docs/Alerts.md) |
| Something's wrong | [docs/Troubleshooting.md](docs/Troubleshooting.md) |

## What it installs on your PC

- **Node.js 26** (from nodejs.org, checked against its published checksum), if you don't have it.
- Three scheduled tasks in a Task Scheduler folder called `VendingDash`: **Dashboard** (the web
  page, always running), **Shipper** (reads Vending Machine every 5 minutes) and, if you chose it,
  **Backup** (daily at 04:00).
- Everything else stays inside this folder: settings in `.env`, the database in `data\`, logs in
  `logs\`, backups in `backups\`.

## Licence

Free to use, change and share: [MIT](LICENSE).
