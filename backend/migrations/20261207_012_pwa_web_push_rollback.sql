-- ============================================================================
-- ROLLBACK: 20261207_012_pwa_web_push_rollback.sql
-- Drops only objects created by 20261207_012_pwa_web_push.sql safely (RESTRICT).
-- ============================================================================

BEGIN;

DROP INDEX IF EXISTS idx_push_deliveries_org_created;
DROP INDEX IF EXISTS idx_pwa_push_org_role;
DROP INDEX IF EXISTS idx_pwa_push_org_user;
DROP INDEX IF EXISTS idx_pwa_push_org_emp;

DROP TABLE IF EXISTS push_notification_deliveries RESTRICT;
DROP TABLE IF EXISTS pwa_push_subscriptions RESTRICT;

COMMIT;
