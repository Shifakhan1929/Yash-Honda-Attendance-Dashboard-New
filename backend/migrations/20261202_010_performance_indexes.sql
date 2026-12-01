-- ============================================================================
-- Migration: 20261202_010_performance_indexes.sql
-- Description: Non-blocking concurrent indexes for high-filter attendance,
--              employee, and biometric device queries.
-- Note: Intentionally omits BEGIN/COMMIT so CREATE INDEX CONCURRENTLY can run.
-- ============================================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_raw_punches_device_sn_time
  ON raw_biometric_punches (org_key, device_sn, punch_time DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_raw_punches_matched_emp
  ON raw_biometric_punches (org_key, matched_emp_key, punch_time DESC)
  WHERE matched_emp_key IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_org_employees_loc
  ON org_employees (org_key, loc);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_org_employees_org_sl_name
  ON org_employees (org_key, sl, name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attendance_monthly_emp_period
  ON attendance_monthly (org_key, emp_key, year DESC, month_idx DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_biometric_devices_org_loc
  ON biometric_devices (org_key, LOWER(location_name), created_at DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_provisioned_users_org_name
  ON provisioned_users (org_key, name);
