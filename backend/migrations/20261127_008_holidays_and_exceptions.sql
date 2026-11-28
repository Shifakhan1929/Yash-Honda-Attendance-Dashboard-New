-- ============================================================================
-- Migration: 20261127_008_holidays_and_exceptions.sql
-- Purpose: Persistent PostgreSQL tables for Public Holidays & Exception Days.
-- 100% Non-destructive & Idempotent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS org_holidays (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  holiday_date DATE NOT NULL,
  description TEXT DEFAULT '',
  branch VARCHAR(100) NOT NULL DEFAULT 'ALL',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(150) DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_org_holidays_date_branch UNIQUE (org_key, holiday_date, branch)
);

CREATE INDEX IF NOT EXISTS idx_org_holidays_org_date ON org_holidays (org_key, holiday_date, is_active);

CREATE TABLE IF NOT EXISTS org_exception_days (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  exception_date DATE NOT NULL,
  branch VARCHAR(100) NOT NULL DEFAULT 'ALL',
  exception_type VARCHAR(50) NOT NULL CHECK (exception_type IN ('special_working_day', 'special_holiday', 'modified_working_hours')),
  custom_start_time VARCHAR(10) DEFAULT NULL,
  custom_end_time VARCHAR(10) DEFAULT NULL,
  custom_required_hours NUMERIC(4,2) DEFAULT NULL,
  description TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(150) DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_org_exception_days_date_branch UNIQUE (org_key, exception_date, branch)
);

CREATE INDEX IF NOT EXISTS idx_org_exception_days_org_date ON org_exception_days (org_key, exception_date, is_active);
