# Install guide

This puts the dashboard on your PC. It takes about 10 minutes, and you don't need to know anything technical.
Do the steps in order. Version 1.0.0-rc.3.

**Before you start**

- Use the PC (or server) where **Vending Machine** runs, and open Vending Machine there at least once.
- That PC needs Windows 10, Windows 11 or Windows Server 2016 or newer, and an internet connection.
- The dashboard only updates while that PC is on and awake.

| Step | What you do |
|---|---|
| [1](#step-1-install-nodejs) | Install Node.js |
| [2](#step-2-download-the-dashboard) | Download the dashboard |
| [3](#step-3-extract-the-zip) | Extract the ZIP |
| [4](#step-4-run-the-installer) | Run the installer and choose a password |
| [5](#step-5-open-your-dashboard) | Open your dashboard |

---

## Step 1. Install Node.js

Node.js is a free program that the dashboard runs on.

1. Go to **https://nodejs.org/en/download**
2. **Scroll past the box with code in it.** That part is for programmers.
3. Find the line that starts with **Or get a prebuilt Node.js**. It should say **Windows** and **x64**, which is right for
   almost every PC.
4. Click the green **Windows Installer (.msi)** button.
5. Open the file you downloaded. Click **Next** until you can click **Install**, then **Finish**. Don't change any options.

## Step 2. Download the dashboard

1. Go to **https://github.com/Chaibellion/VendingMachineDash**
2. Click the green **Code** button, then **Download ZIP**.

## Step 3. Extract the ZIP

> **Don't skip this step.** Double-clicking a ZIP only lets you look inside it. If you install from in there, Windows
> can delete your dashboard later.

1. Open your **Downloads** folder.
2. **Right-click** the ZIP and choose **Properties**. If you see an **Unblock** box at the bottom, tick it. Click **OK**.
3. **Right-click** the ZIP again and choose **Extract All...**
4. Delete what's in the box, type `C:\` and click **Extract**. If Windows asks for permission, click **Continue**.
5. Open **This PC**, then your **C:** drive. You'll see a folder called **VendingMachineDash-main**.
6. Right-click that folder, choose **Rename**, and call it **VendingMachineDash**.

This folder is the dashboard's home, and your history is saved in it. Don't move it or delete it.

## Step 4. Run the installer

1. Open the **VendingMachineDash** folder on your **C:** drive.
2. Double-click **Install.cmd**. Windows may show it as just **Install**.
3. Windows may ask you about it:

   | Windows says | Click |
   |---|---|
   | **Windows protected your PC** | **More info**, then **Run anyway** |
   | **Do you want to allow this app to make changes to your device?** It may say Windows PowerShell. That's the installer | **Yes** |

4. The **VendingDash Setup** window opens. Fill it in:

   | In the window | What to do |
   |---|---|
   | **Vending Machine's data folder** | Leave it. It's filled in for you. (Empty? See [below](#the-data-folder-box-is-empty)) |
   | **Dashboard password** | Make up a password with at least 8 characters. Click the eye to see what you typed |
   | **Type it again** | Type the same password |
   | **Import history** | Leave it on **Last 7 days** |
   | **Back up the dashboard every day** | Leave it ticked |

5. **Write your password down.** Nobody can look it up for you later, but you can always set a new one.
6. Click **Install** and wait 1 to 3 minutes.
7. When it says **All done**, your browser opens the dashboard. Click **Close** in the Setup window.

**Red message instead?** Nothing was deleted. See [Troubleshooting](Troubleshooting.md).

### The data folder box is empty

1. Close the Setup window. Open Vending Machine once, then double-click **Install.cmd** again.
2. Still empty? Press the **Windows key + R**, type `%AppData%\VRBot` and press **Enter**. A folder opens.
3. Click in the address bar at the top of that folder, and copy what it says.
4. Paste it into the empty box in the Setup window.

## Step 5. Open your dashboard

1. On the same PC, open your web browser and go to **http://localhost:3000**
2. Sign in with the password you just chose.
3. Bookmark the page.

If the installer opened an address with another number than 3000, use that one.

**Your farms appear within a few minutes.** Older days come in first, so today's information can take a little longer.
After that it updates every 5 minutes by itself, also after a restart.

**This address only works on this PC.** It won't open on your phone, or for anyone you send it to. For that, follow
[Put your dashboard online](Remote_Access.md).

---

## Later on

Everything is in your **VendingMachineDash** folder. Double-click the one you need:

| I want to... | Double-click |
|---|---|
| Get a new version | **Update.cmd** ([more](Updating.md)) |
| Go back after a bad update | **Undo-Update.cmd** |
| Set a new password | **Set-Password.cmd** |
| Repair it | **Install.cmd**, then **Repair**. You keep your history and password |
| Remove it | **Uninstall.cmd** (type `y` and press **Enter**), then delete the folder. Deleting the folder deletes your history |

**Don't download and install it again to fix or update it.** A second copy in another folder starts with no history.

Something wrong? See [Troubleshooting](Troubleshooting.md).

---

## For the curious

You don't need any of this to use the dashboard.

**What the installer sets up**

| Where | What |
|---|---|
| Task Scheduler, in the `VendingDash` folder | **Dashboard** (always running), **Shipper** (reads Vending Machine every 5 minutes) and **Backup** (daily at 04:00, if you chose it) |
| `.env` | Your settings. Only administrators can open it |
| `data\` | The dashboard's database |
| `logs\` | What each part did. Look here first if something's wrong |
| `backups\` | Daily copies of the database (newest 14) and copies made before each update |

Nothing is put in Vending Machine's folder, and nothing of Vending Machine's is changed.

**The folder is locked.** Any program can read a folder on `C:\`, but only administrators can change what's in this one.
That matters because Windows runs these files with full rights. `.env` and `backups\` are closed to everyone else.

**Optional settings.** Open `.env` with Notepad, **run as administrator**, then restart the PC:

- `CYCLE_ALERTS=on`: alerts for late or slow farms.
- `RALLY_QUIET_MINUTES`, `RALLY_INFIRMARY_PCT`: when the Auto Rally alerts fire.
