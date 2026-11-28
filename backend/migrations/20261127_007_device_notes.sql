-- ============================================================================
-- Migration: 20261127_007_device_notes.sql
-- Purpose: Persistent PostgreSQL storage for Admin Device Status notes.
-- 100% Non-destructive & Idempotent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS device_status_notes (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  title VARCHAR(150) NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  created_by_user_key VARCHAR(150) NOT NULL,
  created_by_name VARCHAR(150) NOT NULL,
  updated_by_name VARCHAR(150) DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_status_notes_org ON device_status_notes (org_key, updated_at DESC, created_at DESC);
