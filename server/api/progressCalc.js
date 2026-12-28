'use strict';

// The numbers behind the Progress page. Pure functions: no
// database, no clock. progressRoutes.js loads the rows and history and passes `now` in.
//
// History points are { value, at } in time order, from progress_history: one point per
// change plus a first reading, so a value holds until the next point.

const { botTime } = require('../ingest/progress');
const { chForecast } = require('./chLevelTimes');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const PACE_WINDOW_DAYS = { build: 14, research: 14, training: 7 };
const MIN_PACE_DAYS = 3; // no ETA from less history than this
const ETA_MAX_DAYS = 365; // longer ETAs show "—"
const STALE_TURN_GAPS = 2; // stale when not checked for 2 usual turn gaps
const STALE_FALLBACK_MS = 24 * HOUR_MS; // for farms with no turn gap yet
const LONG_BLOCK_TURN_GAPS = 3; // "for 3 visits running"
const LONG_BLOCK_FALLBACK_MS = 24 * HOUR_MS;
const REQUIREMENT_WARN_MS = 3 * DAY_MS; // "needs Academy for more than 3 days"

// One main blocker per row: the first in this order wins.
const BLOCKER_ORDER = [
  'building_missing',
  'stuck',
  'needs_requirement',
  'locked',
  'short',
  'speedups_out',
  'stale',
  'goal_reached',
];

function pickBlocker(candidates) {
  const list = candidates.filter(Boolean);
  if (!list.length) return null;
  return list.sort((a, b) => BLOCKER_ORDER.indexOf(a.code) - BLOCKER_ORDER.indexOf(b.code))[0];
}

const blocker = (code, level, label, since = null) => ({ code, level, label, since });

