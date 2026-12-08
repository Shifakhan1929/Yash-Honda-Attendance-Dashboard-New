-- ============================================================================
-- Rollback: 20261208_013_whatsapp_bridge_rollback.sql
-- ============================================================================

BEGIN;

DROP INDEX IF EXISTS idx_wa_dispatch_org_created;
DROP INDEX IF EXISTS idx_wa_dispatch_ref_id;
DROP TABLE IF EXISTS whatsapp_dispatch_logs;
DROP TABLE IF EXISTS whatsapp_bridge_sessions;

COMMIT;
