-- ============================================================================
-- Yash Honda Attendance Management System - Dynamic Shifts Migration
-- Migration: 20261126_002_dynamic_shifts.sql
-- Purpose:
--   1. Create org_shifts table for configurable organization-level shifts.
--   2. Add is_dynamic_shift and assigned_shift_id to org_employees.
--   3. Seed standard shifts (General 09:30-18:30, Morning 09:00-18:00, Early 08:00-17:00).
--   4. Backfill existing employees with safe default shift (is_dynamic_shift = FALSE).
-- 100% Non-destructive & Backward Compatible.
-- ============================================================================

-- 1. Create org_shifts table
CREATE TABLE IF NOT EXISTS org_shifts (
  shift_id VARCHAR(50) NOT NULL,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  start_time VARCHAR(10) NOT NULL, -- "HH:mm" 24h format, e.g. "09:30"
  end_time VARCHAR(10) NOT NULL,   -- "HH:mm" 24h format, e.g. "18:30"
  required_hours NUMERIC(4, 2) NOT NULL DEFAULT 9.00,
  break_minutes INT NOT NULL DEFAULT 60,
  break_policy VARCHAR(50) NOT NULL DEFAULT 'inclusive', -- 'inclusive', 'exclusive'
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, shift_id)
);

CREATE INDEX IF NOT EXISTS idx_org_shifts_org_active ON org_shifts (org_key, is_active);
CREATE INDEX IF NOT EXISTS idx_org_shifts_org_default ON org_shifts (org_key, is_default);

-- 2. Enhance org_employees with dynamic shift columns
ALTER TABLE org_employees ADD COLUMN IF NOT EXISTS is_dynamic_shift BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE org_employees ADD COLUMN IF NOT EXISTS assigned_shift_id VARCHAR(50);

-- Index for quick shift lookups
CREATE INDEX IF NOT EXISTS idx_org_employees_shift_id ON org_employees (org_key, assigned_shift_id);

-- 3. Seed default shifts for yashhonda and all existing organizations
INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_general',
  o.org_key,
  'General Shift',
  '09:30',
  '18:30',
  9.00,
  60,
  'inclusive',
  TRUE,
  TRUE,
  '{"description": "Standard Yash Honda 9-hour working shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_morning',
  o.org_key,
  'Morning Shift',
  '09:00',
  '18:00',
  9.00,
  60,
  'inclusive',
  TRUE,
  FALSE,
  '{"description": "Morning 9-hour working shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_early',
  o.org_key,
  'Early Shift',
  '08:00',
  '17:00',
  9.00,
  60,
  'inclusive',
  TRUE,
  FALSE,
  '{"description": "Early 9-hour working shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

-- 4. Backfill existing employees without an assigned_shift_id
UPDATE org_employees
SET assigned_shift_id = 'shift_general',
    is_dynamic_shift = COALESCE(is_dynamic_shift, FALSE),
    shift = CASE WHEN shift IS NULL OR shift = '' THEN '09:30 - 18:30' ELSE shift END,
    updated_at = NOW()
WHERE assigned_shift_id IS NULL;
