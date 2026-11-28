-- ============================================================================
-- MIGRATION: 20261127_004_regularization_requests.sql
-- DESCRIPTION: Persistent Punch Regularization Workflow for Yash Honda
-- TABLES CREATED: org_regularization_requests
-- ============================================================================

CREATE TABLE IF NOT EXISTS org_regularization_requests (
  id VARCHAR(64) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key VARCHAR(100) NOT NULL,
  employee_name VARCHAR(128) NOT NULL,
  punch_code VARCHAR(32),
  department VARCHAR(64),
  location VARCHAR(64),
  year INTEGER NOT NULL,
  month_idx INTEGER NOT NULL,
  day_num INTEGER NOT NULL,
  requested_status VARCHAR(16) NOT NULL DEFAULT 'P',
  in_time VARCHAR(16),
  out_time VARCHAR(16),
  reason_category VARCHAR(128),
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'
  admin_remark TEXT,
  action_by VARCHAR(128),
  action_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reg_requests_org ON org_regularization_requests (org_key, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reg_requests_emp ON org_regularization_requests (org_key, emp_key, year, month_idx, day_num);
