-- BioMax / eSSL ADMS Command Queue for Historical Sync & Device Pulls
CREATE TABLE IF NOT EXISTS adms_command_queue (
  cmd_id BIGSERIAL PRIMARY KEY,
  org_key VARCHAR(50) NOT NULL DEFAULT 'yashhonda',
  device_sn VARCHAR(100) NOT NULL,
  command_text TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending', -- 'pending' | 'sent' | 'completed' | 'failed'
  device_return_code VARCHAR(50) DEFAULT NULL,
  device_reply TEXT DEFAULT NULL,
  created_by VARCHAR(100) DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ DEFAULT NULL,
  completed_at TIMESTAMPTZ DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS idx_adms_cmd_sn_status ON adms_command_queue (device_sn, status, cmd_id);
