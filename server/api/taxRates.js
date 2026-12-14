'use strict';

// Supply tax by CH level. The rates themselves are game rules, kept in server/settings.js.
const { TAX_RATES_BY_CH_LEVEL, LOWEST_TAXED_CH_LEVEL } = require('../settings');

function taxRateForChLevel(chLevel) {
  if (Number.isInteger(chLevel) && chLevel >= 1 && chLevel < LOWEST_TAXED_CH_LEVEL) {
    return TAX_RATES_BY_CH_LEVEL[LOWEST_TAXED_CH_LEVEL];
  }
  return TAX_RATES_BY_CH_LEVEL[chLevel] ?? null; // null = unset/unknown CH level, not zero tax
}

function applyTax(chLevel, grossAmount) {
  const rate = taxRateForChLevel(chLevel);
  if (rate === null || grossAmount == null) return null;
  return Math.round(grossAmount * (1 - rate));
}

module.exports = { TAX_RATES_BY_CH_LEVEL, taxRateForChLevel, applyTax };
