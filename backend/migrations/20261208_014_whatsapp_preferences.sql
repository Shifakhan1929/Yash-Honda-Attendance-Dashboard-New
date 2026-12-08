-- ============================================================================
-- Migration: 20261208_014_whatsapp_preferences.sql
-- Description: Employee WhatsApp opt-in/out preferences & dedup index
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS whatsapp_employee_preferences (
  pref_key VARCHAR(120) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  user_key VARCHAR(150) NOT NULL DEFAULT '',
  emp_key VARCHAR(100) NOT NULL DEFAULT '',
  phone VARCHAR(30) NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_emp_pref_org_emp
  ON whatsapp_employee_preferences (org_key, emp_key);

CREATE INDEX IF NOT EXISTS idx_wa_emp_pref_org_user
  ON whatsapp_employee_preferences (org_key, user_key);

CREATE INDEX IF NOT EXISTS idx_wa_dispatch_dedup
  ON whatsapp_dispatch_logs (org_key, dedup_key);

COMMIT;
