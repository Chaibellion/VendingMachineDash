-- Vending Machine action keys are now the bot's own action names (server/vendingActions.js),
-- so actions it adds later need no code change. Timings recorded by the first version of
-- the log reader used FarmDash-style keys; this renames them so no history is split.
-- Only keys that reader wrote are touched (BotDaddy never used these on this database).
UPDATE action_timings SET action_key = 'mail' WHERE action_key = 'collect_mail';
UPDATE action_timings SET action_key = 'gifts' WHERE action_key = 'tribe_gifts';
UPDATE action_timings SET action_key = 'tech' WHERE action_key = 'tribe_tech';
UPDATE action_timings SET action_key = 'summon' WHERE action_key = 'hero_summon';
UPDATE action_timings SET action_key = 'mine' WHERE action_key = 'tribe_mine';
UPDATE action_timings SET action_key = 'build' WHERE action_key = 'upgrade';
UPDATE action_timings SET action_key = 'codes' WHERE action_key = 'gift_codes';
UPDATE action_timings SET action_key = 'tribeshop' WHERE action_key = 'tribe_shop';
UPDATE action_timings SET action_key = 'prosperityshop' WHERE action_key = 'prosperity_shop';