function parseJson(text, fallback) {
  if (typeof text !== 'string' || !text) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

// Change over the last `days` from a value's history. The starting value is the one that
// held at the window's start; with less history than the window, the first reading
// ("early" estimate). Returns null with no history.
function change(points, now, days) {
  if (!points || !points.length) return null;
  const start = now - days * DAY_MS;
  let base = null;
  for (const p of points) {
    if (p.at <= start) base = p;
    else break;
  }
  const early = base === null;
  if (early) base = points[0];
  const current = points[points.length - 1];
  const spanDays = (now - (early ? base.at : start)) / DAY_MS;
  return { gain: current.value - base.value, spanDays, early, current: current.value };
}

// The same for a count that only grows (troops trained): its rises added up. The bot sometimes
// starts such a count at 0 again, and "now minus then" would lose everything before that. A drop
// that is made good later was a wrong reading (another character's count), so those points don't count.
function rises(points, now, days) {
  const c = change(points, now, days);
  if (!c) return null;
  const start = now - days * DAY_MS;
  const from = Math.max(
    points.findLastIndex((p) => p.at <= start),
    0,
  ); // where change() starts too
  let gain = 0;
  let last = points[from].value;
  // The highest value still to come after each point, to tell a restart from a wrong reading.
  const highestAfter = new Array(points.length).fill(-Infinity);
  for (let i = points.length - 2; i >= 0; i--)
    highestAfter[i] = Math.max(highestAfter[i + 1], points[i + 1].value);
  for (let i = from + 1; i < points.length; i++) {
    const { value } = points[i];
    if (value < last && highestAfter[i] >= last) continue;
    gain += Math.max(0, value - last);
    last = value;
  }
  return { ...c, gain };
}

const perDay = (c) => (c && c.spanDays > 0 ? c.gain / c.spanDays : null);

// Days to cover `remaining` at `ratePerDay`. Hidden (null) with too little history, no
// progress, or more than a year away.
function eta(remaining, ratePerDay, spanDays) {
  if (remaining === null || remaining === undefined) return { days: null, reason: 'no_goal' };
  if (remaining <= 0) return { days: 0, reason: null };
  if (!ratePerDay || ratePerDay <= 0) return { days: null, reason: 'no_progress' };
  if (!(spanDays >= MIN_PACE_DAYS)) return { days: null, reason: 'too_early' };
  const days = remaining / ratePerDay;
  if (days > ETA_MAX_DAYS) return { days: null, reason: 'over_year' };
  return { days: Math.ceil(days), reason: null };
}

// Stale when the bot hasn't looked for two usual turn gaps. Where the bot sets its own next
// look (research waits a day when blocked; training waits for the batch), it is only stale
// once that time is two turn gaps overdue.
function freshness(checkedAt, now, turnGapMs, nextCheckAt = null) {
  if (checkedAt === null || checkedAt === undefined) return { age_ms: null, stale: true };
  const limit = turnGapMs ? STALE_TURN_GAPS * turnGapMs : STALE_FALLBACK_MS;
  const from =
    nextCheckAt !== null && nextCheckAt !== undefined && nextCheckAt > checkedAt ? nextCheckAt : checkedAt;
  return { age_ms: now - checkedAt, stale: now - from > limit };
}

const longBlock = (turnGapMs) => (turnGapMs ? LONG_BLOCK_TURN_GAPS * turnGapMs : LONG_BLOCK_FALLBACK_MS);

// ── Build ────────────────────────────────────────────────────────────────────────────
// A builder is idle when it could be working but isn't: waiting, short, stuck, or its
// upgrade finished and the bot hasn't been back. Locked and goal-reached queues aren't idle.
// Idle is one of two things: 'waiting' for the bot's next visit, which sorts
// itself out, or 'blocked' by something a visit doesn't fix (resources, a requirement, a screen).
const idleReason = (idle, blocked) => (!idle ? null : blocked ? 'blocked' : 'waiting');
const BUSY = new Set(['Building', 'Helping']);
const NOT_IDLE = new Set(['Locked', 'GoalReached']);
const BUILDER_BLOCKED = new Set(['Short', 'Stuck', 'Unknown']);

function builderCards(row, now) {
  const cards = parseJson(row.builders_json, []);
  if (!Array.isArray(cards)) return [];
  return cards.map((c, i) => {
    const status = c?.Status || 'Unknown';
    const busyUntil =
      botTime(c?.BusyUntilUtc) ?? (i === 0 ? row.q1_finish_at : i === 1 ? row.q2_finish_at : null);
    const finished = busyUntil !== null && busyUntil < now;
    const idle = !NOT_IDLE.has(status) && (!BUSY.has(status) || finished);
    return {
      status,
      role: c?.Role ?? null,
      text: c?.Text ?? null,
      detail: c?.Detail ?? null,
      busy_until: busyUntil,
      left_ms: busyUntil !== null && busyUntil > now ? busyUntil - now : null,
      idle,
      idle_reason: idleReason(idle, BUILDER_BLOCKED.has(status)),
      idle_for_ms: BUSY.has(status) && finished ? now - busyUntil : null,
    };
  });
}

// How many of the builders or troops are idle, by reason.
const idleCounts = (list) => ({
  waiting: list.filter((x) => x.idle_reason === 'waiting').length,
  blocked: list.filter((x) => x.idle_reason === 'blocked').length,
});

// When the Chief's Hall upgrade running now ends: a builder on "Chief's Hall 13→14" (one on
// "Requirement for Chief's Hall 15" builds something else first). Null when none runs.
const hallFinishAt = (cards) =>
  cards.find((c) => c.status === 'Building' && /^Chief's Hall/.test(c.text || ''))?.busy_until ?? null;

// chAverages: Map CH level -> average days on it (chLevelTimes.js).
function computeBuild(
  row,
  { now, turnGapMs = null, profile = null, chHistory = [], chAverages = new Map() },
) {
  const cards = builderCards(row, now);
  const fresh = freshness(row.checked_at, now, turnGapMs);
  const target = profile?.ch_target ?? null;
  const level = row.city_level;
  const pace = change(chHistory, now, PACE_WINDOW_DAYS.build);
  const rate = perDay(pace);
  let lastLevelUp = null;
  for (let i = 1; i < chHistory.length; i++) {
    if (chHistory[i].value > chHistory[i - 1].value) lastLevelUp = chHistory[i].at;
  }
  const forecast = chForecast({
    level,
    target,
    levelSince: chHistory.at(-1)?.at ?? null,
    finishAt: hallFinishAt(cards),
    averages: chAverages,
    now,
  });
  const goalReached =
    (target !== null && level !== null && level >= target) ||
    (cards.length > 0 && cards.every((c) => c.status === 'GoalReached'));
  const statusFor = row.status_since !== null ? now - row.status_since : 0;

  const stuck = cards.find((c) => c.status === 'Stuck');
  const lockedAt = cards.findIndex((c) => c.status === 'Locked');
  const locked = lockedAt >= 0 ? cards[lockedAt] : null;
  const short = cards.some((c) => c.status === 'Short') && statusFor > longBlock(turnGapMs);
  return {
    checked_at: row.checked_at,
    ...fresh,
    city_level: level,
    ch_target: target,
    profile: profile?.name ?? null,
    result: row.result,
    requirements_met_for: row.requirements_met_for,
    builders: cards,
    idle_builders: idleCounts(cards),
    goal_reached: goalReached,
    level_ups_per_day: rate,
    pace_early: pace ? pace.early : null,
    pace_days: pace ? pace.spanDays : 0, // how much history the pace is based on
    levels_7d: change(chHistory, now, 7)?.gain ?? 0,
    next_level: forecast.next,
    goal: forecast.goal,
    last_level_up_at: lastLevelUp,
    speedups_out_since: row.speedups_out_since,
    blocker: pickBlocker([
      stuck && blocker('stuck', 'alert', `Stuck${stuck.text ? ` · ${stuck.text}` : ''}`, row.status_since),
      locked &&
        Object.assign(blocker('locked', 'info', `Queue ${lockedAt + 1} locked`, row.status_since), {
          detail: locked.text,
        }),
      short && blocker('short', 'warning', 'Not enough resources', row.status_since),
      row.speedups_out_since && blocker('speedups_out', 'info', 'Out of speedups', row.speedups_out_since),
      fresh.stale && blocker('stale', 'warning', 'Not checked lately', row.checked_at),
      goalReached && blocker('goal_reached', 'good', 'Goal reached'),
    ]),
  };
}

// ── Research ─────────────────────────────────────────────────────────────────────────
// names: Map key -> { name, max_level, max_seen_on }; history: Map research key -> points.
function computeResearch(
  row,
  { now, turnGapMs = null, profile = null, names = new Map(), history = new Map() },
) {
  const fresh = freshness(row.checked_at, now, turnGapMs, row.next_check_at);
  const levels = parseJson(row.levels_json, {});
  const goals = profile?.goals || [];
  const nameOf = (key) => (key ? (names.get(key)?.name ?? null) : null);

  const path = Object.entries(levels).map(([key, level]) => {
    const n = names.get(key);
    const max = n?.max_level ?? null;
    return {
      key,
      name: n?.name ?? null,
      level,
      max_level: max,
      max_learning: max !== null && n.max_seen_on < 2,
      maxed: max !== null && level >= max,
    };
  });

  // Levels gained: summed over every research on the path.
  let gained14 = 0;
  let gained7 = 0;
  let span = 0;
  let early = null;
  for (const points of history.values()) {
    const c14 = change(points, now, PACE_WINDOW_DAYS.research);
    if (!c14) continue;
    gained14 += Math.max(0, c14.gain);
    gained7 += Math.max(0, change(points, now, 7).gain);
    span = Math.max(span, c14.spanDays);
    early = early === null ? c14.early : early && c14.early;
  }

  const running = row.state === 1 && (row.finish_at === null || row.finish_at > now);
  const blocked = [2, 3, 5].includes(row.state); // needs a requirement, short, screen problem
  const blockedFor = blocked && row.state_since !== null ? now - row.state_since : null;
  const idle = !running && row.state !== 4;
  const node = row.node_key;
  return {
    checked_at: row.checked_at,
    ...fresh,
    state: row.state,
    result: row.result,
    profile: profile?.name ?? null,
    goal_key: row.goal_key,
    goal_name: nameOf(row.goal_key),
    goal_index: goals.findIndex((g) => g.target === row.goal_key),
    goal_count: goals.length,
    node_key: node,
    node_name: nameOf(node),
    node_level: node && Number.isInteger(levels[node]) ? levels[node] : null,
    running,
    finish_at: row.finish_at,
    left_ms: running && row.finish_at !== null ? row.finish_at - now : null,
    idle,
    idle_reason: idleReason(idle, blocked),
    blocked_for_ms: blockedFor,
    path,
    path_total: path.length,
    path_known: path.filter((p) => p.max_level !== null).length,
    path_maxed: path.filter((p) => p.maxed).length,
    levels_done: path.reduce((n, p) => n + (Number.isInteger(p.level) ? p.level : 0), 0),
    levels_per_day: span > 0 ? gained14 / span : null,
    pace_early: early,
    pace_days: span,
    levels_7d: gained7,
    goal_reached: row.state === 4,
    speedups_out_since: row.speedups_out_since,
    blocker: pickBlocker([
      row.state === 5 && blocker('stuck', 'alert', 'Research screen problem', row.state_since),
      row.state === 2 &&
        blocker(
          'needs_requirement',
          blockedFor > REQUIREMENT_WARN_MS ? 'warning' : 'info',
          'Needs a requirement (usually Academy)',
          row.state_since,
        ),
      row.state === 3 &&
        blockedFor > longBlock(turnGapMs) &&
        blocker('short', 'warning', 'Not enough resources', row.state_since),
      row.speedups_out_since && blocker('speedups_out', 'info', 'Out of speedups', row.speedups_out_since),
      fresh.stale && blocker('stale', 'warning', 'Not checked lately', row.checked_at),
      row.state === 4 && blocker('goal_reached', 'good', 'Goal reached'),
    ]),
  };
}

// ── Training ─────────────────────────────────────────────────────────────────────────
const TROOP_ORDER = ['infantry', 'pikemen', 'archer', 'porter'];
const TROOP_NAMES = { infantry: 'Infantry', pikemen: 'Pikemen', archer: 'Archer', porter: 'Porter' };

function computeTroop(row, now, points) {
  const best = row.batch_size && row.batch_minutes ? (row.batch_size * 1440) / row.batch_minutes : null;
  const c = rises(points, now, PACE_WINDOW_DAYS.training);
  const real = perDay(c);
  const target = row.target;
  const done = target !== null && row.trained >= target;
  const running = row.state === 1 && row.finish_at !== null && row.finish_at > now;
  const idle = !done && !running;
  return {
    troop: row.troop,
    tier: row.tier,
    trained: row.trained,
    target,
    pct: target ? Math.min(1, row.trained / target) : null,
    state: row.state,
    state_since: row.state_since,
    result: row.result,
    batch_size: row.batch_size,
    batch_minutes: row.batch_minutes,
    running,
    left_ms: running ? row.finish_at - now : null,
    idle,
    idle_reason: idleReason(idle, row.state === 2 || row.state === 5), // short, no barracks
    done,
    real_per_day: real,
    best_per_day: best,
    queue_use: best && real !== null ? Math.min(1, Math.max(0, real) / best) : null,
    pace_early: c ? c.early : null,
    pace_days: c ? c.spanDays : 0,
    trained_7d: rises(points, now, 7)?.gain ?? 0,
    eta: eta(target !== null ? target - row.trained : null, real, c?.spanDays),
    checked_at: row.checked_at,
  };
}

// rows: this character's progress_training rows; history: Map troop -> points.
function computeTraining(rows, { now, turnGapMs = null, profile = null, history = new Map() }) {
  const troops = rows
    .map((r) => computeTroop(r, now, history.get(r.troop) || []))
    .sort((a, b) => TROOP_ORDER.indexOf(a.troop) - TROOP_ORDER.indexOf(b.troop));
  const checkedAt = rows.reduce(
    (m, r) => (r.checked_at !== null && r.checked_at > (m ?? 0) ? r.checked_at : m),
    null,
  );
  const nextCheck = rows.reduce(
    (m, r) => (r.next_check_at !== null && r.next_check_at > (m ?? 0) ? r.next_check_at : m),
    null,
  );
  const fresh = freshness(checkedAt, now, turnGapMs, nextCheck);
  const withBoth = troops.filter((t) => t.best_per_day && t.real_per_day !== null);
  const bestSum = withBoth.reduce((n, t) => n + t.best_per_day, 0);
  const missing = troops.filter((t) => t.state === 5);
  const shortLong = troops.find(
    (t) => t.state === 2 && t.state_since !== null && now - t.state_since > longBlock(turnGapMs),
  );
  const goalReached = troops.length > 0 && troops.every((t) => t.done);
  return {
    checked_at: checkedAt,
    ...fresh,
    profile: profile?.name ?? null,
    troops,
    idle_troops: idleCounts(troops),
    queue_use: bestSum
      ? Math.min(1, withBoth.reduce((n, t) => n + Math.max(0, t.real_per_day), 0) / bestSum)
      : null,
    trained_7d: troops.reduce((n, t) => n + t.trained_7d, 0),
    goal_reached: goalReached,
    blocker: pickBlocker([
      missing.length &&
        blocker(
          'building_missing',
          'alert',
          `Barracks missing · ${missing.map((t) => TROOP_NAMES[t.troop] || t.troop).join(', ')}`,
          Math.min(...missing.map((t) => t.state_since ?? now)),
        ),
      shortLong && blocker('short', 'warning', 'Not enough resources', shortLong.state_since),
      fresh.stale && blocker('stale', 'warning', 'Not checked lately', checkedAt),
      goalReached && blocker('goal_reached', 'good', 'Goal reached'),
    ]),
  };
}

module.exports = {
  computeBuild,
  computeResearch,
  computeTraining,
  pickBlocker,
  change,
  rises,
  eta,
  freshness,
  BLOCKER_ORDER,
  DAY_MS,
  HOUR_MS,
};
