-- Rollback for 20261127_005_shift_division_multi_assign.sql
DROP TABLE IF EXISTS employee_shift_schedules;
DROP TABLE IF EXISTS employee_shifts;
ALTER TABLE org_shifts DROP COLUMN IF EXISTS early_grace_minutes;
ALTER TABLE org_shifts DROP COLUMN IF EXISTS grace_minutes;
