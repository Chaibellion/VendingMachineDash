'use strict';

// How long a CH level takes, and when a character should reach its next one and
// its goal. Pure functions: no database, no clock.
//
// Every level-up the bot reports is stored with its time (progress_history, kind ch_level). A
// level's average is all the days characters spent on it ÷ the level-ups out of it, over the last
// WINDOW_DAYS. Characters still on the level count with their days so far: leaving them out would
// count only the quick ones and read too short.

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
const MIN_LEVEL_UPS = 10; // fewer say too little for an average

// characters: [{ points, until, target }], one per character whose building is on. `points` is its
// CH history ({ value, at }, oldest first), `until` when the bot last looked, `target` its CH goal:
// a character at its goal isn't trying to level up, so its days don't count.
// Returns [{ level, days, level_ups, average_days }], lowest level first; average_days is null
// below MIN_LEVEL_UPS.
function chLevelTimes(characters, now) {
  const from = now - WINDOW_DAYS * DAY_MS;
  const levels = new Map();
  for (const { points, until, target } of characters) {
    points.forEach(({ value: level, at }, i) => {
      if (target !== null && level >= target) return;
      const next = points[i + 1];
      // A drop or a jump of several levels is a misread put right, not a level-up.
      if (next && next.value !== level + 1) return;
      const end = next ? next.at : Math.min(until ?? at, now);
      if (end <= from) return;
      if (!levels.has(level)) levels.set(level, { days: 0, level_ups: 0 });
      const l = levels.get(level);
      l.days += Math.max(0, end - Math.max(at, from)) / DAY_MS;
      if (next) l.level_ups++;
    });
  }
  return [...levels]
    .sort(([a], [b]) => a - b)
    .map(([level, l]) => ({
      level,
      ...l,
      average_days: l.level_ups >= MIN_LEVEL_UPS ? l.days / l.level_ups : null,
    }));
}

// When a character reaches its next CH level and its goal.
// averages: Map level -> average days. finishAt: when the Chief's Hall upgrade that is running now
// ends (null when none is): then the next level's time is known, not estimated.
// next.basis: 'upgrading' | 'average' | 'over' (already longer on this level than the average, so
// there is nothing sensible to say) | 'few_level_ups' | 'no_goal'.
// goal.days is only given when every level on the way has an average.
function chForecast({ level, target, levelSince, finishAt, averages, now }) {
  if (level === null || target === null) {
    const none = { days: null, basis: 'no_goal' };
    return { next: none, goal: none };
  }
  if (level >= target) return { next: { days: 0, basis: 'done' }, goal: { days: 0, basis: 'done' } };

  let next;
  const average = averages.get(level) ?? null;
  if (finishAt !== null) next = { days: Math.max(0, finishAt - now) / DAY_MS, basis: 'upgrading' };
  else if (average === null) next = { days: null, basis: 'few_level_ups' };
  else {
    const left = average - (levelSince === null ? 0 : (now - levelSince) / DAY_MS);
    next = left > 0 ? { days: left, basis: 'average' } : { days: null, basis: 'over' };
  }

  // On the way to the goal a level that is over its average counts as about to finish.
  let days = next.basis === 'over' ? 0 : next.days;
  for (let l = level + 1; l < target && days !== null; l++)
    days = averages.has(l) ? days + averages.get(l) : null;
  return { next, goal: days === null ? { days: null, basis: 'few_level_ups' } : { days, basis: 'average' } };
}

module.exports = { chLevelTimes, chForecast, WINDOW_DAYS, MIN_LEVEL_UPS };
