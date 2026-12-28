'use strict';

// Classifies the message part of a Vending Machine log entry into a typed event.
// Pure: no database, no state. The processor (index.js) decides what each event
// changes in the dashboard's tables.
//
// Farm names are captured as written; farmResolver.js checks them against the known
// farms. "<Farm>/<c>" is a farm plus the slot of the character it is about: 0, 1, 2, …
// (server/characterStore.js knows which character is in it).
//
// Two log generations are understood:
//   0.9.x  "Instance 5: farming Cowboy Frog"            "Instance 5: turn done"
//   1.0.x  "Cowboy Frog: farming starts on instance 5"  "Cowboy Frog: Instance 5: turn done"
// 1.0.x also prefixes most emulator lines with the farm name ("Cowboy Frog: Launching …").

// Optional "<Farm>: " or "<Farm>/<c>: " in front of a line (1.0.x).
const FARM = '(?:(.+?)(?:\\/\\d+)?: )?';
const rx = (body) => new RegExp(`^${FARM}${body}$`);
const farmOrNull = (m) => m[1] || null;
const deviceIdOrNull = (text) => (/^[0-9a-f-]{36}$/i.test(text) ? text : null);
const MB_PER = { KB: 1 / 1024, MB: 1, GB: 1024 };

const RULES = [
  { type: 'appStart', re: /^VendingMachine (\S+) starting$/, map: (m) => ({ version: m[1] }) },
  { type: 'appStop', re: /^Application is shutting down/, map: () => ({}) },
  { type: 'botStop', re: /^The bot stops: (.+)$/, map: (m) => ({ reason: m[1].trim() }) },
  {
    type: 'schedulerStart',
    // Newer bots add the split per tab: "…at a time: Main 8 for 155 farm(s), Multi ID's 4 for
    // 9 farm(s)" ("farm(s)" counts instances). Older lines have no tabs part.
    re: /^Scheduler starts with (\d+) instance\(s\) at a time(?:: (.+))?/,
    map: (m) => {
      const ev = { workers: Number(m[1]) };
      if (m[2]) {
        const tabs = [...m[2].matchAll(/(?:^|, )(.+?) (\d+) for (\d+) farm\(s\)(?=, |$)/g)].map((t) => ({
          tab: t[1],
          workers: Number(t[2]),
          instances: Number(t[3]),
        }));
        if (tabs.length) ev.tabs = tabs;
      }
      return ev;
    },
  },

  // A turn = one visit to one farm: launch → routine(s) → shutdown.
  {
    type: 'turnStart',
    re: /^(.+?): farming starts on instance (\d+)$/,
    map: (m) => ({ farm: m[1], instance: Number(m[2]) }),
  },
  {
    type: 'turnStart',
    re: /^Instance (\d+): farming (.+)$/,
    map: (m) => ({ farm: m[2], instance: Number(m[1]) }),
  },
  {
    type: 'turnDone',
    re: rx('Instance (\\d+): turn done'),
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2]) }),
  },
  {
    type: 'turnFailed',
    re: new RegExp(`^${FARM}Turn on instance (\\d+) failed`),
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2]) }),
  },
  {
    type: 'turnSkipped',
    re: /^(.+?)(?:\/\d+)?: still stuck after (.+?); skipped this turn$/,
    map: (m) => ({ farm: m[1], detail: m[2] }),
  },

  {
    type: 'routineStart',
    re: /^(.+?)\/(\d+): routine starts\b/,
    map: (m) => ({ farm: m[1], character: Number(m[2]) }),
  },
  {
    type: 'routineDone',
    re: /^(.+?)\/(\d+): routine done in ([\d.]+) min, (\d+) of (\d+) actions failed$/,
    map: (m) => ({
      farm: m[1],
      character: Number(m[2]),
      minutes: Number(m[3]),
      failed: Number(m[4]),
      total: Number(m[5]),
    }),
  },
  {
    type: 'actionResult',
    re: /^(.+?)\/(\d+): ([\w-]+) "(Success|Skipped|Failed)"(?: — (.*))?$/,
    map: (m) => ({
      farm: m[1],
      character: Number(m[2]),
      action: m[3],
      result: m[4],
      detail: (m[5] || '').trim(),
    }),
  },
  // 1.0.x: "<Farm>/0: not due yet: mail (in 15 h 56 min), gifts (in 15 h 57 min)"
  {
    type: 'actionNotDue',
    re: /^(.+?)\/(\d+): not due yet: (.+)$/,
    map: (m) => ({
      farm: m[1],
      character: Number(m[2]),
      actions: [...m[3].matchAll(/([\w-]+) \(in /g)].map((a) => a[1]),
    }),
  },
  // 0.9.x: "<Farm>/0: tech not due yet, next in 4 h 0 min"
  {
    type: 'actionNotDue',
    re: /^(.+?)\/(\d+): ([\w-]+) not due yet\b/,
    map: (m) => ({ farm: m[1], character: Number(m[2]), actions: [m[3]] }),
  },
  {
    type: 'resources',
    re: /^(.+?)\/(\d+) resources: Food (\d+) Wood (\d+) Stone (\d+) Gold (\d+)$/,
    map: (m) => ({
      farm: m[1],
      character: Number(m[2]),
      food: Number(m[3]),
      wood: Number(m[4]),
      stone: Number(m[5]),
      gold: Number(m[6]),
    }),
  },

  {
    type: 'stuck',
    re: /^(.+?)(?:\/\d+)?: stuck \((.*)\); recovering: (.+)$/,
    map: (m) => ({ farm: m[1], cause: m[2], recovery: m[3] }),
  },
  {
    type: 'characterRead',
    re: /^(.+?)\/(\d+): in-game ID (\d+) \((.*)\)$/,
    map: (m) => ({ farm: m[1], character: Number(m[2]), gameId: m[3], name: m[4].trim() || null }),
  },
  // Seen on opening one of the game's tribe screens.
  {
    type: 'noTribe',
    re: /^(.+?)\/(\d+): The character on \S+ is in no tribe\b/,
    map: (m) => ({ farm: m[1], character: Number(m[2]) }),
  },
  {
    type: 'starredCount',
    re: /^(.+?): Starred characters on Manage Characters: .*\(the game counts (\d+)\)$/,
    map: (m) => ({ farm: m[1], count: Number(m[2]) }),
  },
  {
    type: 'accountCheck',
    re: /^(.+?)(?:\/\d+)?: IGG ID logged in now (\d+), wanted (\d+)$/,
    map: (m) => ({ farm: m[1], now: m[2], wanted: m[3] }),
  },
  {
    type: 'accountUnreadable',
    re: /^(.+?)(?:\/\d+)?: the IGG ID logged in now couldn't be read/,
    map: (m) => ({ farm: m[1] }),
  },
  {
    type: 'otherDevice',
    re: /^(.+?)(?:\/\d+)?: The account on \S+ was logged in on another device/,
    map: (m) => ({ farm: m[1] }),
  },

  // Bot 1.1: each turn says which device ID, account and game version it runs with.
  {
    type: 'deviceInfo',
    re: /^(.+?): game device ID (\S+), IGG ID \S+, game (\S+) on instance (\d+); last logout by the game: (.+)$/,
    map: (m) => ({
      farm: m[1],
      deviceId: deviceIdOrNull(m[2]),
      gameVersion: /^\d/.test(m[3]) ? m[3] : null,
      instance: Number(m[4]),
      lastLogout: m[5] === 'none' ? null : m[5],
    }),
  },
  // "instance 26 and instance 25 use the same game device ID <id>": the first one is on now.
  {
    type: 'deviceShared',
    re: rx('instance (\\d+) and instance (\\d+) use the same game device ID ([0-9a-f-]{36})\\b.*'),
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2]), other: Number(m[3]), deviceId: m[4] }),
  },
  {
    type: 'deviceNew',
    re: rx('instance (\\d+) has a new device ID\\b.*'),
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2]) }),
  },

  // Bot 1.1: the PC at bot start, and disk space won back from an instance.
  { type: 'pcSummary', re: /^This PC: (.+)$/, map: (m) => ({ summary: m[1] }) },
  {
    type: 'reclaim',
    re: rx('Instance (\\d+): reclaim: .+: ([\\d.]+) (KB|MB|GB) freed\\b.*'),
    map: (m) => ({ instance: Number(m[2]), freedMb: Math.round(Number(m[3]) * MB_PER[m[4]]) }),
  },

  // Emulator plumbing, used to attribute screen-level lines ("… on 127.0.0.1:16544").
  {
    type: 'adbConnecting',
    re: rx('Connecting ADB to instance (\\d+)'),
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2]) }),
  },
  {
    type: 'adbConnected',
    re: rx('Connected to ADB device (\\S+)'),
    map: (m) => ({ farm: farmOrNull(m), serial: m[2] }),
  },
  {
    type: 'instanceShutdown',
    re: rx('Shutting down MuMu instances? ([\\d, ]+)'),
    map: (m) => ({
      farm: farmOrNull(m),
      instances: m[2]
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n)),
    }),
  },
  {
    type: 'instanceRestart',
    re: rx('Restarting MuMu instance (\\d+)'),
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2]) }),
  },
  // 1.0.x: a new visit is announced ("Instance N opens in 25 s") and launched before
  // "farming starts".
  {
    type: 'instanceLaunch',
    re: rx('(?:Launching MuMu instance (\\d+)|Instance (\\d+) opens in \\d+ s\\b.*)'),
    // launching: the emulator is starting now (the visit's boot time is counted from here);
    // false for "opens in N s", which only announces the wait for a free slot.
    map: (m) => ({ farm: farmOrNull(m), instance: Number(m[2] || m[3]), launching: m[2] !== undefined }),
  },
];

