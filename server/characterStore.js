'use strict';

// Which character a bot key is about. The bot writes "<Farm>/<slot>"; the
// slot is only a place in its list, and a character can move to another one. The character itself
// is known by its in-game ID. Every reader of bot keys (the log reader, the progress rows) asks
// here, so they always agree.
//
//   characters        one row per character ever seen on a farm; active = 0 once retired
//   character_slots   "<Farm>/<slot>" -> character, with the in-game ID last read there
//
// A slot seen before its ID is known gets a character without one; it takes the ID, or is merged
// into the character that already has it, when the ID arrives.

const { actionResults } = require('./actionResults');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NEW_FOR_MS = 48 * HOUR_MS; // marked New on Home
const RETIRE_AFTER_DAYS = 5; // not seen for this long
const RETIRE_AFTER_MS = RETIRE_AFTER_DAYS * DAY_MS;
// A farm paused for a week isn't a character gone: the farm must have been visited without it.
const RETIRE_MIN_VISITS = 3;
// On a farm known for less than this, every character is simply the farm's line-up, not "new".
const FARM_SETTLED_MS = DAY_MS;
// Played one after the other in the same visit, two slots are two characters, even when the bot read
// one ID for both (it happens when a switch fails). Only a run of such visits says the same of a slot
// the bot has just opened for a character it had misread.
const DISTINCT_VISITS = 1;
const DISTINCT_FROM_MISREAD_VISITS = 3;

// One character is on one farm. Farms that share an emulator can be played with the wrong account
// for a visit: the second farm's row for it stays switched off (a guest), with a warning. It is
// taken for a real move once only the new farm has played it for this long.
const MOVED_AFTER_MS = DAY_MS;
const GUEST_WARNING_GAP_MS = HOUR_MS / 2; // one warning per visit

// Everything filed under a character, besides action_results: one row per action, so two are combined.
const OWNED_TABLES = [
  'action_timings',
  'resource_snapshots',
  'character_routines',
  'farm_runs',
  'progress_build',
  'progress_research',
  'progress_training',
  'progress_history',
  'visit_windows',
];

// Names for a farm's characters, in order -> Map id -> name. One character goes by the farm's
// name, as everywhere else in the dashboard; several by their own.
function characterLabels(characters, farmName) {
  if (characters.length === 1) return new Map([[characters[0].id, farmName]]);
  // The bot misreads names, so two can come out the same: those get their number too.
  const named = (name) => characters.filter((c) => c.name === name).length;
  return new Map(
    characters.map((c, i) => {
      if (c.name && named(c.name) === 1) return [c.id, c.name];
      return [c.id, `${c.name || farmName} · char ${i + 1}`];
    }),
  );
}

// Marked "New": found on a known farm in the last 48 hours, not dismissed, its ID known.
const isNew = (c, now) => c.new_since != null && c.game_id != null && now - c.new_since < NEW_FOR_MS;

