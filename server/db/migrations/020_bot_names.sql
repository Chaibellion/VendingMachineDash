-- Plain names for the bot-status column and the "from the bot" source label, which were named
-- after an earlier bot. Same meaning.
ALTER TABLE servers RENAME COLUMN botdaddy_running TO bot_running;
UPDATE alerts SET source = 'bot' WHERE source = 'botdaddy';
UPDATE log_events SET source = 'bot' WHERE source = 'botdaddy';
