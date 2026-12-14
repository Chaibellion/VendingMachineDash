-- The one server row every farm belongs to (the shipper sends server_id 'main'). Created here so
-- a new install needs no separate `npm run seed` step (docs/External_Sharing_Plan.md T4). Does
-- nothing on a database that already has it.
INSERT INTO servers (id, name, created_at)
VALUES ('main', 'Main Server', CAST(strftime('%s', 'now') AS INTEGER) * 1000)
ON CONFLICT(id) DO NOTHING;
