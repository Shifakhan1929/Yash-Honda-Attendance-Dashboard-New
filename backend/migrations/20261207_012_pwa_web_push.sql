-- ============================================================================
-- Migration: 20261207_012_pwa_web_push.sql
-- Description: Persistent PWA Web Push subscriptions & idempotent delivery log
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS pwa_push_subscriptions (
  sub_key VARCHAR(64) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  user_key VARCHAR(150) NOT NULL DEFAULT '',
  emp_key VARCHAR(100) NOT NULL DEFAULT '',
  user_name VARCHAR(150) NOT NULL DEFAULT '',
  phone VARCHAR(30) NOT NULL DEFAULT '',
  role VARCHAR(50) NOT NULL DEFAULT 'Employee',
  dept VARCHAR(100) NOT NULL DEFAULT 'General',
  loc VARCHAR(100) NOT NULL DEFAULT 'ALL',
  user_agent VARCHAR(255) NOT NULL DEFAULT '',
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  skip_sundays BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pwa_push_org_emp
  ON pwa_push_subscriptions (org_key, emp_key);

CREATE INDEX IF NOT EXISTS idx_pwa_push_org_user
  ON pwa_push_subscriptions (org_key, user_key);

CREATE INDEX IF NOT EXISTS idx_pwa_push_org_role
  ON pwa_push_subscriptions (org_key, role, dept, loc);

-- Idempotent delivery ledger to prevent duplicate push notifications
-- for the same biometric punch event across retries or restarts.
CREATE TABLE IF NOT EXISTS push_notification_deliveries (
  dedup_key VARCHAR(180) PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  emp_key VARCHAR(100) NOT NULL DEFAULT '',
  event_type VARCHAR(40) NOT NULL,
  sent_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_deliveries_org_created
  ON push_notification_deliveries (org_key, created_at DESC);

COMMIT;
