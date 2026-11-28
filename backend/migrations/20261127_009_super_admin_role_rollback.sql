-- Rollback for 20261127_009_super_admin_role.sql
ALTER TABLE provisioned_users DROP COLUMN IF EXISTS activation_expires_at;
ALTER TABLE provisioned_users DROP COLUMN IF EXISTS activation_token_hash;
ALTER TABLE provisioned_users DROP COLUMN IF EXISTS mfa_secret;
ALTER TABLE provisioned_users DROP COLUMN IF EXISTS mfa_enabled;
ALTER TABLE provisioned_users DROP COLUMN IF EXISTS is_platform_super_admin;
DELETE FROM roles WHERE role_key = 'SUPER_ADMIN';
