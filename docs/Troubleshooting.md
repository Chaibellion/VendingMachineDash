# Troubleshooting

Something not working? Find what you see below. Nothing here deletes your data.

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
| `progress FAILED` (at the end of an ok line) | The bot was writing its database at that moment | Nothing; normal now and then |

## I forgot the password / it says "incorrect password"

Double-click **`Set-Password.cmd`** and choose a new one. (After 10 wrong tries, signing in waits 15
minutes.)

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
3. Follow the [Setup guide](Install.md) again.

This loses the dashboard's history, players and links. Nothing in Vending Machine is affected.

## Still stuck?

Open an issue on the GitHub page and attach the last lines of `logs\shipper.log` and
`logs\dashboard.log`. Check they don't contain anything you'd rather keep private first.
