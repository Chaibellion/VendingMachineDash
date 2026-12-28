'use strict';

// What every page says about a farm's characters. Readers take them from the
// active_characters view; names come from server/characterStore.js.

const { characterLabels, isNew } = require('../characterStore');

// The shared fields of a character's row. `characters` are the farm's active ones, in order.
function characterFields(c, characters, farmName, now) {
  return {
    is_character: characters.length > 1, // one of several: the page shows how many
    character_id: c.id,
    character_position: c.position,
    character_name: c.name,
    character_count: characters.length,
    is_new: isNew(c, now),
    name: characterLabels(characters, farmName).get(c.id),
  };
}

module.exports = { characterFields };
