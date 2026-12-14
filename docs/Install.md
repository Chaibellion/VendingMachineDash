# Setup guide

From nothing to your dashboard in your browser, in about 10 minutes. Version 1.0.0-rc.2.

You need: a Windows 10, Windows 11 or Windows Server PC where **Vending Machine** already runs, and
an internet connection. You do **not** need Git or any programming tools.

---

## Step 1. Install Node.js

Node.js is the free program the dashboard runs on.

1. Go to **https://nodejs.org/en/download**
2. Pick the version marked **LTS** (26.x), **Windows**, **x64** (most PCs; choose **ARM64** only if your
   PC has an ARM processor), and click **Windows Installer (.msi)**.
3. Open the downloaded file and click **Next** on every screen, then **Install**, then **Finish**.
   Leave all the options as they are.

> Skipped this? The installer in step 4 offers to install Node.js for you.

## Step 2. Download the dashboard

1. Go to **https://github.com/Chaibellion/VendingMachineDash**
2. Click the green **Code** button, then **Download ZIP**.

That's the only download. (No Git program needed.)

## Step 3. Unzip it to its own folder

1. Find the ZIP in your **Downloads** folder.
2. **Right-click it → Properties**. If there's an **Unblock** box at the bottom, tick it and click
   **OK**. (This stops Windows asking about every file.)
3. **Right-click it → Extract All...** and type `C:\` as the place to extract to. Click **Extract**.
4. You now have a folder like `C:\VendingMachineDash-main`. Rename it to `C:\VendingMachineDash`
   (optional, just tidier).

**Keep this folder where it is.** The dashboard runs from it and keeps your data in it. Don't put it
on the Desktop, in Downloads, or inside Vending Machine's folder.

## Step 4. Run the installer

1. Open `C:\VendingMachineDash` and **double-click `Install.cmd`**.
2. If Windows says **"Windows protected your PC"**: click **More info**, then **Run anyway**.
3. When asked **"Do you want to allow this app to make changes to your device?"**: click **Yes**.
4. The **VendingDash Setup** window opens:

| In the window | What to do |
|---|---|
| **Vending Machine's data folder** | Already filled in. Only if it's empty: click **Browse...** and pick the `VRBot` folder (usually `C:\Users\<you>\AppData\Roaming\VRBot`) |
| **Dashboard password** | Type your password (step 5) |
| **Type it again** | The same password. It says **Passwords match** when they do |
| **Import history** | **Last 7 days** (recommended): the dashboard starts with the past week from the bot's logs. **Everything the bot still has** can take a while on a long history. **From today only** starts empty |
| **Back up the dashboard every day** | Leave it ticked (recommended) |

5. Click **Install**. The bar fills as it works (1 to 3 minutes; longer if it installs Node.js).
6. When it says **"All done"**, your browser opens the dashboard. Click **Close**.

If it stops with a red message, nothing was deleted: see [Troubleshooting.md](Troubleshooting.md).

## Step 5. Your password

You choose it in the Setup window in step 4:

- At least **8 characters**.
- Click the **eye** button next to the box to see what you typed; click it again to hide it.
- Only a scrambled form of it is saved, so nobody can read it back. **Write it down somewhere safe.**

**Forgot it, or want a new one?** Double-click **`Set-Password.cmd`**, click **Yes**, type a new one
twice and click **Save**. Tick **"Also sign out every phone and browser"** if you want everyone signed
in to have to use the new password straight away.

## Step 6. Open your dashboard

On this PC, open your web browser and go to:

### http://localhost:3000

Sign in with your password. **Bookmark it.** (If the installer said it used another number than 3000,
use that one instead.)

The first farms appear within a minute or two. With **Import history**, the older days come in first,
oldest day first, over the next few 5-minute runs; today shows once it has caught up. After that, new
data arrives every 5 minutes, all by itself, also after the PC restarts.

This address only works **on this PC**. To open the dashboard from your phone or anywhere else, see
[Remote_Access.md](Remote_Access.md).

---

## That's it

| Later, to... | Do this |
|---|---|
| Get a new version | Double-click **`Update.cmd`** ([Updating.md](Updating.md)) |
| Undo a bad update | Double-click **`Undo-Update.cmd`** |
| Change the password | Double-click **`Set-Password.cmd`** |
| Remove it | Double-click **`Uninstall.cmd`**, then delete the folder |
| Fix a problem | [Troubleshooting.md](Troubleshooting.md) |

## What the installer set up (for the curious)

| Where | What |
|---|---|
| Task Scheduler → `VendingDash` folder | **Dashboard** (always running, restarts itself within a minute if it stops), **Shipper** (reads Vending Machine every 5 minutes), **Backup** (daily at 04:00, if chosen) |
| `.env` in the folder | Your settings: port, password (scrambled), secrets, Vending Machine's folder. Only administrators can open it |
| `data\` | The dashboard's database |
| `logs\` | What each part did; look here first if something's wrong |
| `backups\` | Daily copies of the database (newest 14) and pre-update copies |

Nothing is installed in Vending Machine's folder, and nothing of Vending Machine's is changed.

### Optional settings

Open `.env` with Notepad **run as administrator** to change:

- `CYCLE_ALERTS=on`: alerts for late or slow farms.
- `RALLY_QUIET_MINUTES`, `RALLY_INFIRMARY_PCT`: when the Auto Rally alerts fire.

Then restart the PC (or in Task Scheduler: `VendingDash` → **Dashboard** → End, then Run).
