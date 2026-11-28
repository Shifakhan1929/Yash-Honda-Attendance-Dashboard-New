-- ============================================================================
-- MIGRATION: 20261126_003_leave_management.sql
-- DESCRIPTION: Professional Leave Management System for Yash Honda
-- TABLES CREATED: org_leave_requests
-- ============================================================================

CREATE TABLE IF NOT EXISTS org_leave_requests (
  id VARCHAR(64) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key VARCHAR(100) NOT NULL,
  employee_name VARCHAR(128) NOT NULL,
  punch_code VARCHAR(32),
  department VARCHAR(64),
  location VARCHAR(64),
  leave_type VARCHAR(32) NOT NULL, -- 'Paid Leave', 'Casual Leave', 'Sick Leave', 'Emergency Leave', 'Other'
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  duration_type VARCHAR(16) NOT NULL DEFAULT 'FULL_DAY', -- 'FULL_DAY', 'HALF_DAY'
  half_day_session VARCHAR(16), -- 'FIRST_HALF', 'SECOND_HALF', NULL
  total_days NUMERIC(4,1) NOT NULL DEFAULT 1.0,
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'
  admin_remark TEXT,
  action_by VARCHAR(128),
  action_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_org ON org_leave_requests (org_key, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_emp ON org_leave_requests (org_key, emp_key, from_date, to_date);
