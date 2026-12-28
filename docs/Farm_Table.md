# The Farms table: groups, tabs, players and tribes

## Show or hide a column

On **Home**, click **⋯** at the top right of the Farms table and tick what you want to see. Drag a
row in that list to move a column. Click a column's title to sort by it; click again to reverse.

**Progress** has the same **⋯** list, one for each of its three tables.

## Make a column wider or narrower

1. Point at the right edge of the column's title. A thin line shows.
2. Hold the mouse button and drag left or right. On a phone, drag the line with your finger.
3. Let go.

- **Undo one column:** double-click the same edge.
- **Changed your mind while dragging:** press **Esc**.

This also works on **Farm resources**, **Tax summary**, **Farm timings** and the **Alerts** log.

## Your settings are remembered

The dashboard remembers your columns, their order, the sorting and the widths in **this browser**.
Another computer, phone or browser has its own settings, and nobody else sees yours. Clearing the
browser's data for the dashboard clears them too.

**Back to normal:**

- **Home** and **Progress**: click **⋯**, then **Reset columns**.
- **The other tables**: click **Reset widths** under the table, on the right. It only shows after you change a width.

## What the columns mean

The main ones. **How it's calculated** in the dashboard's menu explains every column.

| Column | Where it comes from |
|---|---|
| **Group** | The farm's group in Vending Machine. Change it there; the dashboard follows within about 5 minutes |
| **Tab** | The Vending Machine tab that runs the farm |
| **Tribe** | What the bot last read in the game. Click a tag to correct it |
| **Status** | **Running**: the bot is on the farm right now. **Idle**: waiting for its next turn. **Slow**: 2 of its last 5 visits took far longer than usual for this farm. **Late**: no sign of life for twice its usual wait |
| **Visit length** | How long the bot usually spends on the farm, from starting its emulator to closing it (last 7 days) |
| **Last visit**, **vs usual** | The newest visit, and how much longer or shorter than usual it was |
| **Recoveries** | How often the bot had to rescue the farm in the last 24 hours |

**Players** are different: you make those in the dashboard, on the **Players & farms** page, to share a
person's farms with them. A player's farms can be in any group or tab.

## Uptime % and Success 12h / 24h

A quick check of whether a farm is doing fine. The bot *visits* each farm again and again, and each
visit either went OK or didn't.

- **OK**: at most one action failed, or at least 75% of the visit's actions worked. Skipped actions
  (nothing to do, not enough troops) don't count.
- **Not OK**: more than that failed, or the bot gave up on the visit. For example, the farm was stuck, its
  IGG ID wasn't found, or someone was playing it on another device.
- **Not counted**: a visit still running, and one cut short because the bot was stopped or restarted.

| Column | What it shows |
|---|---|
| **Uptime %** | The share of the last 24 hours' visits that went OK. Red under 70%. **—** means no visit counted in that time |
| **Success 12h**, **Success 24h** | How many visits went OK in the last 12 or 24 hours |

If a farm stays low, open **Alerts** to see what went wrong.

## A "?" in front of a character

Some farms play two or more characters. Now and then the bot mixes them up, and it isn't certain which one it
played.

- **What you see:** a **?** in front of the character names.
- **What it means:** both count as visited. The resources, CH, tribe and progress from that visit are left out,
  so you see the numbers from an earlier visit.
- **What to do:** nothing. It goes away after a visit where it is clear.
- **It stays for days?** Look at the character names in Vending Machine: two that look almost the same are
  easily misread. A clearer name in the game helps.

## Which characters does a farm have?

Open **Bot & alerts** and look under **Characters**. It lists every character with its game ID, when the bot last read the
ID, and when it last played. You can search by farm, name or ID. The dashboard goes by the game ID, so a misread
name does no harm. There is nothing to fill in.

## Tribe: "No tribe" or a dash?

- **No tribe**: the game said this character isn't in a tribe.
- **—**: the bot hasn't read it yet, for example because the farm is switched off.

## Filters

**Tabs**, **Groups**, **Players** and **Farms** at the top narrow the pages. Ticking two groups shows
both; ticking a group and a tab shows only farms in both. **No group** shows farms without one. If you
don't see **Groups**, no farm has a group in Vending Machine yet.

## What player links see

You choose the pages: on **Players & farms**, click **Edit** next to a player, or next to **Default** for
everyone you haven't edited. Home is always on; Alerts and the System card are off until you tick them. When
Alerts or Auto Rally is off, its card leaves Home too; the resource columns in the farm table stay, and
are on for players from the start. Changes show when the player next opens or refreshes the link.

People using a player link see only their own farms. They don't see groups, tabs or the
list of characters.
