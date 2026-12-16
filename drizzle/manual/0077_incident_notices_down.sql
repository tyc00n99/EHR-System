-- Rollback for 0077_incident_notices. Then delete 0077's row from drizzle.__drizzle_migrations
-- and its entry in drizzle/meta/_journal.json. Nothing else references these tables.
DROP TABLE IF EXISTS "incident_follow_ups";
DROP TABLE IF EXISTS "incident_notices";
DROP TABLE IF EXISTS "incident_reports";
