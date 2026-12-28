'use strict';

// The Chief's Hall (CH) level shown on Home and Resources (tax), in this order:
//   1. the bot's Build check (progress_build.city_level, newest check), which every farm with
//      Build on reports, including tabs that don't run Resource Count;
//   2. the bot's Resource Count line ("… city level N …": characters.city_level);
//   3. the hand-entered level (ch_level; the farm's when the character has none).
// FARM_CH_SQL is the farm's own: the hand-entered level, and what was read before the farm had
// character rows (on a farm with characters, a check that is nobody's is one of theirs, but not known
// whose: visitCharacters.js). Both SQL snippets are scalar expressions for a SELECT list.

// For `FROM farms f`.
// What the bot read; NULL when only a hand-entered level can be shown.
const FARM_CH_READ_SQL = `COALESCE(
  (SELECT pb.city_level FROM progress_build pb
    WHERE pb.farm_id = f.id AND pb.character_id IS NULL AND pb.city_level IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM active_characters ac WHERE ac.farm_id = f.id)
    ORDER BY pb.checked_at DESC LIMIT 1),
  f.city_level)`;
const FARM_CH_SQL = `COALESCE(${FARM_CH_READ_SQL}, f.ch_level)`;

// For `FROM active_characters c` (or `characters c`).
const CHARACTER_CH_SQL = `COALESCE(
  (SELECT pb.city_level FROM progress_build pb
    WHERE pb.character_id = c.id AND pb.city_level IS NOT NULL
    ORDER BY pb.checked_at DESC LIMIT 1),
  c.city_level, c.ch_level)`;

module.exports = { FARM_CH_READ_SQL, FARM_CH_SQL, CHARACTER_CH_SQL };
