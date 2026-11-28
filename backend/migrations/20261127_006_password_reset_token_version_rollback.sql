-- Rollback for 20261127_006_password_reset_token_version.sql
ALTER TABLE provisioned_users DROP COLUMN IF EXISTS token_version;
