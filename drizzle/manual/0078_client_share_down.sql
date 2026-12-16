-- Rollback for 0078_client_share. Then delete 0078's row from drizzle.__drizzle_migrations
-- and its entry in drizzle/meta/_journal.json. Nothing else references these tables.
DROP TABLE IF EXISTS "client_share_views";
DROP TABLE IF EXISTS "client_share_links";
