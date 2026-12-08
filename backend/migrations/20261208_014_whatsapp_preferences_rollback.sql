-- ============================================================================
-- Rollback: 20261208_014_whatsapp_preferences_rollback.sql
-- ============================================================================

BEGIN;

DROP INDEX IF EXISTS idx_wa_dispatch_dedup;
DROP INDEX IF EXISTS idx_wa_emp_pref_org_user;
DROP INDEX IF EXISTS idx_wa_emp_pref_org_emp;
DROP TABLE IF EXISTS whatsapp_employee_preferences;

COMMIT;
