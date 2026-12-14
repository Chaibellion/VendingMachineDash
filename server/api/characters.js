'use strict';

// Shared rules for two-character farms (docs/Characters.md). Readers take characters from
// the active_characters view; this names them the same way on every page.

// A character's display name: its own name, else the farm's name for the first character
// and "<farm> · 2nd" for the second, until the bot's log names it.
function characterLabel(character, farmName) {
  if (!character) return farmName;
  if (character.name) return character.name;
  return character.position === 2 ? `${farmName} · 2nd` : farmName;
}

module.exports = { characterLabel };
