-- ============================================================================
-- Migration Rollback: 20261117_001_initial_schema_rollback.sql
-- Description: Reverses 20261117_001_initial_schema.sql
-- Target Database: PostgreSQL 18.x (PostgreSQL 12+ compatible)
-- Status: MANUAL ROLLBACK ONLY (Do not execute unless explicitly rolling back)
-- ============================================================================
-- 
-- CAUTION: Executing this script drops all 13 attendance, biometric,
-- and authentication tables and permanently deletes all associated data.
-- ============================================================================

BEGIN;

-- Drop dependent transaction and audit tables first
DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS ingest_batches CASCADE;
DROP TABLE IF EXISTS period_locks CASCADE;
DROP TABLE IF EXISTS attendance_monthly CASCADE;
DROP TABLE IF EXISTS raw_biometric_punches CASCADE;
DROP TABLE IF EXISTS dat_import_batches CASCADE;
DROP TABLE IF EXISTS biometric_devices CASCADE;

-- Drop user accounts and employee roster
DROP TABLE IF EXISTS provisioned_users CASCADE;
DROP TABLE IF EXISTS org_employees CASCADE;

-- Drop RBAC tables
DROP TABLE IF EXISTS role_permissions CASCADE;
DROP TABLE IF EXISTS permissions CASCADE;
DROP TABLE IF EXISTS roles CASCADE;

-- Drop core tenant table
DROP TABLE IF EXISTS organizations CASCADE;

COMMIT;
