-- ============================================================================
-- Migration: 20261117_001_initial_schema.sql
-- Description: Initial PostgreSQL Schema for Yash Honda Attendance Suite
-- Version: 20261117.001
-- Target Database: PostgreSQL 18.x (PostgreSQL 12+ compatible)
-- Status: PENDING USER REVIEW & EXECUTION (Do not run until authorized)
-- ============================================================================
-- 
-- SUMMARY OF INCLUDED TABLES:
--  1. organizations            - Multi-tenant tenant definitions
--  2. roles                    - Exactly 7 dashboard roles (Admin, CEO, HR, Finance, Auditor, Manager, Employee)
--  3. permissions              - Granular capability definitions (10 Sections + 29 Subsections)
--  4. role_permissions         - Role-to-permission mapping join table (Configurable via Admin Matrix)
--  5. org_employees            - Employee roster and biometric metadata (punc)
--  6. provisioned_users        - Authenticated user accounts (100% backward-compatible with existing API contract)
--  7. biometric_devices        - Physical and simulated biometric hardware units (eSSL, BioMax)
--  8. dat_import_batches       - USB .dat manual attendance log file imports (SHA-256 hash tracked)
--  9. raw_biometric_punches    - Immutable ledger for all biometric punch events before processing
-- 10. attendance_monthly       - Monthly attendance status matrix & aggregated stats (JSONB days, day_details, stats)
-- 11. period_locks             - 14-day auto-lock and manual period lock ledger
-- 12. ingest_batches           - Batch audit tracking for roster/muster ingests
-- 13. audit_logs               - Enterprise security and administrative audit trail
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. ORGANIZATIONS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS organizations (
  org_key VARCHAR(50) PRIMARY KEY,
  label VARCHAR(150) NOT NULL,
  company_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  locations JSONB DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. ROLES TABLE (7 Dashboard Roles)
-- ============================================================================
CREATE TABLE IF NOT EXISTS roles (
  role_key VARCHAR(50) PRIMARY KEY,
  label VARCHAR(100) NOT NULL,
  title VARCHAR(150),
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_immutable BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. PERMISSIONS TABLE (RBAC Sections & Subsections)
-- ============================================================================
CREATE TABLE IF NOT EXISTS permissions (
  permission_key VARCHAR(100) PRIMARY KEY,
  section_key VARCHAR(50) NOT NULL,
  label VARCHAR(150) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. ROLE_PERMISSIONS TABLE (Configurable Access Matrix)
-- ============================================================================
CREATE TABLE IF NOT EXISTS role_permissions (
  role_key VARCHAR(50) NOT NULL REFERENCES roles(role_key) ON DELETE CASCADE,
  permission_key VARCHAR(100) NOT NULL REFERENCES permissions(permission_key) ON DELETE CASCADE,
  is_granted BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (role_key, permission_key)
);

-- ============================================================================
-- 5. ORG_EMPLOYEES TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS org_employees (
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key VARCHAR(100) NOT NULL,
  sl INT DEFAULT 1,
  punc VARCHAR(50) DEFAULT '',
  name VARCHAR(150) NOT NULL,
  dept_id VARCHAR(100) NOT NULL DEFAULT 'dept-general',
  dept_name VARCHAR(100) NOT NULL DEFAULT 'GENERAL',
  badge_color VARCHAR(50) NOT NULL DEFAULT 'bg-indigo-600',
  desig VARCHAR(100) DEFAULT '',
  loc VARCHAR(100) DEFAULT 'ALL',
  phone VARCHAR(30) DEFAULT '',
  email VARCHAR(150) DEFAULT '',
  doj VARCHAR(30) DEFAULT '',
  dob VARCHAR(30) DEFAULT '',
  dob_month VARCHAR(30) DEFAULT '',
  shift VARCHAR(50) DEFAULT '',
  source VARCHAR(50) DEFAULT '',
  eme_person VARCHAR(150) DEFAULT '',
  eme_contact VARCHAR(50) DEFAULT '',
  salary NUMERIC(12, 2) DEFAULT 0,
  new_joiner BOOLEAN DEFAULT FALSE,
  master_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  extra_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, emp_key)
);

CREATE INDEX IF NOT EXISTS idx_org_employees_dept ON org_employees (org_key, dept_id, sl);
CREATE INDEX IF NOT EXISTS idx_org_employees_phone ON org_employees (phone);
CREATE INDEX IF NOT EXISTS idx_org_employees_punc ON org_employees (org_key, punc);

-- ============================================================================
-- 6. PROVISIONED_USERS TABLE (Preserves 100% Data Contract with backend APIs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS provisioned_users (
  user_key VARCHAR(150) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key VARCHAR(100) DEFAULT '',
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) DEFAULT '',
  punch VARCHAR(50) DEFAULT '',
  -- Preserved existing column expected by state.js, ingest.js, and reset-password.js
  role VARCHAR(50) NOT NULL DEFAULT 'Employee',
  -- Relational link to roles table
  role_key VARCHAR(50) REFERENCES roles(role_key) ON UPDATE CASCADE,
  location VARCHAR(100) DEFAULT 'HQ',
  dept VARCHAR(100) DEFAULT 'General',
  desig VARCHAR(100) DEFAULT 'Staff',
  doj VARCHAR(30) DEFAULT '',
  salary NUMERIC(12, 2) DEFAULT 0,
  -- Preserved existing column expected by state.js and reset-password.js
  password_value TEXT NOT NULL DEFAULT '',
  -- Future-proof password hash column for upcoming authentication upgrades
  password_hash VARCHAR(255) DEFAULT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_provisioned_users_phone ON provisioned_users (phone);
CREATE INDEX IF NOT EXISTS idx_provisioned_users_org_role ON provisioned_users (org_key, role);
CREATE INDEX IF NOT EXISTS idx_provisioned_users_punch ON provisioned_users (org_key, punch);
-- Conditional unique index on phone: only enforces uniqueness when phone is non-empty
CREATE UNIQUE INDEX IF NOT EXISTS uq_provisioned_users_org_phone 
  ON provisioned_users (org_key, phone) 
  WHERE phone IS NOT NULL AND phone != '';

-- ============================================================================
-- 7. BIOMETRIC_DEVICES TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS biometric_devices (
  device_id VARCHAR(100) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  device_name VARCHAR(150) NOT NULL,
  device_type VARCHAR(50) NOT NULL, -- 'essl', 'biomax', 'generic_adms', 'simulator'
  serial_number VARCHAR(100) UNIQUE,
  ip_address VARCHAR(45),
  location_name VARCHAR(100) NOT NULL DEFAULT 'HQ',
  is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(30) NOT NULL DEFAULT 'active', -- 'active', 'inactive', 'maintenance'
  last_heartbeat_at TIMESTAMPTZ,
  last_sync_at TIMESTAMPTZ,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_biometric_devices_org_status ON biometric_devices (org_key, status);
CREATE INDEX IF NOT EXISTS idx_biometric_devices_sn ON biometric_devices (serial_number);

-- ============================================================================
-- 8. DAT_IMPORT_BATCHES TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS dat_import_batches (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  file_name VARCHAR(255) NOT NULL,
  file_hash VARCHAR(64) NOT NULL, -- SHA-256 hex digest of file contents
  file_size_bytes BIGINT DEFAULT 0,
  device_id VARCHAR(100) REFERENCES biometric_devices(device_id) ON DELETE SET NULL,
  total_records INT NOT NULL DEFAULT 0,
  inserted_records INT NOT NULL DEFAULT 0,
  duplicate_records INT NOT NULL DEFAULT 0,
  failed_records INT NOT NULL DEFAULT 0,
  imported_by VARCHAR(100) NOT NULL DEFAULT 'Admin',
  status VARCHAR(30) NOT NULL DEFAULT 'completed', -- 'processing', 'completed', 'failed'
  error_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_dat_batch_org_hash UNIQUE (org_key, file_hash)
);

CREATE INDEX IF NOT EXISTS idx_dat_import_batches_org ON dat_import_batches (org_key, created_at DESC);

-- ============================================================================
-- 9. RAW_BIOMETRIC_PUNCHES TABLE (IMMUTABLE RAW LEDGER)
-- ============================================================================
CREATE TABLE IF NOT EXISTS raw_biometric_punches (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  device_id VARCHAR(100) REFERENCES biometric_devices(device_id) ON DELETE SET NULL,
  device_sn VARCHAR(100) NOT NULL DEFAULT 'DEFAULT_DEVICE',
  enroll_number VARCHAR(50) NOT NULL, -- Machine user ID / PIN (maps to org_employees.punc)
  punch_time TIMESTAMPTZ NOT NULL,
  device_status_code VARCHAR(30) DEFAULT '0', -- Original biometric state (e.g., '0'=IN, '1'=OUT)
  punch_type VARCHAR(30) NOT NULL DEFAULT 'check_in', -- Derived: 'check_in', 'check_out', 'break_out', 'break_in', 'unknown'
  verify_mode VARCHAR(30) DEFAULT 'fingerprint', -- 'fingerprint', 'face', 'card', 'password', 'manual'
  work_code VARCHAR(30) DEFAULT '0',
  source_channel VARCHAR(30) NOT NULL DEFAULT 'adms', -- 'adms', 'dat_file', 'manual'
  import_batch_id BIGINT REFERENCES dat_import_batches(id) ON DELETE SET NULL,
  raw_payload TEXT, -- Original unparsed string for forensic verification & auditing
  matched_emp_key VARCHAR(100), -- Populated on employee match; remains NULL if punch belongs to unlisted ID
  processing_status VARCHAR(30) NOT NULL DEFAULT 'pending', -- 'pending', 'processed', 'skipped', 'unmatched', 'error'
  processed_at TIMESTAMPTZ,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Idempotency constraint: duplicate transmission from the exact same device for the same person at the same second is rejected
  -- Legitimate punches at the exact same second on DIFFERENT devices are safely accepted
  CONSTRAINT uq_raw_punch_event UNIQUE (org_key, device_sn, enroll_number, punch_time)
);

CREATE INDEX IF NOT EXISTS idx_raw_punches_lookup ON raw_biometric_punches (org_key, enroll_number, punch_time);
CREATE INDEX IF NOT EXISTS idx_raw_punches_queue ON raw_biometric_punches (processing_status, punch_time);
CREATE INDEX IF NOT EXISTS idx_raw_punches_batch ON raw_biometric_punches (import_batch_id);

-- ============================================================================
-- 10. ATTENDANCE_MONTHLY TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS attendance_monthly (
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key VARCHAR(100) NOT NULL,
  year INT NOT NULL,
  month_idx INT NOT NULL CHECK (month_idx >= 0 AND month_idx <= 11),
  days JSONB NOT NULL DEFAULT '{}'::jsonb,
  day_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  stats JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ,
  source_file VARCHAR(255) DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_key, emp_key, year, month_idx)
);

CREATE INDEX IF NOT EXISTS idx_attendance_monthly_period ON attendance_monthly (org_key, year, month_idx);

-- ============================================================================
-- 11. PERIOD_LOCKS TABLE (14-DAY RETENTION ENGINE)
-- ============================================================================
CREATE TABLE IF NOT EXISTS period_locks (
  lock_key VARCHAR(150) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  year INT NOT NULL,
  month_idx INT NOT NULL CHECK (month_idx >= 0 AND month_idx <= 11),
  day_num INT CHECK (day_num IS NULL OR (day_num >= 1 AND day_num <= 31)),
  lock_date DATE NOT NULL,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_by VARCHAR(100) NOT NULL DEFAULT 'auto-14d-cron',
  reason TEXT NOT NULL DEFAULT 'Automatic 14-day retention lock'
);

CREATE INDEX IF NOT EXISTS idx_period_locks_org_period ON period_locks (org_key, year, month_idx);
CREATE INDEX IF NOT EXISTS idx_period_locks_date ON period_locks (lock_date);

-- ============================================================================
-- 12. INGEST_BATCHES TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS ingest_batches (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  year INT NOT NULL,
  month_idx INT NOT NULL CHECK (month_idx >= 0 AND month_idx <= 11),
  mode VARCHAR(50) NOT NULL,
  file_name VARCHAR(255) DEFAULT '',
  record_count INT NOT NULL DEFAULT 0,
  locked_days_skipped INT NOT NULL DEFAULT 0,
  actor VARCHAR(100) DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ingest_batches_org ON ingest_batches (org_key, year, month_idx);

-- ============================================================================
-- 13. AUDIT_LOGS TABLE
-- ============================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) DEFAULT 'yashhonda',
  action VARCHAR(100) NOT NULL,
  actor VARCHAR(100) DEFAULT 'System',
  target_key VARCHAR(150) DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_action ON audit_logs (org_key, action, created_at DESC);

-- ============================================================================
-- SEED DATA (VERIFIED TENANTS & RBAC DEFINITIONS ONLY)
-- ============================================================================

-- 1. Verified Organizations
INSERT INTO organizations (org_key, label)
VALUES
  ('yashhonda', 'Yash Honda'),
  ('hairport', 'Hairport'),
  ('investment', 'Investment Ventures')
ON CONFLICT (org_key) DO UPDATE SET
  label = EXCLUDED.label,
  updated_at = NOW();

-- 2. RBAC Roles (Exactly 7 Dashboard Roles)
-- Admin and CEO (labeled "CEO / Owner") are immutable super-admin roles with full access
INSERT INTO roles (role_key, label, title, is_super_admin, is_immutable)
VALUES
  ('Admin', '👑 Admin', 'Director / Sovereign', TRUE, TRUE),
  ('CEO', '⭐ CEO / Owner', 'Executive Approver', TRUE, TRUE),
  ('HR', '👥 HR', 'Operations & Payroll', FALSE, FALSE),
  ('Finance', '💰 Finance', 'Accounts & Ledgers', FALSE, FALSE),
  ('Auditor', '🔍 Auditor', 'Punctuality Compliance', FALSE, FALSE),
  ('Manager', '🏢 Manager', 'Facility Scoped', FALSE, FALSE),
  ('Employee', '👤 Employee', 'Self-Service Staff', FALSE, FALSE)
ON CONFLICT (role_key) DO UPDATE SET
  label = EXCLUDED.label,
  title = EXCLUDED.title,
  is_super_admin = EXCLUDED.is_super_admin,
  is_immutable = EXCLUDED.is_immutable,
  updated_at = NOW();

-- 3. RBAC Permissions (Mapped verbatim to frontend RBAC_SECTIONS in constants.js)
INSERT INTO permissions (permission_key, section_key, label, description)
VALUES
  -- Day-Wise Attendance Register (Parent Section + Subsections)
  ('dayWise', 'dayWise', 'Day-wise Attendance Register', 'Full parent section access'),
  ('dayWise_master', 'dayWise', 'Dealership Consolidated Register', 'Aggregate roll call across all 6 dealership units'),
  ('dayWise_facilities', 'dayWise', 'Individual Facility Registers', 'Pune Main, Workshop, Red Wing, Big Wing, Phursungi, Sangvi'),
  ('dayWise_mom', 'dayWise', 'Month Comparison Velocity', 'MoM attendance trend cards and comparative delta metrics'),
  ('dayWise_topMovers', 'dayWise', 'Top Movers Leaderboard', 'Highest late arrivals vs most punctual staff rankings'),
  ('dayWise_drilldown', 'dayWise', 'KPI Staff Roster Drilldown', 'Detailed employee inspection modal for any summary number'),

  -- Department Month Matrix (Parent Section + Subsections)
  ('monthMatrix', 'monthMatrix', 'Department Month Matrix', 'Full parent section access'),
  ('monthMatrix_view', 'monthMatrix', 'View Department Matrix', 'Inspect full 31-day department roll call grid'),
  ('monthMatrix_inlineEdit', 'monthMatrix', 'Direct Speed-Entry Input', 'Double-click or type to edit individual day attendance codes'),
  ('monthMatrix_export', 'monthMatrix', 'Export Department Matrix to Excel', 'Download comprehensive multi-tab .xlsx workbook'),
  ('monthMatrix_changeReq', 'monthMatrix', 'Request Matrix Edit (CR)', 'Submit formal attendance regularization change requests'),

  -- CEO Executive Cockpit (Parent Section + Subsections)
  ('ceoGlance', 'ceoGlance', 'CEO Executive Cockpit', 'Full parent section access'),
  ('ceoGlance_view', 'ceoGlance', 'Access Executive Bento Cockpit', 'Inspect aggregated business unit attendance metrics'),
  ('ceoGlance_facilityComparison', 'ceoGlance', 'Inter-Facility Velocity Breakdown', 'Benchmark workshop vs sales showroom efficiency'),
  ('ceoGlance_hotspotAlerts', 'ceoGlance', 'Punctuality Anomaly Hotspots', 'Flag branches with abnormal absence or late percentages'),

  -- Master Employee Database (Parent Section + Subsections)
  ('masterBiometric', 'masterBiometric', 'Master Employee Database', 'Full parent section access'),
  ('masterBio_view', 'masterBiometric', 'View Master Roster Table', 'Browse all employee records across departments'),
  ('masterBio_editStaff', 'masterBiometric', 'Edit Staff Master Metadata', 'Update mobile number, designation, shift & salary overrides'),
  ('masterBio_addEmployee', 'masterBiometric', 'Add New Employee to Roster', 'Register a new staff member with biometric punch ID'),
  ('masterBio_export', 'masterBiometric', 'Export Master Biometric Report', 'Download complete employee roster spreadsheet'),

  -- Biometric File Ingestion (Parent Section + Subsections)
  ('dataIngestion', 'dataIngestion', 'Biometric File Ingestion', 'Full parent section access'),
  ('ingest_upload', 'dataIngestion', 'Upload & Parse Ingestion Files', 'Process raw biometric punch exports into live roster'),
  ('ingest_commit', 'dataIngestion', 'Commit Attendance to Database', 'Merge imported records into persistent attendance ledger'),

  -- Policy & Business Rules (Parent Section + Subsections)
  ('rulesConfig', 'rulesConfig', 'Policy & Business Rules', 'Full parent section access'),
  ('rules_view', 'rulesConfig', 'View Attendance Rules', 'Inspect current grace windows and deduction policies'),
  ('rules_edit', 'rulesConfig', 'Modify Business Policy Rules', 'Save updated shift start/end, grace thresholds & deduction tiers'),

  -- Governance & RBAC Matrix (Parent Section + Subsections)
  ('accessMgt', 'accessMgt', 'Governance & RBAC Matrix', 'Full parent section access'),
  ('accessMgt_view', 'accessMgt', 'View RBAC Permissions Matrix', 'Inspect assigned capabilities across the 7 system roles'),
  ('accessMgt_editRbac', 'accessMgt', 'Edit RBAC Permissions Matrix', 'Modify role capability checkboxes and save custom permissions'),
  ('accessMgt_resetPassword', 'accessMgt', 'Reset User Passwords', 'Reset employee or manager passwords to their mobile number'),

  -- Profile & Facility Management (Parent Section + Subsections)
  ('companyProfile', 'companyProfile', 'Profile & Facility Management', 'Full parent section access'),
  ('profile_view', 'companyProfile', 'View Company Profile & Facilities', 'Inspect registered facilities, legal address & past payslips'),
  ('profile_edit', 'companyProfile', 'Edit Dealership Profile & Logo', 'Update legal name, GST number, facility addresses & logo'),

  -- Employee Self-Service (Parent Section + Subsections)
  ('essPortal', 'essPortal', 'Employee Self-Service (ESS)', 'Full parent section access'),
  ('ess_viewPersonalLedger', 'essPortal', 'View Personal Punch Register', 'Inspect own daily attendance, punch in/out & duration'),
  ('ess_requestRegularization', 'essPortal', 'Submit Regularization Request', 'Request correction for missing punch or missed punch mark'),
  ('ess_downloadPayslip', 'essPortal', 'View & Print Official Payslip', 'Generate bank-grade PDF salary statement'),

  -- WhatsApp Meta Automation (Parent Section + Subsections)
  ('whatsappMeta', 'whatsappMeta', 'WhatsApp Meta Automation', 'Full parent section access'),
  ('whatsapp_view', 'whatsappMeta', 'Inspect WhatsApp Meta Config & Simulator', 'Test live message simulator and view balance'),
  ('whatsapp_editConfig', 'whatsappMeta', 'Configure Meta API Credentials', 'Update WABA ID, Phone ID & permanent bearer token')
ON CONFLICT (permission_key) DO UPDATE SET
  section_key = EXCLUDED.section_key,
  label = EXCLUDED.label,
  description = EXCLUDED.description;

-- ============================================================================
-- 4. ROLE-TO-PERMISSION MAPPINGS
-- ============================================================================

-- A. Admin & CEO: Full sovereign access (all permissions)
-- Re-running the migration ensures Admin and CEO always retain all permissions
INSERT INTO role_permissions (role_key, permission_key, is_granted)
SELECT 'Admin', permission_key, TRUE FROM permissions
ON CONFLICT (role_key, permission_key) DO UPDATE SET is_granted = TRUE;

INSERT INTO role_permissions (role_key, permission_key, is_granted)
SELECT 'CEO', permission_key, TRUE FROM permissions
ON CONFLICT (role_key, permission_key) DO UPDATE SET is_granted = TRUE;

-- B. Operational Roles (HR, Finance, Auditor, Manager, Employee)
-- IMPORTANT SAFETY FIX (Requirement 5):
-- Uses ON CONFLICT (role_key, permission_key) DO NOTHING
-- This seeds the initial defaults on first execution, but on any subsequent execution,
-- it will NEVER overwrite or reset permissions that an Admin customized or revoked!

-- HR: Operations & Payroll (Matches DEFAULT_RBAC.HR)
INSERT INTO role_permissions (role_key, permission_key, is_granted)
VALUES
  ('HR', 'dayWise', TRUE), ('HR', 'dayWise_master', TRUE), ('HR', 'dayWise_facilities', TRUE), ('HR', 'dayWise_mom', TRUE), ('HR', 'dayWise_topMovers', TRUE), ('HR', 'dayWise_drilldown', TRUE),
  ('HR', 'monthMatrix', TRUE), ('HR', 'monthMatrix_view', TRUE), ('HR', 'monthMatrix_inlineEdit', TRUE), ('HR', 'monthMatrix_export', TRUE), ('HR', 'monthMatrix_changeReq', TRUE),
  ('HR', 'masterBiometric', TRUE), ('HR', 'masterBio_view', TRUE), ('HR', 'masterBio_editStaff', TRUE), ('HR', 'masterBio_addEmployee', TRUE), ('HR', 'masterBio_export', TRUE),
  ('HR', 'dataIngestion', TRUE), ('HR', 'ingest_upload', TRUE), ('HR', 'ingest_commit', TRUE),
  ('HR', 'rulesConfig', TRUE), ('HR', 'rules_view', TRUE), ('HR', 'rules_edit', TRUE),
  ('HR', 'accessMgt', TRUE), ('HR', 'accessMgt_view', TRUE), ('HR', 'accessMgt_resetPassword', TRUE),
  ('HR', 'companyProfile', TRUE), ('HR', 'profile_view', TRUE),
  ('HR', 'essPortal', TRUE), ('HR', 'ess_viewPersonalLedger', TRUE), ('HR', 'ess_downloadPayslip', TRUE),
  ('HR', 'whatsappMeta', TRUE), ('HR', 'whatsapp_view', TRUE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- Finance: Accounts & Ledgers (Matches DEFAULT_RBAC.Finance)
INSERT INTO role_permissions (role_key, permission_key, is_granted)
VALUES
  ('Finance', 'dayWise', TRUE), ('Finance', 'dayWise_master', TRUE), ('Finance', 'dayWise_drilldown', TRUE),
  ('Finance', 'monthMatrix', TRUE), ('Finance', 'monthMatrix_view', TRUE), ('Finance', 'monthMatrix_export', TRUE),
  ('Finance', 'masterBiometric', TRUE), ('Finance', 'masterBio_view', TRUE), ('Finance', 'masterBio_export', TRUE),
  ('Finance', 'companyProfile', TRUE), ('Finance', 'profile_view', TRUE),
  ('Finance', 'essPortal', TRUE), ('Finance', 'ess_downloadPayslip', TRUE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- Auditor: Punctuality Compliance (Matches DEFAULT_RBAC.Auditor)
INSERT INTO role_permissions (role_key, permission_key, is_granted)
VALUES
  ('Auditor', 'dayWise', TRUE), ('Auditor', 'dayWise_master', TRUE), ('Auditor', 'dayWise_facilities', TRUE), ('Auditor', 'dayWise_mom', TRUE), ('Auditor', 'dayWise_topMovers', TRUE), ('Auditor', 'dayWise_drilldown', TRUE),
  ('Auditor', 'monthMatrix', TRUE), ('Auditor', 'monthMatrix_view', TRUE), ('Auditor', 'monthMatrix_export', TRUE),
  ('Auditor', 'masterBiometric', TRUE), ('Auditor', 'masterBio_view', TRUE), ('Auditor', 'masterBio_export', TRUE),
  ('Auditor', 'rulesConfig', TRUE), ('Auditor', 'rules_view', TRUE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- Manager: Facility Scoped (Matches DEFAULT_RBAC.Manager)
INSERT INTO role_permissions (role_key, permission_key, is_granted)
VALUES
  ('Manager', 'dayWise', TRUE), ('Manager', 'dayWise_facilities', TRUE), ('Manager', 'dayWise_drilldown', TRUE),
  ('Manager', 'monthMatrix', TRUE), ('Manager', 'monthMatrix_view', TRUE), ('Manager', 'monthMatrix_changeReq', TRUE),
  ('Manager', 'masterBiometric', TRUE), ('Manager', 'masterBio_view', TRUE),
  ('Manager', 'essPortal', TRUE), ('Manager', 'ess_viewPersonalLedger', TRUE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- Employee: Self-Service Staff (Matches DEFAULT_RBAC.Employee)
INSERT INTO role_permissions (role_key, permission_key, is_granted)
VALUES
  ('Employee', 'essPortal', TRUE),
  ('Employee', 'ess_viewPersonalLedger', TRUE),
  ('Employee', 'ess_requestRegularization', TRUE),
  ('Employee', 'ess_downloadPayslip', TRUE)
ON CONFLICT (role_key, permission_key) DO NOTHING;

COMMIT;
