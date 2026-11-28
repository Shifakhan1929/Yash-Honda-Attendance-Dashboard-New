-- ============================================================================
-- Migration: 20261127_009_super_admin_role.sql
-- Purpose:
--   1. Seed SUPER_ADMIN role in roles table.
--   2. Add MFA & one-time activation columns to provisioned_users.
--   (Does NOT auto-activate live Super Admin credentials; use activation flow.)
-- 100% Non-destructive & Idempotent.
-- ============================================================================

INSERT INTO roles (role_key, label, title, is_super_admin)
VALUES ('SUPER_ADMIN', 'Super Admin', 'Platform Owner', TRUE)
ON CONFLICT (role_key) DO UPDATE SET
  label = EXCLUDED.label,
  title = EXCLUDED.title,
  is_super_admin = TRUE;

ALTER TABLE provisioned_users ADD COLUMN IF NOT EXISTS is_platform_super_admin BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE provisioned_users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE provisioned_users ADD COLUMN IF NOT EXISTS mfa_secret TEXT DEFAULT NULL;
ALTER TABLE provisioned_users ADD COLUMN IF NOT EXISTS activation_token_hash VARCHAR(128) DEFAULT NULL;
ALTER TABLE provisioned_users ADD COLUMN IF NOT EXISTS activation_expires_at TIMESTAMPTZ DEFAULT NULL;
