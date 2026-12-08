-- ============================================================================
-- Migration: 20261208_013_whatsapp_bridge.sql
-- Description: Remote Baileys WhatsApp bridge session backup & dispatch logs
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS whatsapp_bridge_sessions (
  session_key VARCHAR(64) PRIMARY KEY,
  auth_bundle JSONB NOT NULL DEFAULT '{}'::jsonb,
  queue_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(32) NOT NULL DEFAULT 'DISCONNECTED',
  connected_phone VARCHAR(30) NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_dispatch_logs (
  id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL REFERENCES organizations(org_key) ON DELETE CASCADE,
  ref_id VARCHAR(32) NOT NULL,
  recipient_name VARCHAR(150) NOT NULL DEFAULT '',
  recipient_phone VARCHAR(30) NOT NULL DEFAULT '',
  emp_key VARCHAR(100) NOT NULL DEFAULT '',
  trigger_type VARCHAR(60) NOT NULL DEFAULT 'Test Alert',
  status VARCHAR(32) NOT NULL DEFAULT 'Queued',
  message_preview TEXT NOT NULL DEFAULT '',
  error_text TEXT NOT NULL DEFAULT '',
  dedup_key VARCHAR(180) NOT NULL DEFAULT '',
  actor VARCHAR(100) NOT NULL DEFAULT 'Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_dispatch_ref_id
  ON whatsapp_dispatch_logs (ref_id);

CREATE INDEX IF NOT EXISTS idx_wa_dispatch_org_created
  ON whatsapp_dispatch_logs (org_key, created_at DESC);

COMMIT;
