-- Old product names out of the data (docs/Code_Review.md step 10, N1): the bot-status column
-- and the "from the bot" source label were named after BotDaddy, the bot this dashboard was
-- first built for. Same meaning, plain names.
ALTER TABLE servers RENAME COLUMN botdaddy_running TO bot_running;
UPDATE alerts SET source = 'bot' WHERE source = 'botdaddy';
UPDATE log_events SET source = 'bot' WHERE source = 'botdaddy';
