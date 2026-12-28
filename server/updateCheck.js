'use strict';

// "Is there a newer version?" for installs of the public template: asks GitHub once a day for the
// newest release. It only looks; updating stays the user's choice (Update.cmd). Off when there is no
// release.json (a copy that isn't a release) and with UPDATE_CHECK=off in .env.

const fs = require('fs');
const path = require('path');
const { version } = require('./version');

const ROOT = path.join(__dirname, '..');
const HOUR_MS = 60 * 60 * 1000;
const CHECK_MS = 24 * HOUR_MS;
const RETRY_MS = HOUR_MS; // after GitHub didn't answer
const TICK_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const NOTES_MAX = 5000;

// Which GitHub repo the updates come from (the export writes it), or null when there is none.
function updateRepo(root = ROOT, env = process.env) {
  if (/^(off|0|false|no)$/i.test((env.UPDATE_CHECK || '').trim())) return null;
  try {
    const { repo } = JSON.parse(fs.readFileSync(path.join(root, 'release.json'), 'utf8'));
    return /^[\w.-]+\/[\w.-]+$/.test(repo) && repo !== 'OWNER/REPO' ? repo : null;
  } catch {
    return null;
  }
}

function parseVersion(text) {
  const m = String(text).match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/);
  return m && { numbers: m.slice(1, 4).map(Number), pre: m[4] ? m[4].split('.') : null };
}

// Semantic Versioning order: 1.0.0-rc.2 < 1.0.0-rc.10 < 1.0.0 < 1.0.1. False for anything unreadable.
function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] > b.numbers[i];
  if (!a.pre || !b.pre) return !a.pre && !!b.pre;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const [x, y] = [a.pre[i], b.pre[i]];
    if (x === y) continue;
    if (x === undefined || y === undefined) return y === undefined;
    const [xNumber, yNumber] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (xNumber && yNumber) return Number(x) > Number(y);
    return xNumber === yNumber ? x > y : yNumber; // a number comes before a word
  }
  return false;
}

// The newest published release, or null when nothing has been published yet.
async function newestRelease(repo, fetchFn = fetch) {
  const res = await fetchFn(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers: { 'User-Agent': 'VendingDash-update-check', Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const release = await res.json();
  const latest = String(release.tag_name || '').replace(/^v/, '');
  if (!parseVersion(latest)) throw new Error('the newest release has no readable version');
  return { latest, notes: String(release.body || '').slice(0, NOTES_MAX) };
}

// Checks at once and then daily, until stop(). It counts by the clock, so a PC that slept checks when
// it wakes. available() is the newer version, or null.
function watchUpdates({
  repo = updateRepo(),
  current = version,
  folder = ROOT,
  clock = Date.now,
  fetchFn = fetch,
} = {}) {
  let found = null;
  let nextAt = 0;
  let failing = false;
  async function tick() {
    if (!repo || clock() < nextAt) return;
    nextAt = clock() + RETRY_MS; // also keeps a slow answer from being asked for twice
    try {
      const release = await newestRelease(repo, fetchFn);
      found = release && isNewer(release.latest, current) ? { current, ...release, folder } : null;
      nextAt = clock() + CHECK_MS;
      failing = false;
    } catch (err) {
      // Said once, not every hour on a PC without internet.
      if (!failing)
        console.error(`${new Date(clock()).toISOString()} could not check for updates: ${err.message}`);
      failing = true;
    }
  }
  const timer = repo ? setInterval(tick, TICK_MS) : null;
  timer?.unref(); // never keeps the program running by itself
  const checked = tick();
  return { available: () => found, tick, checked, stop: () => clearInterval(timer) };
}

module.exports = { updateRepo, isNewer, watchUpdates };
