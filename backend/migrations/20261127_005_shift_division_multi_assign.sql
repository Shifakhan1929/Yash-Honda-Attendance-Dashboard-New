-- ============================================================================
-- Yash Honda Attendance Management System - Shift Division & Multi-Shift Assignment
-- Migration: 20261127_005_shift_division_multi_assign.sql
-- Purpose:
--   1. Add grace_minutes and early_grace_minutes columns to org_shifts.
--   2. Seed additional configurable shift definitions (preserving 09:30-18:30,
--      09:00-18:00, 08:00-17:00 and adding 10:00-19:00 + 4 more shifts = 8 total).
--   3. Create employee_shifts table supporting up to 3 shifts per employee
--      with slot_order (1-3), is_primary, and applicable_days (weekday array).
--   4. Create employee_shift_schedules table for date-specific shift allocation.
--   5. Backfill employee_shifts from existing org_employees.assigned_shift_id
--      without altering any existing shift or attendance data.
-- 100% Non-destructive & Idempotent.
-- ============================================================================

-- 1. Add grace_minutes and early_grace_minutes to org_shifts
ALTER TABLE org_shifts ADD COLUMN IF NOT EXISTS grace_minutes INT NOT NULL DEFAULT 5;
ALTER TABLE org_shifts ADD COLUMN IF NOT EXISTS early_grace_minutes INT NOT NULL DEFAULT 5;

-- 2. Seed additional standard shifts (preserving existing shifts untouched)
INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_showroom',
  o.org_key,
  'Showroom Shift',
  '10:00',
  '19:00',
  9.00,
  60,
  'inclusive',
  5,
  5,
  TRUE,
  FALSE,
  '{"description": "Standard Showroom 10:00 AM - 07:00 PM shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_midday',
  o.org_key,
  'Mid-Day Shift',
  '11:00',
  '20:00',
  9.00,
  60,
  'inclusive',
  5,
  5,
  TRUE,
  FALSE,
  '{"description": "Mid-Day 11:00 AM - 08:00 PM shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_afternoon',
  o.org_key,
  'Afternoon Shift',
  '12:00',
  '21:00',
  9.00,
  60,
  'inclusive',
  5,
  5,
  TRUE,
  FALSE,
  '{"description": "Afternoon 12:00 PM - 09:00 PM shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_evening',
  o.org_key,
  'Evening Shift',
  '13:00',
  '22:00',
  9.00,
  60,
  'inclusive',
  5,
  5,
  TRUE,
  FALSE,
  '{"description": "Evening 01:00 PM - 10:00 PM shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

INSERT INTO org_shifts (shift_id, org_key, name, start_time, end_time, required_hours, break_minutes, break_policy, grace_minutes, early_grace_minutes, is_active, is_default, config, created_at, updated_at)
SELECT
  'shift_closing',
  o.org_key,
  'Closing Shift',
  '14:00',
  '23:00',
  9.00,
  60,
  'inclusive',
  5,
  5,
  TRUE,
  FALSE,
  '{"description": "Late Closing 02:00 PM - 11:00 PM shift"}'::jsonb,
  NOW(),
  NOW()
FROM organizations o
ON CONFLICT (org_key, shift_id) DO NOTHING;

-- 3. Create employee_shifts table (up to 3 shifts per employee, no duplicates)
CREATE TABLE IF NOT EXISTS employee_shifts (
  org_key VARCHAR(50) NOT NULL,
  emp_key VARCHAR(100) NOT NULL,
  shift_id VARCHAR(50) NOT NULL,
  slot_order INT NOT NULL DEFAULT 1 CHECK (slot_order BETWEEN 1 AND 3),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  applicable_days JSONB NOT NULL DEFAULT '[0,1,2,3,4,5,6]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, emp_key, shift_id),
  CONSTRAINT uq_employee_shifts_slot UNIQUE (org_key, emp_key, slot_order),
  FOREIGN KEY (org_key, emp_key) REFERENCES org_employees(org_key, emp_key) ON DELETE CASCADE,
  FOREIGN KEY (org_key, shift_id) REFERENCES org_shifts(org_key, shift_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_employee_shifts_emp ON employee_shifts (org_key, emp_key, slot_order);
CREATE INDEX IF NOT EXISTS idx_employee_shifts_shift ON employee_shifts (org_key, shift_id);

-- 4. Create employee_shift_schedules table (date-specific shift allocation)
CREATE TABLE IF NOT EXISTS employee_shift_schedules (
  org_key VARCHAR(50) NOT NULL,
  emp_key VARCHAR(100) NOT NULL,
  schedule_date DATE NOT NULL,
  shift_id VARCHAR(50) NOT NULL,
  notes TEXT DEFAULT '',
  assigned_by VARCHAR(100) DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, emp_key, schedule_date),
  FOREIGN KEY (org_key, emp_key) REFERENCES org_employees(org_key, emp_key) ON DELETE CASCADE,
  FOREIGN KEY (org_key, shift_id) REFERENCES org_shifts(org_key, shift_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_employee_shift_schedules_date ON employee_shift_schedules (org_key, schedule_date);
CREATE INDEX IF NOT EXISTS idx_employee_shift_schedules_emp ON employee_shift_schedules (org_key, emp_key, schedule_date);

-- 5. Backfill employee_shifts from existing org_employees.assigned_shift_id
INSERT INTO employee_shifts (org_key, emp_key, shift_id, slot_order, is_primary, applicable_days, created_at, updated_at)
SELECT
  e.org_key,
  e.emp_key,
  s.shift_id,
  1,
  TRUE,
  '[0,1,2,3,4,5,6]'::jsonb,
  NOW(),
  NOW()
FROM org_employees e
JOIN org_shifts s
  ON s.org_key = e.org_key
 AND s.shift_id = COALESCE(NULLIF(e.assigned_shift_id, ''), 'shift_general')
ON CONFLICT (org_key, emp_key, shift_id) DO NOTHING;
