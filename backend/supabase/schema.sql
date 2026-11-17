-- Yash Honda Enterprise Attendance Suite - Supabase PostgreSQL Schema
-- Run this once in Supabase Dashboard -> SQL Editor

CREATE TABLE IF NOT EXISTS organizations (
  org_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  company_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  locations JSONB,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO organizations (org_key, label)
VALUES
  ('yashhonda', 'Yash Honda'),
  ('hairport', 'Hairport'),
  ('investment', 'Investment Ventures')
ON CONFLICT (org_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS org_employees (
  org_key TEXT NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key TEXT NOT NULL,
  sl INT DEFAULT 1,
  punc TEXT DEFAULT '',
  name TEXT NOT NULL,
  dept_id TEXT NOT NULL DEFAULT 'dept-general',
  dept_name TEXT NOT NULL DEFAULT 'GENERAL',
  badge_color TEXT NOT NULL DEFAULT 'bg-indigo-600',
  desig TEXT DEFAULT '',
  loc TEXT DEFAULT 'ALL',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  doj TEXT DEFAULT '',
  dob TEXT DEFAULT '',
  dob_month TEXT DEFAULT '',
  shift TEXT DEFAULT '',
  source TEXT DEFAULT '',
  eme_person TEXT DEFAULT '',
  eme_contact TEXT DEFAULT '',
  salary NUMERIC DEFAULT 0,
  new_joiner BOOLEAN DEFAULT FALSE,
  master_overrides JSONB DEFAULT '{}'::jsonb,
  extra_meta JSONB DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, emp_key)
);

CREATE INDEX IF NOT EXISTS idx_org_employees_dept ON org_employees (org_key, dept_id, sl);
CREATE INDEX IF NOT EXISTS idx_org_employees_phone ON org_employees (phone);

CREATE TABLE IF NOT EXISTS attendance_monthly (
  org_key TEXT NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key TEXT NOT NULL,
  year INT NOT NULL,
  month_idx INT NOT NULL CHECK (month_idx >= 0 AND month_idx <= 11),
  days JSONB NOT NULL DEFAULT '{}'::jsonb,
  day_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ,
  source_file TEXT DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, emp_key, year, month_idx)
);

CREATE INDEX IF NOT EXISTS idx_attendance_monthly_period ON attendance_monthly (org_key, year, month_idx);

CREATE TABLE IF NOT EXISTS period_locks (
  lock_key TEXT PRIMARY KEY,
  org_key TEXT NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  year INT NOT NULL,
  month_idx INT NOT NULL,
  day_num INT,
  lock_date DATE NOT NULL,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by TEXT NOT NULL DEFAULT 'auto-14d-cron',
  reason TEXT NOT NULL DEFAULT 'Automatic 14-day retention lock'
);

CREATE INDEX IF NOT EXISTS idx_period_locks_org_period ON period_locks (org_key, year, month_idx);

CREATE TABLE IF NOT EXISTS provisioned_users (
  user_key TEXT PRIMARY KEY,
  org_key TEXT DEFAULT 'yashhonda',
  emp_key TEXT DEFAULT '',
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  punch TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'Employee',
  location TEXT DEFAULT 'HQ',
  dept TEXT DEFAULT 'General',
  desig TEXT DEFAULT 'Staff',
  doj TEXT DEFAULT '',
  salary NUMERIC DEFAULT 0,
  password_value TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provisioned_users_phone ON provisioned_users (phone);

CREATE TABLE IF NOT EXISTS ingest_batches (
  id BIGSERIAL PRIMARY KEY,
  org_key TEXT NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  year INT NOT NULL,
  month_idx INT NOT NULL,
  mode TEXT NOT NULL,
  file_name TEXT DEFAULT '',
  record_count INT NOT NULL DEFAULT 0,
  locked_days_skipped INT NOT NULL DEFAULT 0,
  actor TEXT DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  org_key TEXT DEFAULT 'yashhonda',
  action TEXT NOT NULL,
  actor TEXT DEFAULT 'System',
  target_key TEXT DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

