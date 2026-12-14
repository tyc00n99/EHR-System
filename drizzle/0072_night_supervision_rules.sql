-- Night supervision awake/asleep lines (DHS-3945, effective 2026-04-01): S5135 UA U1, UA U2, UA UN U1, UA UN U2.
-- Additive. Adds the four EVV rules to every agency that already has its Minnesota rule set and lacks them;
-- a new agency gets them from MN_EVV_RULE_SEED. Nothing existing changes.
INSERT INTO "evv_service_rules" ("organization_id", "state", "service_code", "required_modifiers", "excluded_modifiers", "allow_additional_modifiers", "label", "unit_type", "shared_care", "effective_from", "source_url", "source_label", "source_effective_date")
SELECT o.organization_id, 'MN', 'S5135', n.mods, n.excl, true, n.label, 'fifteen_minute', n.shared, '2026-04-01',
  'https://mn.gov/dhs/partners-and-providers/news-initiatives-reports-workgroups/long-term-services-and-supports/evv/',
  'Minnesota DHS — Electronic visit verification: services that require EVV', '2026-04-01'
FROM (SELECT DISTINCT "organization_id" FROM "evv_service_rules") o
CROSS JOIN (VALUES
  (ARRAY['UA','U1']::text[], ARRAY['UN']::text[], 'Night supervision, 1:1 awake', false),
  (ARRAY['UA','U2']::text[], ARRAY['UN']::text[], 'Night supervision, 1:1 asleep', false),
  (ARRAY['UA','UN','U1']::text[], ARRAY[]::text[], 'Shared night supervision, 1:2 awake', true),
  (ARRAY['UA','UN','U2']::text[], ARRAY[]::text[], 'Shared night supervision, 1:2 asleep', true)
) AS n(mods, excl, label, shared)
WHERE NOT EXISTS (
  SELECT 1 FROM "evv_service_rules" r
  WHERE r."organization_id" = o.organization_id AND r."service_code" = 'S5135' AND r."required_modifiers" @> n.mods AND r."required_modifiers" <@ n.mods
);