function statements(db) {
  return {
    slot: db.prepare('SELECT * FROM character_slots WHERE farm_id = ? AND slot = ?'),
    putSlot: db.prepare(
      `INSERT INTO character_slots (farm_id, slot, character_id, read_id, read_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(farm_id, slot) DO UPDATE SET
         character_id = excluded.character_id, read_id = excluded.read_id, read_at = excluded.read_at`,
    ),
    moveSlots: db.prepare('UPDATE character_slots SET character_id = ? WHERE character_id = ?'),
    get: db.prepare('SELECT * FROM characters WHERE id = ?'),
    byGameId: db.prepare('SELECT * FROM characters WHERE farm_id = ? AND game_id = ?'),
    active: db.prepare('SELECT * FROM active_characters WHERE farm_id = ? ORDER BY position'),
    positions: db.prepare('SELECT position FROM characters WHERE farm_id = ?'),
    farmSeen: db.prepare(
      'SELECT MIN(first_seen_at) AS first, MAX(last_seen_at) AS last FROM characters WHERE farm_id = ?',
    ),
    insert: db.prepare(
      `INSERT INTO characters (farm_id, position, updated_at, first_seen_at, last_seen_at, new_since)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    setGameId: db.prepare('UPDATE characters SET game_id = ? WHERE id = ?'),
    rename: db.prepare(
      'UPDATE characters SET name = ?, name_at = ? WHERE id = ? AND (name_at IS NULL OR name_at <= ?)',
    ),
    seen: db.prepare(
      'UPDATE characters SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)',
    ),
    activate: db.prepare('UPDATE characters SET active = 1, retired_at = NULL WHERE id = ?'),
    hide: db.prepare('UPDATE characters SET active = 0, new_since = NULL WHERE id = ?'),
    // The character with this ID on another farm the bot plays.
    owner: db.prepare(
      `SELECT c.*, f.name AS farm_name FROM active_characters c JOIN farms f ON f.id = c.farm_id
       WHERE c.game_id = ? AND c.farm_id <> ? AND f.active = 1 ORDER BY c.first_seen_at, c.id LIMIT 1`,
    ),
    playedSince: db.prepare(
      'SELECT MIN(started_at) AS at FROM character_routines WHERE character_id = ? AND started_at > ?',
    ),
    // Counted on two farms: the one found later, unless it is all its farm has.
    doubles: db.prepare(
      `SELECT c.* FROM active_characters c JOIN farms f ON f.id = c.farm_id
       WHERE f.active = 1 AND c.game_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM active_characters o JOIN farms g ON g.id = o.farm_id
                     WHERE o.game_id = c.game_id AND o.farm_id <> c.farm_id AND g.active = 1
                       AND (o.first_seen_at < c.first_seen_at
                            OR (o.first_seen_at = c.first_seen_at AND o.id < c.id)))
         AND EXISTS (SELECT 1 FROM active_characters m WHERE m.farm_id = c.farm_id AND m.id <> c.id)`,
    ),
    retire: db.prepare('UPDATE characters SET active = 0, retired_at = ?, new_since = NULL WHERE id = ?'),
    // A character whose slot once read an ID that turned out to be another one's.
    misread: db.prepare(
      `SELECT c.* FROM characters c
       JOIN character_slots s ON s.character_id = c.id
       JOIN characters o ON o.farm_id = c.farm_id AND o.game_id = s.read_id AND o.id <> c.id
       WHERE c.farm_id = @farm AND c.game_id IS NULL AND c.id <> @id AND o.id <> @id LIMIT 1`,
    ),
    // Parts that were only worked out (visitCharacters.js) prove nothing here.
    sharedVisits: db.prepare(
      `SELECT COUNT(DISTINCT a.run_id) AS n FROM character_routines a
       JOIN character_routines b ON b.run_id = a.run_id AND b.character_id = ?
       WHERE a.character_id = ? AND COALESCE(a.unsure, 0) = 0 AND COALESCE(b.unsure, 0) = 0`,
    ),
    absorb: db.prepare(
      `UPDATE characters AS i SET
         city_level = CASE WHEN COALESCE(f.city_level_at, 0) > COALESCE(i.city_level_at, 0) THEN f.city_level ELSE i.city_level END,
         city_level_at = NULLIF(MAX(COALESCE(f.city_level_at, 0), COALESCE(i.city_level_at, 0)), 0),
         tribe = CASE WHEN COALESCE(f.tribe_at, 0) > COALESCE(i.tribe_at, 0) THEN f.tribe ELSE i.tribe END,
         tribe_at = NULLIF(MAX(COALESCE(f.tribe_at, 0), COALESCE(i.tribe_at, 0)), 0),
         tribe_manual = COALESCE(i.tribe_manual, f.tribe_manual),
         ch_level = COALESCE(i.ch_level, f.ch_level),
         first_seen_at = MIN(COALESCE(i.first_seen_at, f.first_seen_at), COALESCE(f.first_seen_at, i.first_seen_at)),
         last_seen_at = MAX(COALESCE(i.last_seen_at, f.last_seen_at), COALESCE(f.last_seen_at, i.last_seen_at)),
         new_since = MIN(i.new_since, f.new_since)
       FROM characters AS f WHERE i.id = ? AND f.id = ?`,
    ),
    remove: db.prepare('DELETE FROM characters WHERE id = ?'),
    moveOwned: OWNED_TABLES.map((t) => db.prepare(`UPDATE ${t} SET character_id = ? WHERE character_id = ?`)),
    farm: db.prepare('SELECT name, server_id FROM farms WHERE id = ?'),
    alert: db.prepare(
      `INSERT INTO alerts (farm_id, server_id, type, message, level, source, created_at)
       VALUES (?, ?, ?, ?, 'warning', ?, ?)`,
    ),
    event: db.prepare(
      `INSERT INTO log_events (server_id, farm_id, source, type, level, message, ts, created_at)
       VALUES (@server, @farm, 'bot', @type, @level, @message, @ts, @ts)`,
    ),
    unseen: db.prepare(
      `SELECT c.* FROM active_characters c
       WHERE c.last_seen_at < @before
         AND EXISTS (SELECT 1 FROM active_characters o
                     WHERE o.farm_id = c.farm_id AND o.id <> c.id AND o.last_seen_at > c.last_seen_at)
         AND (SELECT COUNT(*) FROM farm_runs r
              WHERE r.farm_id = c.farm_id AND r.status <> 'aborted' AND r.ended_at IS NOT NULL
                AND r.started_at > c.last_seen_at) >= ${RETIRE_MIN_VISITS}`,
    ),
  };
}

function buildStore(db) {
  const s = statements(db);
  const results = actionResults(db);

  function labelOf(farmId, characterId) {
    const c = s.get.get(characterId);
    return (
      characterLabels(s.active.all(farmId), s.farm.get(farmId).name).get(characterId) ||
      c.name ||
      s.farm.get(farmId).name
    );
  }

  function create(farmId, slot, ts) {
    const taken = new Set(s.positions.all(farmId).map((r) => r.position));
    const position = taken.has(slot + 1) ? Math.max(...taken) + 1 : slot + 1;
    const { first } = s.farmSeen.get(farmId);
    const newSince = first !== null && ts - first >= FARM_SETTLED_MS ? ts : null;
    return Number(s.insert.run(farmId, position, ts, ts, ts, newSince).lastInsertRowid);
  }

  // Everything of `from` becomes `into`'s; `from` goes.
  function merge(from, into) {
    for (const move of s.moveOwned) move.run(into, from);
    results.merge(from, into);
    s.moveSlots.run(into, from);
    s.absorb.run(into, from);
    s.remove.run(from);
  }

  function logEvent(farmId, type, level, message, ts) {
    s.event.run({ server: s.farm.get(farmId).server_id, farm: farmId, type, level, message, ts });
  }

  function warnGuest(farmId, owner, ts) {
    const message = `Was playing ${owner.farm_name}'s character ${owner.name ?? ''}`.trim();
    logEvent(farmId, 'wrong_character', 'warning', `${message}; not counted on this farm`, ts);
  }

  // Has only this farm played it for a day? Then it has moved here.
  function hasMoved(guest, owner, ts) {
    const { at } = s.playedSince.get(guest.id, owner.last_seen_at ?? 0);
    return at !== null && ts - at >= MOVED_AFTER_MS;
  }

  // A switched-off character whose ID another farm has. Returns false once it has moved here.
  function touchGuest(guest, owner, ts) {
    if (hasMoved(guest, owner, ts)) {
      s.hide.run(owner.id);
      s.activate.run(guest.id);
      const message = `${guest.name ?? 'A character'} is played here now, no longer on ${owner.farm_name}`;
      logEvent(guest.farm_id, 'character_moved', 'success', message, ts);
      return false;
    }
    if (ts - (guest.last_seen_at ?? 0) >= GUEST_WARNING_GAP_MS) warnGuest(guest.farm_id, owner, ts);
    s.seen.run(ts, guest.id, ts);
    return true;
  }

  // Seen at `ts`: a retired character comes back, unless this is an old reading.
  function touch(characterId, ts) {
    let c = s.get.get(characterId);
    const owner = !c.active && c.game_id ? s.owner.get(c.game_id, c.farm_id) : undefined;
    if (owner) {
      if (touchGuest(c, owner, ts)) return;
      c = s.get.get(characterId);
    }
    if (!c.active) {
      const { last } = s.farmSeen.get(c.farm_id);
      if (ts <= (c.retired_at ?? 0) || ts < (last ?? 0) - RETIRE_AFTER_MS) return;
      s.activate.run(characterId);
      if (c.retired_at !== null) {
        logEvent(c.farm_id, 'character_back', 'success', `${labelOf(c.farm_id, characterId)} is back`, ts);
      }
    }
    s.seen.run(ts, characterId, ts);
  }

  const areDistinct = (a, b, visits = DISTINCT_VISITS) => s.sharedVisits.get(a, b).n >= visits;

  function announce(farmId, characterId, name, ts) {
    if (s.get.get(characterId).new_since === null) return;
    const message = `New character found: ${name || 'name not read'}`;
    s.alert.run(farmId, s.farm.get(farmId).server_id, 'character_new', message, 'bot', ts);
  }

  // The bot read one ID for two characters, then found the second one's own and gave it a new
  // slot: the same character, so `id` joins it and its history goes on. Returns the one that stays.
  function joinMisread(farmId, id, gameId) {
    const twin = s.misread.get({ farm: farmId, id });
    if (!twin || areDistinct(twin.id, id, DISTINCT_FROM_MISREAD_VISITS)) return id;
    merge(id, twin.id);
    s.setGameId.run(gameId, twin.id);
    return twin.id;
  }

  // The first time this farm shows this ID.
  function takeNewId(farmId, slot, current, gameId, name, ts) {
    const id = current && !current.game_id ? current.id : create(farmId, slot, ts);
    const owner = s.owner.get(gameId, farmId);
    if (owner) {
      s.setGameId.run(gameId, id);
      s.hide.run(id);
      warnGuest(farmId, owner, ts);
      s.seen.run(ts, id, ts); // warned for this visit
      return id;
    }
    const joined = joinMisread(farmId, id, gameId);
    if (joined !== id) return joined;
    s.setGameId.run(gameId, id);
    announce(farmId, id, name, ts);
    return id;
  }
  // An ID this farm's `known` character already has, read in a slot now holding `current`.
  function takeKnownId(known, current) {
    if (!current || current.id === known.id || current.game_id) {
      return joinMisread(known.farm_id, known.id, known.game_id);
    }
    if (areDistinct(current.id, known.id)) return null; // both play every visit: a misread ID
    merge(current.id, known.id);
    return joinMisread(known.farm_id, known.id, known.game_id);
  }

  // Another farm's ID never takes over a slot of this farm's own character (the bot goes by the
  // slot for the next 20 visits or so), nor the only character a farm has.
  function keepsSlot(farmId, current, known, gameId) {
    if (!current || current.id === known?.id || known?.active) return null;
    const own = current.game_id || (current.active && s.active.all(farmId).length === 1);
    return (own && s.owner.get(gameId, farmId)) || null;
  }

  const store = {
    lookup: (farmId, slot) => s.slot.get(farmId, slot)?.character_id ?? null,

    // The character in a slot, made when the slot is new.
    characterFor(farmId, slot, ts) {
      const known = store.lookup(farmId, slot);
      if (known !== null) return known;
      const id = create(farmId, slot, ts);
      s.putSlot.run(farmId, slot, id, null, null);
      return id;
    },

    touch,

    // The bot read an in-game ID (and name) in a slot. Older readings than the slot's are ignored.
    identify(farmId, slot, gameId, name, ts) {
      const row = s.slot.get(farmId, slot);
      if (row && row.read_at !== null && row.read_at >= ts) return row.character_id;
      const current = row ? s.get.get(row.character_id) : null;
      const known = s.byGameId.get(farmId, gameId);
      const owner = keepsSlot(farmId, current, known, gameId);
      if (owner) {
        warnGuest(farmId, owner, ts);
        s.putSlot.run(farmId, slot, current.id, gameId, ts);
        return current.id;
      }
      const id = known ? takeKnownId(known, current) : takeNewId(farmId, slot, current, gameId, name, ts);
      if (id === null) {
        s.putSlot.run(farmId, slot, current.id, gameId, ts);
        return current.id;
      }
      s.putSlot.run(farmId, slot, id, gameId, ts);
      if (name) s.rename.run(name, ts, id, ts);
      touch(id, ts);
      return id;
    },

    // How to name a slot's character in an alert: null on a one-character farm.
    nameInMessage(farmId, slot) {
      const id = store.lookup(farmId, slot);
      const active = s.active.all(farmId);
      if (id === null || active.length < 2) return null;
      return characterLabels(active, s.farm.get(farmId).name).get(id) ?? null;
    },

    // Switches off the later row of a character counted on two farms. Returns how many.
    settleDoubles(now) {
      const doubles = s.doubles.all();
      for (const c of doubles) {
        warnGuest(c.farm_id, s.owner.get(c.game_id, c.farm_id), now);
        s.hide.run(c.id);
      }
      return doubles.length;
    },

    // Switches off characters not seen for 5 days while their farm was visited. Returns how many.
    retireUnseen(now) {
      const gone = s.unseen.all({ before: now - RETIRE_AFTER_MS });
      for (const c of gone) {
        const farm = s.farm.get(c.farm_id);
        const message = `Character retired: ${labelOf(c.farm_id, c.id)}, not seen for ${RETIRE_AFTER_DAYS} days`;
        s.retire.run(now, c.id);
        s.alert.run(c.farm_id, farm.server_id, 'character_retired', message, 'dashboard', now);
      }
      return gone.length;
    },
  };
  return store;
}

const stores = new WeakMap();
function characterStore(db) {
  if (!stores.has(db)) stores.set(db, buildStore(db));
  return stores.get(db);
}

module.exports = { characterStore, characterLabels, isNew, NEW_FOR_MS, RETIRE_AFTER_MS };
