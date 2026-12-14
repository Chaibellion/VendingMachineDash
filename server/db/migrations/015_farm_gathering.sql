-- Each account's gather setting from Vending Machine (settings.json → Accounts[].Gathering),
-- sent by the shipper's /ingest/profile push: {"mode":"Lowest","no_gold":true,"resources":[…]}.
-- Shown in the Resources page's Gathering column ("Gather lowest except gold").
ALTER TABLE farms ADD COLUMN gathering_json TEXT;
