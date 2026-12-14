'use strict';

const { globToRegExp } = require('./glob');

// Auto-hide pattern matcher, shared by the ingest upsert (hide a farm the first
// time it is seen) and the operator API (hide existing farms when a pattern is
// added). Patterns use the same glob syntax as bulk-assign — see glob.js.
function loadHiddenMatcher(db) {
  const rows = db.prepare('SELECT pattern FROM hidden_patterns').all();
  if (rows.length === 0) return () => false;
  const regexes = rows.map((row) => globToRegExp(row.pattern));
  return (name) => regexes.some((re) => re.test(name));
}

module.exports = { loadHiddenMatcher };
