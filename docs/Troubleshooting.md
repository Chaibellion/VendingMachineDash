# Troubleshooting

Something not working? Find what you see below. Nothing here deletes your data, except **Start completely over**.

**Where the clues are:** the `logs` folder inside `C:\VendingMachineDash`. The Setup window's
**Open logs** button opens it.

---

## The dashboard page won't open

1. Wait one minute and refresh: the dashboard restarts itself within a minute if it ever stops.
2. Open **http://localhost:3000/health**.
   - It shows `{"ok":true,...}`: the dashboard runs. Check you're using the right address (the same
     number after `localhost:`), and that you're on the PC where it's installed.
   - It doesn't load: double-click **`Install.cmd`** and click **Repair**. Your data and password are
     kept.
3. Still not working? Open `logs\dashboard.log` with Notepad and look at the last lines.

## It opens, but shows no farms

1. Right after installing, wait 2 or 3 minutes.
2. Open `logs\shipper.log` with Notepad and look at the **last line**:

| The last line says | It means | Fix |
|---|---|---|
| `ok: 24 farms (20 on), 1234 lines sent` | All fine | Refresh the dashboard |
| `FAILED: ... settings.json` | It's looking in the wrong Vending Machine folder | `Uninstall.cmd`, delete the `.env` file, then `Install.cmd` and pick the right folder |
| `FAILED: ... answered 401` | The shipper's key doesn't match | Run `Install.cmd` → **Repair** |
| `FAILED: ... fetch failed` | The dashboard wasn't running at that moment | Usually fixes itself within 5 minutes |
| `FAILED: ... shipper-state.json is damaged` | The shipper lost its place in the bot's log, for example after a power cut | Set `SHIPPER_HISTORY_DAYS=0` in `.env`, then delete that one file (the line says where it is). Today's visits so far may count twice; without that setting, the last 7 days' would |
| `INGEST_TOKEN missing from .env` (a few lines from the end) | The settings file is gone | See [the next part](#it-opens-but-the-information-is-old) |
| `progress FAILED` (at the end of an ok line) | The bot was writing its database at that moment | Nothing; normal now and then |

## It opens, but the information is old

You may also see the alert **No data from the bot PC**, which means nothing has come in for 30 minutes
([more about alerts](Alerts.md)).

1. Is Vending Machine running? If not, start it.
2. Was the PC off or asleep? Wait 10 minutes and refresh the page.
3. Still old? Double-click **`Install.cmd`** in your `C:\VendingMachineDash` folder.
   - **It says Repair:** click it. Your history and password are kept.
   - **It asks for a new password:** your settings file is gone. Choose a new password and click **Install**. Your history
     is still in the folder.
   - **It says it's in a temporary folder:** see [below](#cant-run-from-inside-the-zip-or-in-a-temporary-folder).
4. Still old after 10 minutes? The end of `logs\shipper.log` says why. Compare it with the table above.

## I forgot the password / it says "incorrect password"

Double-click **`Set-Password.cmd`** and choose a new one. (After 10 wrong tries, signing in waits 15
minutes.)

## "Can't run from inside the ZIP" or "in a temporary folder"

Windows empties temporary folders by itself, so the dashboard would lose its settings and data there.

- **New install:** right-click the ZIP → **Extract All...** → `C:\`, then double-click `Install.cmd` in the new folder.
- **It already ran from there:** follow the steps in the message. They move it to `C:\` with your data. If it asks for
  a password again, the old settings were already gone: choose a new one.
- **The old folder has no `Install.cmd` or `Uninstall.cmd` any more:** Windows has already started emptying it. Don't delete
  anything yet.
  1. Download the ZIP again and extract it to `C:\`, as in the [install guide](Install.md#step-3-extract-the-zip).
  2. Double-click **`Uninstall.cmd`** in the **new** folder. Type `y` and press **Enter**. It stops the old copy too.
  3. Press the **Windows key + R**, type `%TEMP%` and press **Enter**. Find the folder with `VendingMachineDash` in its name
     and open it until you see a folder called `data`.
  4. Copy that `data` folder into the new folder. It holds your history.
  5. Double-click **`Install.cmd`** in the new folder and choose a password.

## Double-clicking a .cmd file does nothing

- Windows may have blocked the downloaded files. Right-click the ZIP you downloaded → **Properties** →
  tick **Unblock** → **OK**, then unzip it again **over** the same folder (your data isn't in the ZIP,
  so it's safe).
- Or right-click the .cmd file → **Run as administrator**.

## "Windows protected your PC"

That's Windows being careful with downloaded files. Click **More info** → **Run anyway**.

## Update says it can't check GitHub

Your network may block GitHub. Download the newest version in your browser (the repo's **Releases**
page), unzip it **over** your existing folder (never delete the folder first), then run
`Install.cmd` → **Repair**.

## An update went wrong

Double-click **`Undo-Update.cmd`** and click **Go back**. It restores the version and data from just
before the update.

## Start completely over

1. Double-click **`Uninstall.cmd`** (stops it and removes its scheduled tasks).
2. Delete the `C:\VendingMachineDash` folder.
3. Follow the [install guide](Install.md) again.

This loses the dashboard's history, players and links. Nothing in Vending Machine is affected.

## Still stuck?

Open an issue on the GitHub page and attach the last lines of `logs\shipper.log` and
`logs\dashboard.log`. Check they don't contain anything you'd rather keep private first.
