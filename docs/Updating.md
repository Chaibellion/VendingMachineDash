# Updating VendingDash

## How you know there is a new version

Once a day the dashboard asks GitHub if a newer version is out. If so, **Home** shows **Update
available** with what's new. It never updates by itself. **Hide** puts the note away until the next version.
Only you see it, not people who open a player link.

It sends nothing about you or your farms. To switch it off, add `UPDATE_CHECK=off` to `.env` (Notepad, **run
as administrator**) and restart the PC.

## Update

Double-click **`Update.cmd`** and click **Yes** to the administrator question. The Setup window shows
your version, the newest one and what changed. Click **Update now**. It then:

1. Checks the download is VendingDash before changing anything.
2. Pauses VendingDash for about a minute. **Vending Machine keeps running**; the shipper catches up on
   anything it missed straight after.
3. Backs up your database, custom themes, settings, the shipper's position and the current program files to
   `backups\pre-update-<date>-from-<version>\`. The newest 3 of these are kept.
4. Replaces the program files. Your `.env`, `data\`, `logs\` and `backups\` are never touched.
5. Installs new libraries if needed, updates the database, starts everything and checks the
   dashboard answers with the new version.

Updating doesn't sign you out, unless the changelog for that version says it will.

If a new version adds a setting, the updater tells you; the default is used until you add it to `.env`.

## Go back (undo)

If something is wrong after an update, double-click **`Undo-Update.cmd`** and click **Go back**. It puts back the program
files, database, custom themes, settings and shipper position from the newest pre-update backup and starts
everything again. The dashboard's data from after the backup is replaced, and the shipper sends those
bot lines again, so nothing from the bot is lost.

## Don't update by re-downloading the ZIP

Unzipping a new download **over** the old folder mostly works, but it skips the backup, the library
install, the database check and the clean-up of removed files. And **never delete the old folder
and unzip a new one in its place**: that deletes your database, settings and backups with it.

If `Update.cmd` can't reach GitHub, see [Troubleshooting](Troubleshooting.md).
