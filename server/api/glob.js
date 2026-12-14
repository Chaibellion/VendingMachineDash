'use strict';

// Minimal glob matcher for the "Louiz*" style bulk-assign pattern (Product Spec
// Section 14) — only * (any run of characters) and ? (one character) are
// supported, matched case-insensitively against the whole farm name.
function globToRegExp(pattern) {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

module.exports = { globToRegExp };
