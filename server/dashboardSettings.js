'use strict';

// The numbers an admin can change on the Bot & alerts page ("Alert settings"), kept in the
// dashboard_settings table (migration 033). Add one here and it shows on the page by itself.
const SETTINGS = {
  // A farm with this many recoveries in the last 24 hours raises an alert (alertsEngine.js). 3 by
  // default: about 1 or 2 alerts a day on the December 2026 logs.
  recovery_alert_count: {
    label: 'Many recoveries: alert from',
    unit: 'in 24 hours, per farm',
    default: 3,
    min: 1,
    max: 100,
  },
};

function dashboardSettings(db) {
  const read = db.prepare('SELECT value FROM dashboard_settings WHERE key = ?');
  const write = db.prepare(
    `INSERT INTO dashboard_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const get = (key) => read.get(key)?.value ?? SETTINGS[key].default;
  return {
    get,
    list: () => Object.entries(SETTINGS).map(([key, s]) => ({ key, ...s, value: get(key) })),
    // Returns what is wrong with the value, or null once it is saved.
    set(key, value, now = Date.now()) {
      const { min, max } = SETTINGS[key];
      if (!Number.isInteger(value) || value < min || value > max)
        return `must be a whole number from ${min} to ${max}`;
      write.run(key, value, now);
      return null;
    },
  };
}

module.exports = { SETTINGS, dashboardSettings };
