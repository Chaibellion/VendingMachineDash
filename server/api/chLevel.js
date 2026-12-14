'use strict';

// The Chief's Hall (CH) level shown on Home and Resources (tax), in this order (owner,
// 2026-12-11):
//   1. the bot's Build check (progress_build.city_level, newest check), which every farm with
//      Build on reports, including tabs that don't run Resource Count (Snailsies);
//   2. the bot's Resource Count line ("… city level N …": farms/characters.city_level);
//   3. the hand-entered level (ch_level).
// A one-character farm's Build rows have no character; a two-character farm's rows name the
// character. Both SQL snippets are scalar expressions for a SELECT list.

// For `FROM farms f`.
const FARM_CH_SQL = `COALESCE(
  (SELECT pb.city_level FROM progress_build pb
    WHERE pb.farm_id = f.id AND pb.character_id IS NULL AND pb.city_level IS NOT NULL
    ORDER BY pb.checked_at DESC LIMIT 1),
  f.city_level, f.ch_level)`;

// For `FROM active_characters c` (or `characters c`).
const CHARACTER_CH_SQL = `COALESCE(
  (SELECT pb.city_level FROM progress_build pb
    WHERE pb.character_id = c.id AND pb.city_level IS NOT NULL
    ORDER BY pb.checked_at DESC LIMIT 1),
  c.city_level, c.ch_level)`;

module.exports = { FARM_CH_SQL, CHARACTER_CH_SQL };