function classify(message) {
  for (const rule of RULES) {
    const m = message.match(rule.re);
    if (m) return { type: rule.type, ...rule.map(m) };
  }
  return { type: 'other' };
}

// The stored action key is the bot's own action name (server/vendingActions.js), so an
// action the bot adds later is recorded and shown without a code change.
const { actionKey: actionKeyFor } = require('../../vendingActions');

// The city facts at the end of a successful resource count:
// "Food 98.4M, …; city level 23, tribe [SAGE], Tribe Hall 23." -> { cityLevel, tribeHall }
// (the tribe is read by parseTribe).
// A city level below the Tribe Hall level is a misread (the Tribe Hall can't outgrow the
// city; seen on 2026-12-04: "city level 2 … Tribe Hall 23") and is dropped.
function parseCityInfo(detail) {
  const m = String(detail || '').match(/city level (\d+)(?:, tribe [^,\s]+)?(?:, Tribe Hall (\d+))?/);
  if (!m) return null;
  const cityLevel = Number(m[1]);
  const tribeHall = m[2] ? Number(m[2]) : null;
  const plausible = cityLevel >= 1 && cityLevel <= 60 && (tribeHall === null || cityLevel >= tribeHall);
  return { cityLevel: plausible ? cityLevel : null, tribeHall };
}

// The tribe in the same line, as the bot writes it: "[SAGE]"; null for "no tribe"; undefined
// when the line doesn't mention one (not read that time).
function parseTribe(detail) {
  const m = String(detail || '').match(/[,;] (?:no tribe\b|tribe (\[[^\]]*\]))/);
  return m ? (m[1] ?? null) : undefined;
}

// "127.0.0.1:16544" inside a screen-level message, or null.
function findAdbSerial(message) {
  const m = message.match(/\b(\d{1,3}(?:\.\d{1,3}){3}:\d{2,5})\b/);
  return m ? m[1] : null;
}

module.exports = { classify, actionKeyFor, parseCityInfo, parseTribe, findAdbSerial };
