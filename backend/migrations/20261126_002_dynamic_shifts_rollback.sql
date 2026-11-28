-- ============================================================================
-- Rollback for 20261126_002_dynamic_shifts.sql
-- ============================================================================

DROP TABLE IF EXISTS org_shifts CASCADE;

ALTER TABLE org_employees DROP COLUMN IF EXISTS is_dynamic_shift;
ALTER TABLE org_employees DROP COLUMN IF EXISTS assigned_shift_id;
