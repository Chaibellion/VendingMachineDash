'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;

// The time ranges the pages offer, in ms.
const PERIODS_MS = {
  '24h': DAY_MS,
  '48h': 2 * DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
  '90d': 90 * DAY_MS,
};
// The same, and `all`: everything that is kept.
const RANGE_MS = { ...PERIODS_MS, all: null };

module.exports = { DAY_MS, PERIODS_MS, RANGE_MS };
