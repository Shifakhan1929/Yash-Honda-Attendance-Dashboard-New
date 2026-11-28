-- ============================================================================
-- Migration: 20261127_006_password_reset_token_version.sql
-- Purpose: Add token_version to provisioned_users to invalidate active JWT
--          sessions immediately when an admin resets an employee's password.
-- 100% Non-destructive & Idempotent.
-- ============================================================================

ALTER TABLE provisioned_users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 1;
