'use strict';

// Builds the dashboard's farm list from Vending Machine's settings.json.
//
// One farm per configured account, switched-off instances included (enabled: false), so
// a paused farm keeps its history and raises no "stalled" alert (owner, 2026-12-04).
// The farm id is the game account, "igg-<IggId>", so history follows an account through
// renames and instance moves; a two-character farm is one account and one farm. Only the
// fields below leave this PC: never Email, and credentials.json / access.bin / licence.bin
// are never read.

const { ACTIONS, actionKey } = require('../server/vendingActions');

// The farm's actions for the Actions page: every known action plus any the farm lists,
// switched on when the farm lists it, off otherwise (so an action removed in the bot shows
// as off). New bot actions appear as soon as a farm lists them. `id` repeats the key: the
// dashboard's farm_actions table needs a non-empty id to update rather than add a row.
function buildActions(list) {
  const on = new Set((Array.isArray(list) ? list : []).map(actionKey).filter(Boolean));
  const keys = [...new Set([...ACTIONS.map((a) => a.key), ...on])];
  return keys.map((key) => ({ key, id: key, enabled: on.has(key) }));
}

const profileName = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Only the gather choice itself: mode ("Lowest", "Priority", …), whether gold is skipped, and
// the resource order.
function gatheringFrom(g) {
  if (!g || typeof g !== 'object' || typeof g.Mode !== 'string') return null;
  return {
    mode: g.Mode,
    no_gold: Boolean(g.NoGold),
    resources: Array.isArray(g.Resources) ? g.Resources.filter((r) => typeof r === 'string') : [],
  };
}

const characterCount = (secondCharacter) =>
  typeof secondCharacter === 'boolean' ? (secondCharacter ? 2 : 1) : undefined;

const tabName = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const mainTabName = (settings) => tabName(settings.Scheduler && settings.Scheduler.MainTab) || 'Main';
const workerCount = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

// The bot's tabs, for the Home tab cycle card (docs/Tab_Cycle_Plan.md §3.1): the main tab
// first, then the others in the bot's own order. Only name, kind and workers leave the file,
// never a tab's own Farms/Groups lists.
function buildTabs(settings) {
  const scheduler = (settings && settings.Scheduler) || {};
  const tabs = [{ name: mainTabName(settings), kind: 'Farms', workers: workerCount(scheduler.MaxWorkers) }];
  const seen = new Set([tabs[0].name.toLowerCase()]);
  for (const t of Array.isArray(scheduler.Tabs) ? scheduler.Tabs : []) {
    const name = tabName(t && t.Name);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    tabs.push({ name, kind: tabName(t.Kind) || 'Farms', workers: workerCount(t.Workers) });
  }
  return tabs;
}

// Instances a tab lists by number in its own Farms list (instance -> tab name). The Auto Rally
// tab holds its farm this way ("Farms": [278]) instead of the instance carrying a Tab, and the
// instance itself is switched off in the main tab ("Off": true) while the rally tab runs it
// (docs/Auto_Rally_Plan.md §4). The first tab that lists an instance wins.
function tabByListedInstance(settings) {
  const out = new Map();
  const tabs = settings && settings.Scheduler && settings.Scheduler.Tabs;
  for (const t of Array.isArray(tabs) ? tabs : []) {
    const name = tabName(t && t.Name);
    if (!name || !Array.isArray(t.Farms)) continue;
    for (const index of t.Farms) if (Number.isInteger(index) && !out.has(index)) out.set(index, name);
  }
  return out;
}

function buildAccounts(settings) {
  const accounts = [];
  const seen = new Set();
  const mainTab = mainTabName(settings);
  const listedIn = tabByListedInstance(settings);
  for (const inst of settings.Instances || []) {
    const listedTab = listedIn.get(inst.Index);
    for (const acc of inst.Accounts || []) {
      if (!acc || !acc.Name) continue;
      const igg = String(acc.IggId || '').trim();
      const id = /^\d+$/.test(igg) ? `igg-${igg}` : `inst-${inst.Index}`;
      if (seen.has(id)) continue; // the same account configured twice: first wins
      seen.add(id);
      accounts.push({
        id,
        name: acc.Name,
        instance_id: inst.Index,
        instance: String(inst.Index),
        // A tab that lists the instance runs it, even when it is off in the main tab.
        enabled: !inst.Off || Boolean(listedTab),
        // The bot tab the instance farms in: a tab listing it, else its own Tab, else the main tab.
        tab: listedTab || tabName(inst.Tab) || mainTab,
        actions: buildActions(acc.Actions),
        // Which bot profiles it uses (empty = the bot's default), for the Progress pages.
        routine_profile: profileName(acc.Profile),
        build_profile: profileName(acc.BuildProfile),
        research_profile: profileName(acc.ResearchProfile),
        // How it gathers (mode, gold or not, resource order), for the Resources page.
        gathering: gatheringFrom(acc.Gathering),
        // One or two characters, from the bot's own setting (docs/Characters.md). Left out
        // when the bot doesn't say, so the dashboard keeps its name-based fallback.
        ...(characterCount(acc.SecondCharacter) ? { characters: characterCount(acc.SecondCharacter) } : {}),
      });
    }
  }
  return accounts;
}

module.exports = { buildAccounts, buildActions, buildTabs, characterCount };
