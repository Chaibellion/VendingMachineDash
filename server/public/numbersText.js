'use strict';

// What the "How it's calculated" page says (numbers.js shows it): every value, column and card, in
// plain words. Changing a formula? Change its line here too. The tests (pageTests/numbers.test.js)
// fail when a table gets a column without a line here, or when a number from the server's settings
// no longer matches.
//
// A line: { name, how, from, example?, columns?, admin? }
//   from     what it is worked out from
//   columns  the table's column keys the line explains (the card's `table` says which table)
//   page     left out on a player link that doesn't show this page or card
//   admin    only the operator sees this value, so player links don't get the line (cards too)
// The comment on each card names the code behind it.
const NUMBERS_TEXT = [
  {
    key: 'basics',
    label: 'Basics',
    cards: [
      {
        title: 'Words used on every page',
        rows: [
          {
            name: 'Visit',
            how: "One turn of the bot on a farm, from starting its emulator to closing it. A farm's characters share one visit.",
            from: "The bot's log",
          },
          {
            name: 'Cut short',
            how: 'A visit that never finished: the bot was stopped or restarted, the farm got stuck, its IGG ID was not found, or someone was playing the farm.',
            from: "The bot's log",
          },
          {
            name: 'Usual, or median',
            how: 'The middle one: half are higher, half are lower. One very long visit hardly changes it.',
            from: 'The period named next to the value',
            example: '5, 6 and 40 minutes: the median is 6, the average is 17.',
          },
          {
            name: 'Last 24 hours',
            how: 'Counted back from right now, never from midnight.',
            from: 'The time you open the page',
          },
          {
            name: 'Farm and character',
            how: 'A farm is one game account. It can play several characters, and each gets its own row.',
            from: 'The characters the bot plays',
          },
          {
            name: 'Hidden farms',
            how: 'Not shown and not counted anywhere.',
            from: 'What you hide on Players & farms: a farm, or all farms of a player',
            admin: true,
          },
          {
            name: 'A dash (—)',
            how: 'Not known yet, or too little history to say. It never means 0.',
            from: '',
          },
          {
            name: 'How fresh it is',
            how: 'The dashboard gets new data about every 5 minutes. Most open pages reload every minute; Action Config does not.',
            from: '',
          },
        ],
      },
    ],
  },
  {
    key: 'home',
    label: 'Home',
    cards: [
      {
        // api/overviewRoutes.js, renderStatus in app.js
        title: 'Status card',
        rows: [
          {
            name: 'Running / Stopped',
            how: 'Whether the bot last said that it started or that it stopped.',
            from: "The bot's log",
          },
          {
            name: 'Last updated',
            how: 'How long ago the bot PC last sent anything.',
            from: 'The newest delivery of data',
          },
          {
            name: 'Active alerts',
            how: 'How many alerts are still unread.',
            from: 'All unread alerts',
            page: 'alerts',
          },
          {
            name: 'Watchdog',
            how: 'What the watchdog last reported. "Not running" if it has not checked in for 5 minutes.',
            from: "The watchdog's own status file",
            admin: true,
          },
          {
            name: 'Server cycle',
            how: "How long until a farm gets its next turn: the median time between two visit starts of the same farm. It is the first farm tab's figure; without tabs, all farms together.",
            from: 'Gaps that ended in the last 24 hours',
          },
          {
            name: '7d median',
            how: 'The same, over a longer time, so you can see if the bot is slower than usual now.',
            from: 'The last 7 days. Without tabs: the last 15 visits per farm',
          },
          {
            name: 'Avg visit length',
            how: 'The time of all visits added up ÷ the number of visits. A real average, so long visits count in full.',
            from: 'Finished visits of the last 7 days, emulator start included. Not: cut-short visits, Auto Rally farms, switched-off farms',
          },
          {
            name: 'Character status',
            how: 'How many characters have each status. Characters on one farm share its status. The total also holds those with status Unknown.',
            from: 'All switched-on farms, whatever the filters at the top',
          },
        ],
      },
      {
        // api/tabSummary.js
        title: 'Server cycle by tab',
        admin: true,
        rows: [
          {
            name: 'Big number',
            how: 'The median time between two visit starts of the same farm in this tab.',
            from: 'Gaps that ended in the last 24 hours, or in the last 2 usual cycles if that is longer. Cut-short visits are left out',
          },
          {
            name: 'Big number with ~',
            how: 'Nothing measured yet, so this is the expected cycle instead.',
            from: 'See Expected',
          },
          { name: 'Usual', how: 'The same median, over a week.', from: 'The last 7 days, at least 3 gaps' },
          {
            name: 'Expected',
            how: "How long one round should take: the farms' average visit × the number of farms ÷ the workers.",
            from: 'Visits of the last 7 days, emulator start included',
            example: '150 farms × 12 minutes ÷ 10 workers = 180 minutes, so 3.0h.',
          },
          {
            name: 'On time / Slow / Late',
            how: 'Slow: more than 10% above usual. Late: more than 25% above usual. New: not enough visits to compare. Idle: no farms or no workers.',
            from: 'Big number against Usual',
          },
          {
            name: '% of round',
            how: 'Farms the bot has been at since the round started ÷ all farms in the tab. A skipped turn counts too. At 100% a new round starts at 0, and also when a farm joins the tab.',
            from: 'All turns since the round started',
          },
          {
            name: 'Last round',
            how: 'How long the last round took, from its first farm to the last one reached. A round that hangs is closed after twice the normal cycle (at least 12 hours); farms the bot never got to are "not reached".',
            from: "The tab's last closed round",
          },
          {
            name: 'Workers a → b',
            how: 'Shown for 24 hours after the number of workers changed.',
            from: "The bot's log",
          },
        ],
      },
      {
        // api/statusCalculator.js
        title: 'Farm status',
        rows: [
          {
            name: 'Running',
            how: 'The bot is on the farm right now: a visit is open, with a sign of life in the last 3 hours. Auto Rally farms: whenever a visit is open.',
            from: 'The open visit',
          },
          {
            name: 'Idle',
            how: 'Nothing wrong, waiting for its next turn. A farm switched off in the bot is always Idle.',
            from: '',
          },
          {
            name: 'Slow',
            how: "At least 2 of its last 5 visits took more than 3 times the farm's usual visit, and over 5 minutes more than it. Auto Rally farms are never Slow.",
            from: 'The last 5 finished visits, against the median of the last 7 days. Emulator start not included',
            example: 'Usually 10 minutes: 2 visits of over 30 minutes make it Slow.',
          },
          {
            name: 'Late',
            how: 'No sign of life for more than twice its usual wait between turns. Late wins over Slow.',
            from: 'The median wait over its last 15 finished visits',
            example: 'Usually a turn every 4 hours: Late after 8 hours of nothing.',
          },
          {
            name: 'Unknown',
            how: 'Fewer than 3 finished visits so far, so there is no "usual" yet.',
            from: 'All its visits',
          },
        ],
      },
      {
        // homeCell in app.js, api/overviewRoutes.js, api/visitOutcome.js, api/chLevel.js
        title: 'Farms table',
        table: 'home',
        rows: [
          {
            name: 'Status',
            columns: ['status'],
            how: 'See Farm status above.',
            from: "The farm's visits; its characters share it",
          },
          {
            name: 'Last run',
            columns: ['lastRun'],
            how: 'How long ago the last visit ended.',
            from: 'The newest finished visit, also when it was cut short',
          },
          {
            name: 'Visit length',
            columns: ['avgCycle'],
            how: "The usual (median) visit, emulator start included. With several characters: only this character's part of the visit.",
            from: 'The last 7 days, without cut-short visits',
          },
          {
            name: 'Last visit',
            columns: ['lastCycle'],
            how: 'How long the newest visit took, measured the same way.',
            from: 'The newest finished visit, also when it was cut short',
          },
          {
            name: 'vs usual',
            columns: ['vsMedian'],
            how: 'Last visit minus Visit length. + means longer than usual.',
            from: 'Those two columns',
          },
          {
            name: 'Recoveries',
            columns: ['recoveries'],
            how: 'How often the bot had to rescue a stuck farm. With several characters, it goes to the one that was playing.',
            from: 'The last 24 hours',
          },
          {
            name: 'OK visit',
            how: 'What Uptime % and Success count. At most 1 action failed, or at least 75% of its actions worked. Skipped actions do not count. A visit that got stuck, had the wrong IGG ID or was cut off by someone playing is not OK.',
            from: "The visit's action results",
            example: '20 actions, 4 failed: 16 of 20 worked, that is 80%, so OK.',
          },
          {
            name: 'Uptime %',
            columns: ['uptime'],
            how: 'OK visits ÷ all visits × 100. Red under 70%. Visits still running, or cut short because the bot was stopped or restarted, are left out. The same for all characters of a farm.',
            from: 'Visits that started in the last 24 hours',
            example: '9 of 10 visits OK = 90%.',
          },
          {
            name: 'Success 12h, Success 24h',
            columns: ['success12h', 'success24h'],
            how: 'How many visits were OK.',
            from: 'Visits that started in the last 12 or 24 hours',
          },
          {
            name: 'CH',
            columns: ['ch'],
            how: "The Chief's Hall level. The first of these that is known: the bot's Build check, its Resource Count, the level typed in by hand.",
            from: 'The newest reading',
          },
          {
            name: 'Food, Wood, Stone, Gold',
            columns: ['food', 'wood', 'stone', 'gold'],
            how: 'What the character had at its last count, before tax. Not live.',
            from: "The bot's last Resource Count",
          },
          {
            name: 'Chars',
            columns: ['chars'],
            how: 'How many characters the farm plays. ⚠ means the game counts a different number of starred ones.',
            from: 'Characters known by their game ID',
          },
          {
            name: 'Tribe',
            columns: ['tribe'],
            how: 'The tag you typed in, else the one the bot last read.',
            from: "The bot's reading in the game",
          },
          {
            name: 'Device ID',
            columns: ['device'],
            how: 'The first 8 characters of the emulator\'s ID. "⚠ 3" means 3 farms have the same ID, on different emulators.',
            from: "The farm's last turn",
          },
          {
            name: '#, Game version, Last logout',
            columns: ['instance', 'gameVersion', 'lastLogout'],
            how: 'Nothing calculated: # is the emulator number, the rest is shown as it was last read.',
            from: "The bot's settings and log",
          },
          {
            name: 'Group, Tab',
            columns: ['group', 'tab'],
            how: "Nothing calculated: the farm's group and tab in Vending Machine.",
            from: "The bot's settings",
            admin: true,
          },
          {
            name: 'New, and ?',
            how: 'New: the character was found in the last 48 hours. ?: it is not certain which character played the last visit, so its resources, CH, tribe and progress from that visit are left out.',
            from: 'Game IDs in the log',
          },
        ],
      },
      {
        // pcLive.js, api/botStatus.js, systemCard.js
        title: 'System card',
        note: 'Read while the card is open, at most about once a minute. What this PC cannot tell is left out.',
        page: 'system',
        rows: [
          {
            name: 'Bot',
            how: 'Its version, and how long ago it last started. "Stopped" when it last said that it stopped.',
            from: "The bot's log",
          },
          {
            name: 'Last data',
            how: 'How long ago the bot PC last sent anything. Red after 30 minutes.',
            from: 'The newest delivery of data',
          },
          {
            name: 'Processor',
            how: 'How busy it was, on average, since the reading before: about a minute, or 1 second when the card was just opened.',
            from: 'Windows, on the PC the dashboard runs on',
          },
          {
            name: 'Memory free, C: free, D: free',
            how: 'Free now, of the total. Drives under 10 GB are left out.',
            from: 'Windows, on the PC the dashboard runs on',
          },
          {
            name: 'Graphics card',
            how: 'How busy it is now, its memory in use and its temperature. The first NVIDIA card only.',
            from: "The card's own driver",
          },
          {
            name: 'Emulators open',
            how: 'How many MuMu emulators are running now.',
            from: 'The programs running on the PC',
          },
          {
            name: 'Restarts, 24 h',
            how: 'How often an emulator was restarted. Below it: how often the bot had to rescue a stuck farm.',
            from: "The bot's log, last 24 hours",
          },
          {
            name: 'MuMu response',
            how: 'How long MuMu took to answer at the last check.',
            from: 'The MuMu Health tracker. Without it, this is not shown',
          },
          {
            name: 'MuMu version',
            how: 'Nothing calculated: as the bot read it when it last started.',
            from: "The bot's log",
          },
          {
            name: 'Disk freed, 24 h',
            how: "The space won back each time the bot shrank an emulator's disk, added up. Only shown when there was some.",
            from: "The bot's log, last 24 hours",
          },
          {
            name: 'Dashboard',
            how: 'Nothing calculated: the version of the dashboard, and the exact code it runs.',
            from: 'The dashboard itself',
          },
        ],
      },
    ],
  },
  {
    key: 'alerts',
    label: 'Alerts',
    cards: [
      {
        // renderAlertsStat and alertGroups in pages.js
        title: 'Alerts page',
        rows: [
          {
            name: 'Alerts, last 24 hours',
            how: 'All alerts of that time, read or not. The activity log does not count.',
            from: 'The last 24 hours',
          },
          {
            name: "The card's colour",
            how: 'Red when more than 60% of them are errors, orange above 30%, else green.',
            from: 'The same alerts',
          },
          {
            name: 'Total and peak',
            how: 'All alerts of the week, and the highest of its 7 days. Each bar is 24 hours, counted back from now.',
            from: 'The last 7 × 24 hours',
          },
          {
            name: '↑ ↓ % vs 7d avg',
            how: '(Last 24 hours − average day) ÷ average day × 100.',
            from: 'The average day is taken from the 7 days before the last 24 hours',
            example: '15 alerts against an average of 10 a day = ↑ 50%.',
          },
          {
            name: 'Inbox groups',
            how: 'Unread alerts with the same text, level and source are one line, also when only the numbers in the text differ. The badge says how many.',
            from: 'All unread alerts',
          },
        ],
      },
      {
        // api/alertsEngine.js, api/serverDown.js, api/rallyAlerts.js
        title: 'When the dashboard itself raises an alert',
        note: "All other alerts come straight from the bot's log.",
        rows: [
          {
            name: 'Many recoveries',
            how: 'A farm was rescued 3 times or more (the 3 can be changed in Alert settings). At most one alert per farm in 24 hours.',
            from: 'The last 24 hours',
          },
          {
            name: 'No data from the bot PC',
            how: 'Nothing came in for 30 minutes. One alert per outage.',
            from: 'The newest delivery of data',
          },
          {
            name: 'Auto Rally: nothing started or joined',
            how: 'No rally started or joined for 90 minutes while the bot runs.',
            from: 'Rally lines in the log',
          },
          {
            name: 'Auto Rally: Tribe → War, every preset out',
            how: 'The same step failed 3 times in a row.',
            from: 'The last 3 tries',
          },
          {
            name: 'Auto Rally: infirmary',
            how: 'The infirmary is 80% full or more. At most once every 6 hours.',
            from: "The bot's last reading",
          },
          {
            name: "Auto Rally: MuMu isn't drawing the map",
            how: 'The bot reported it in the last 2 hours.',
            from: 'Rally lines in the log',
          },
        ],
      },
    ],
  },
  {
    key: 'resources',
    label: 'Resources',
    cards: [
      {
        // api/resourcesRoutes.js, renderResSummary and renderResTable in pages.js
        title: 'Totals, chart and Farm resources',
        note: 'The bot counts a character about once a day, so these numbers are from its last count.',
        rows: [
          {
            name: 'Food, Wood, Stone, Gold, Total',
            how: "Every character's last count added up. Total is the four together.",
            from: 'The last Resource Count of each character the filters leave',
          },
          {
            name: 'After tax',
            how: "Each character's resources minus its own tax rate, then added up.",
            from: 'The Tax summary below',
          },
          {
            name: 'excl. N farms',
            how: 'Characters without a known tax rate. They are in the top number, but not in After tax.',
            from: 'Characters whose CH level is not known or has no rate yet',
          },
          {
            name: 'Resource history',
            how: "At each point in time: every character's last count up to then, added up. That is why it moves in steps.",
            from: 'All counts in the chosen range, at up to 120 points',
          },
          {
            name: '/DAY 24H, 48H, 7D, 30D, 90D, ALL',
            how: '(Newest count − first count in the period) ÷ the days between those two. Spending counts too, so it can be minus. When a short period has fewer than 2 counts, the last two are used, if they are not too old.',
            from: 'Counts in that period',
            example: '10m on Monday and 24m a week later = +2m a day.',
          },
          {
            name: 'Total row',
            how: 'All rows of that column added up.',
            from: 'The rows in the table',
          },
          {
            name: 'Gathering',
            how: 'Nothing calculated: the gather setting in Vending Machine, in words.',
            from: "The bot's settings",
          },
        ],
      },
      {
        // api/taxRates.js, settings.js
        title: 'Tax summary',
        table: 'tax',
        rows: [
          {
            name: 'CH level',
            columns: ['ch'],
            how: "The bot's Build check, else its Resource Count, else what you typed in. You can only type one in while the bot has read none.",
            from: 'The newest reading',
          },
          {
            name: 'Tax rate',
            columns: ['rate'],
            how: "The game's rate for that CH level. Below CH 16 the rate of CH 16 counts. 26 to 30 are Dragon Crystal I-1 to I-5; higher levels have no rate yet.",
            from: 'CH 16: 35% · 17: 32% · 18: 30% · 19: 25% · 20: 22% · 21: 18% · 22: 15% · 23: 13% · 24: 11% · 25: 10% · 26: 9.85% · 27: 9.7% · 28: 9.5% · 29: 9.3% · 30: 9%',
          },
          {
            name: 'Food, Wood, Stone, Gold after tax',
            columns: ['food', 'wood', 'stone', 'gold'],
            how: 'Amount × (100% − tax rate).',
            from: "The character's last count",
            example: '10m at CH 20 (22%) = 7.8m.',
          },
          {
            name: 'Total after tax',
            columns: ['total'],
            how: 'The four after-tax amounts added up.',
            from: 'The same row',
          },
        ],
      },
    ],
  },
  {
    key: 'progress',
    label: 'Progress',
    cards: [
      {
        // api/progressRoutes.js (summary)
        title: 'Cards at the top',
        note: 'Only characters with that action switched on count.',
        rows: [
          {
            name: 'Need you',
            how: 'Characters with something only a person can fix: a stuck builder, a problem on the research screen, or a missing barracks.',
            from: "The bot's last check",
          },
          {
            name: 'Waiting for the bot',
            how: 'Builders, research and barracks that are idle until the next visit: finished, or not started yet.',
            from: 'Characters that were checked lately',
          },
          {
            name: 'Blocked',
            how: 'Idle, and a visit alone will not help: not enough resources, a requirement that is missing, or a problem.',
            from: 'Characters that were checked lately',
          },
          {
            name: 'Reached goal',
            how: 'Characters that reached the goal set in the bot.',
            from: 'The build, research and training goals in the bot',
          },
          {
            name: 'Moving this week',
            how: 'CH levels, research levels and troops gained, added up.',
            from: 'The last 7 days',
          },
        ],
      },
      {
        // computeBuild in api/progressCalc.js, chForecast in api/chLevelTimes.js
        title: 'Build',
        table: 'build',
        rows: [
          {
            name: 'CH',
            columns: ['ch'],
            how: 'Level now / the goal in the build profile. The bar is level ÷ goal.',
            from: "The bot's last Build check",
          },
          {
            name: 'Builder 1, Builder 2',
            columns: ['b1', 'b2'],
            how: 'What the builder does, and the time left: finish time − now. "Done 2h ago" means it finished and waits for the bot.',
            from: "The bot's last Build check",
          },
          {
            name: 'Level-up pace',
            columns: ['pace'],
            how: 'CH levels gained ÷ days × 7. Needs 3 days of history; a * marks less than 14 days.',
            from: 'The last 14 days',
            example: '2 levels in 14 days = 1.0 / wk.',
          },
          {
            name: 'Next level',
            columns: ['eta'],
            how: 'If the Chief\'s Hall is upgrading: the real time left. Else (~): the average days on this level − the days already spent on it. "Over average" means it already took longer.',
            from: 'Days per CH level, from all farms',
            example: 'CH 14 takes 7 days on average and it has been 5 days: ~2 d.',
          },
          {
            name: 'Goal (click a row)',
            how: 'Next level, plus the average days of every level after it up to the goal.',
            from: 'Days per CH level',
          },
          {
            name: 'Last level-up',
            columns: ['lastUp'],
            how: 'How long ago the CH level last went up.',
            from: 'History of the last 90 days',
          },
          {
            name: 'Profile',
            columns: ['profile'],
            admin: true,
            how: 'Nothing calculated: the build profile.',
            from: "The bot's settings",
          },
          {
            name: '#',
            columns: ['instance'],
            how: 'Nothing calculated: the emulator number.',
            from: "The bot's settings",
          },
        ],
      },
      {
        // chLevelTimes in api/chLevelTimes.js
        title: 'Days per CH level',
        admin: true,
        rows: [
          {
            name: 'Average',
            how: 'All days characters spent on the level ÷ the level-ups out of it. Those still on it count with their days so far. Shown from 10 level-ups on.',
            from: 'The last 30 days, all farms with building on and below their goal',
            example: '140 days together and 20 level-ups = 7.0 days.',
          },
          {
            name: 'Characters here now',
            how: 'Characters at that level now, with building on.',
            from: 'The rows the filters at the top leave',
          },
        ],
      },
      {
        // computeResearch in api/progressCalc.js
        title: 'Research',
        table: 'research',
        rows: [
          {
            name: 'Goal, Now',
            columns: ['goal', 'now'],
            how: 'The goal the bot works on and the research it is at. "Goal 2 of 5" is its place in the profile.',
            from: "The bot's last Research check",
          },
          {
            name: 'Finishes',
            columns: ['finishes'],
            how: 'Finish time − now.',
            from: "The bot's last Research check",
          },
          {
            name: 'Levels this week',
            columns: ['levels7d'],
            how: 'Levels gained in every research on the path, added up.',
            from: 'The last 7 days',
          },
          {
            name: 'Path to goal',
            columns: ['path'],
            how: 'Researches at their highest level ÷ all researches on the way to the goal. "Unknown" ones have a highest level the dashboard has not seen yet.',
            from: "The bot's last Research check",
          },
          {
            name: 'Research speed (click a row)',
            how: 'Levels gained ÷ days × 7. Needs 3 days of history.',
            from: 'The last 14 days',
          },
          {
            name: 'Profile',
            columns: ['profile'],
            admin: true,
            how: 'Nothing calculated: the research profile.',
            from: "The bot's settings",
          },
          {
            name: '#',
            columns: ['instance'],
            how: 'Nothing calculated: the emulator number.',
            from: "The bot's settings",
          },
        ],
      },
      {
        // computeTroop and computeTraining in api/progressCalc.js
        title: 'Training',
        table: 'training',
        rows: [
          {
            name: 'Infantry, Pikemen, Archer, Porter',
            columns: ['infantry', 'pikemen', 'archer', 'porter'],
            how: 'Trained so far / the target. The bar is trained ÷ target.',
            from: "The bot's own count",
          },
          {
            name: 'Queue use',
            columns: ['queueUse'],
            how: 'Real troops a day ÷ the most that is possible × 100. So: how much of the day the barracks were busy. Needs 3 days of history.',
            from: 'The last 7 days, all troops of the character together',
            example: '600 a day where 1,000 is possible = 60%.',
          },
          {
            name: 'Trained this week',
            columns: ['trained7d'],
            how: "All rises in the bot's count, added up. When the bot starts counting at 0 again, nothing is lost.",
            from: 'The last 7 days',
          },
          {
            name: 'Best possible (click a row)',
            how: 'Troops per batch × the batches that fit in 24 hours.',
            from: "The bot's last batch",
            example: '100 troops per 60 minutes = 2,400 a day.',
          },
          {
            name: 'Real rate, ETA (click a row)',
            how: 'Real rate: troops trained ÷ days. ETA: troops still to go ÷ the real rate, rounded up. No ETA under 3 days of history or over a year.',
            from: 'The last 7 days',
          },
          {
            name: '#',
            columns: ['instance'],
            how: 'Nothing calculated: the emulator number.',
            from: "The bot's settings",
          },
        ],
      },
      {
        // pickBlocker and freshness in api/progressCalc.js
        title: 'On all three tables',
        table: 'progress',
        rows: [
          {
            name: 'Blocker',
            columns: ['blocker'],
            how: 'The first of these that applies: barracks missing, stuck, needs a requirement, queue locked, not enough resources, out of speedups, not checked lately, goal reached. The time behind it is how long it has lasted.',
            from: "The bot's last check",
          },
          {
            name: 'Not enough resources',
            how: 'Only shown as a blocker once it lasts longer than 3 usual waits between turns.',
            from: "The farm's usual wait, or 24 hours when not known",
          },
          {
            name: 'Checked, and "Not checked lately"',
            columns: ['checked'],
            how: 'How long ago the bot looked. "Not checked lately" after 2 usual waits between turns. For research and training that starts when the bot planned to look again.',
            from: "The farm's usual wait, or 24 hours when not known",
          },
        ],
      },
    ],
  },
  {
    key: 'rally',
    label: 'Auto Rally',
    cards: [
      {
        // api/rallyRoutes.js
        title: 'Auto Rally page and Home card',
        rows: [
          {
            name: 'Rallying, Starting the game, Between visits',
            how: 'Rallying: a visit is open and the rally work has begun. Starting: the visit is open, nothing yet. Between visits: no visit open.',
            from: "The bot's log",
          },
          {
            name: 'n/n joined at last check',
            how: 'What the game showed at the last check: rallies joined / the limit.',
            from: "The bot's last check",
          },
          {
            name: 'Infirmary',
            how: "How full it is, and the bot's limit. Red from 80% of that limit.",
            from: "The bot's last visit",
          },
          {
            name: 'Rallies started',
            how: 'Own rallies the bot started, counted one by one.',
            from: 'Rally lines in the log',
          },
          {
            name: 'Rallies joined',
            how: "The game's counter, added up each time the bot sets it back to 0. So new ones show a few minutes later.",
            from: 'Rally lines in the log',
            example: 'Reset at 12, then at 9 = 21 joined.',
          },
          {
            name: "No target found, Own rally didn't start, Problems",
            how: 'How often the bot wrote that line.',
            from: 'Rally lines in the log',
          },
          {
            name: 'Total, 24 h, 12 h, 1 h',
            how: 'Total is everything since the first rally on record; the others count back from now.',
            from: 'The date next to the card title',
          },
          {
            name: 'Last 24 hours chart',
            how: 'Started and joined per hour. The hours count back from now, so they do not start on the full hour.',
            from: 'The last 24 hours',
          },
          {
            name: 'Visits: Length',
            how: 'From starting the emulator to closing it; for one still open, until now.',
            from: 'The 30 newest visits',
          },
        ],
      },
    ],
  },
  {
    key: 'performance',
    label: 'Performance',
    cards: [
      {
        // api/timingRoutes.js, ingest/vending/entryHandlers.js (actionResult), slowTier in pages.js
        title: 'Performance page',
        note: 'The range buttons at the top set the period for all three tables. The filters count too.',
        rows: [
          {
            name: 'Time of one action',
            how: "From the end of the action before it (or the start of the character's turn) to its own result. Failed actions count, skipped ones do not.",
            from: 'Times in the log',
          },
          {
            name: 'Farm timings: a cell',
            how: 'The median time of that action for that character.',
            from: 'All its runs in the period',
          },
          {
            name: 'Farm timings: Median row',
            how: 'The median over all runs of all characters shown.',
            from: 'All runs in the period',
          },
          {
            name: 'Colours',
            how: 'How far a cell is above the median: over 1.2, 1.5, 2 or 3 times, darker each step. Only from 3 runs on.',
            from: 'The cell ÷ the median of that action',
          },
          {
            name: 'Actions timings: Farms, Total runs',
            how: 'Farms: rows (characters) that did the action at least once. Total runs: how often it was done.',
            from: 'All runs in the period',
          },
          {
            name: 'Actions timings: a player',
            how: "The median of that player's cells in Farm timings, so each character counts once.",
            from: 'Farm timings',
          },
          {
            name: 'Recoveries',
            how: 'How often the bot had to rescue a farm, with its reasons. With several characters, it goes to the one that was playing.',
            from: 'All rescues in the period',
          },
        ],
      },
    ],
  },
  {
    key: 'actionconfig',
    label: 'Action Config',
    cards: [
      {
        // acCommon in pages.js, api/actionProblems.js, ingest/vending/needsYou.js
        title: 'Action Config page',
        rows: [
          {
            name: 'Failing',
            how: 'The action failed 3 times or more without working in between. It goes away once it works.',
            from: "Each action's results since it last worked",
            admin: true,
          },
          {
            name: 'Needs you',
            how: 'The bot skips the action until you do something: join a tribe, or give training orders.',
            from: "The action's last result",
            admin: true,
          },
          {
            name: 'Missing common actions',
            how: 'Farms without an action that at least 90% of the farms have on.',
            from: 'Switched-on farms the filters at the top leave',
          },
          {
            name: 'N enabled, N disabled',
            how: 'A simple count of the actions that are on or off.',
            from: "The bot's settings",
          },
        ],
      },
    ],
  },
  {
    key: 'admin',
    label: 'Admin',
    admin: true,
    cards: [
      {
        // api/playersRoutes.js, api/charactersRoutes.js, ingest/vending/unrecognised.js
        title: 'Admin pages',
        rows: [
          {
            name: 'Players: Last active',
            how: 'The last time someone opened or used that player link. A page that reloads by itself does not count.',
            from: 'Visits to the link',
          },
          {
            name: 'Players: Farms',
            how: 'Farms given to that player, without hidden ones.',
            from: 'Your own assignments',
          },
          {
            name: 'Bot messages: Seen',
            how: 'How often the bot wrote that message. Farm names and numbers in it are ignored when comparing.',
            from: "Warnings in the log the dashboard doesn't know",
          },
          {
            name: 'Characters: Last read, Last played',
            how: 'When the bot last read the ID or name in the game, and when it last played the character.',
            from: "The bot's log and database",
          },
        ],
      },
    ],
  },
];

window.fdNumbersText = NUMBERS_TEXT;
