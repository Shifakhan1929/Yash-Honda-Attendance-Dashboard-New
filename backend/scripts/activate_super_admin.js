/**
 * Secure One-Time Platform Super Admin Activation Utility
 *
 * Usage (explicitly run by deployment owner when activating Shifa Khan's account):
 *   SUPER_ADMIN_PASSWORD="<strong-password>" node backend/scripts/activate_super_admin.js [--enable-mfa]
 *
 * Does NOT hardcode any password in source code.
 * Does NOT create duplicate org_employees records.
 */

const fs = require('fs');
const path = require('path');
require('./migrate_shift_division');

const { query, queryOne } = require('../api/_lib/db');
const { hashPassword, isStrongSuperAdminPassword, generateTotpSecret } = require('../api/_lib/security');

const SUPER_ADMIN_PROFILE = {
  userKey: 'superadmin_7898300973',
  orgKey: 'yashhonda',
  name: 'Shifa Khan',
  phone: '7898300973',
  role: 'SUPER_ADMIN',
  desig: 'Platform Owner',
  dept: 'Platform Governance',
  location: 'HQ'
};

const PERMANENT_SUPER_ADMINS = [
  SUPER_ADMIN_PROFILE,
  {
    userKey: 'superadmin_9686663717',
    orgKey: 'yashhonda',
    name: 'Ankur Jaiswal',
    phone: '9686663717',
    role: 'SUPER_ADMIN',
    desig: 'Platform Owner',
    dept: 'Platform Governance',
    location: 'HQ'
  }
];

async function activateSuperAdmin({ password, enableMfa = false, userKey, name, phone } = {}) {
  const targetUserKey = userKey || SUPER_ADMIN_PROFILE.userKey;
  const targetName = name || SUPER_ADMIN_PROFILE.name;
  const targetPhone = phone || SUPER_ADMIN_PROFILE.phone;

  if (!isStrongSuperAdminPassword(password, targetPhone)) {
    throw new Error('Super Admin password must be >= 10 chars with uppercase, lowercase, digit, and special character (and not the phone number).');
  }

  const sql009 = fs.readFileSync(path.resolve(__dirname, '../migrations/20261127_009_super_admin_role.sql'), 'utf8');
  await query(sql009);

  const hash = await hashPassword(password);
  const mfaSecret = enableMfa ? generateTotpSecret() : null;

  await query(
    `INSERT INTO provisioned_users (
       user_key, org_key, emp_key, name, phone, punch, role, role_key,
       location, dept, desig, doj, salary, password_value, password_hash,
       must_change_password, is_platform_super_admin, mfa_enabled, mfa_secret,
       token_version, created_at, updated_at
     ) VALUES (
       $1, $2, '', $3, $4, '', 'SUPER_ADMIN', 'SUPER_ADMIN',
       $5, $6, $7, '', 0, '[MIGRATED]', $8,
       FALSE, TRUE, $9, $10,
       1, NOW(), NOW()
     )
     ON CONFLICT (user_key) DO UPDATE SET
       name = EXCLUDED.name,
       phone = EXCLUDED.phone,
       role = 'SUPER_ADMIN',
       role_key = 'SUPER_ADMIN',
       password_value = '[MIGRATED]',
       password_hash = EXCLUDED.password_hash,
       must_change_password = FALSE,
       is_platform_super_admin = TRUE,
       mfa_enabled = EXCLUDED.mfa_enabled,
       mfa_secret = COALESCE(EXCLUDED.mfa_secret, provisioned_users.mfa_secret),
       token_version = COALESCE(provisioned_users.token_version, 1) + 1,
       updated_at = NOW()`,
    [
      targetUserKey,
      SUPER_ADMIN_PROFILE.orgKey,
      targetName,
      targetPhone,
      SUPER_ADMIN_PROFILE.location,
      SUPER_ADMIN_PROFILE.dept,
      SUPER_ADMIN_PROFILE.desig,
      hash,
      Boolean(enableMfa),
      mfaSecret
    ]
  );

  await query(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, 'SUPER_ADMIN_ACTIVATED', 'SystemCLI', $2, $3::jsonb, NOW())`,
    [
      SUPER_ADMIN_PROFILE.orgKey,
      targetUserKey,
      JSON.stringify({ name: targetName, role: 'SUPER_ADMIN', mfaEnabled: Boolean(enableMfa) })
    ]
  );

  return {
    ok: true,
    userKey: targetUserKey,
    mfaEnabled: Boolean(enableMfa),
    mfaSecret
  };
}

if (require.main === module) {
  const pwd = process.env.SUPER_ADMIN_PASSWORD || '';
  const enableMfa = process.argv.includes('--enable-mfa');
  const activateAll = process.argv.includes('--all');
  const phoneArg = process.argv.find((a) => a.startsWith('--phone='));
  const targetPhone = phoneArg ? phoneArg.split('=')[1].trim() : '';

  const targets = activateAll
    ? PERMANENT_SUPER_ADMINS
    : targetPhone
      ? [PERMANENT_SUPER_ADMINS.find((p) => p.phone === targetPhone) || {
          userKey: `superadmin_${targetPhone}`,
          orgKey: 'yashhonda',
          name: process.env.SUPER_ADMIN_NAME || 'Super Admin',
          phone: targetPhone,
          role: 'SUPER_ADMIN'
        }]
      : [SUPER_ADMIN_PROFILE];

  (async () => {
    for (const profile of targets) {
      const res = await activateSuperAdmin({
        userKey: profile.userKey,
        name: profile.name,
        phone: profile.phone,
        password: pwd,
        enableMfa
      });
      console.log('Super Admin account activated successfully:', { userKey: res.userKey, phone: profile.phone, name: profile.name, mfaEnabled: res.mfaEnabled });
    }
    process.exit(0);
  })().catch((err) => {
    console.error('Activation failed:', err.message);
    process.exit(1);
  });
}

module.exports = { activateSuperAdmin, SUPER_ADMIN_PROFILE, PERMANENT_SUPER_ADMINS };
