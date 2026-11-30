/**
 * Create (or reset) the FIRST Admin account for a client organisation.
 *
 * This is the production counterpart of seed_demo_users.js. It never hardcodes a
 * password: everything comes from the environment, and the account is created with
 * `must_change_password = TRUE` so the client sets their own password on first login.
 *
 * Usage (run once per client, at deployment time):
 *   ADMIN_NAME="Rahul Patil" \
 *   ADMIN_PHONE="9876543210" \
 *   ADMIN_ORG_KEY="yashhonda" \
 *   ADMIN_INITIAL_PASSWORD="<strong-initial-password>" \
 *   node backend/scripts/seed_org_admin.js
 *
 * Re-running against an existing account is refused unless --force is passed.
 * A --force run bumps token_version, which invalidates every existing session.
 *
 * Optional env:
 *   ADMIN_ORG_LABEL  (defaults to ADMIN_ORG_KEY)  organisation display name
 *   ADMIN_USER_KEY   (defaults to admin_<phone>)  primary key override
 *   ADMIN_LOCATION   (defaults to HQ)
 *   ADMIN_DEPT       (defaults to Management)
 *   ADMIN_DESIG       (defaults to Dealer Principal)
 */

const fs = require('fs');
const path = require('path');

// Load environment from backend/.env.local or root .env.local (same convention as seed_demo_users.js)
const envFiles = [
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../../.env.local'),
  path.resolve(__dirname, '../../.env')
];
for (const envPath of envFiles) {
  if (!fs.existsSync(envPath)) continue;
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (match && !match[1].startsWith('#')) {
      const key = match[1];
      let val = (match[2] || '').trim();
      if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = val;
    }
  }
}

const { query, queryOne, closePool } = require('../api/_lib/db');
const { hashPassword, isStrongSuperAdminPassword } = require('../api/_lib/security');

function dbLabel() {
  const raw = (process.env.DATABASE_URL || '').trim();
  if (!raw) return '(no DATABASE_URL set)';
  try {
    const u = new URL(raw);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch (_) {
    return '(unparsable DATABASE_URL)';
  }
}

function maskPhone(phone) {
  const s = String(phone || '');
  return s.length === 10 ? `${s.slice(0, 2)}****${s.slice(-4)}` : s;
}

async function seedOrgAdmin(opts = {}) {
  const name = String(opts.name || process.env.ADMIN_NAME || '').trim();
  const phone = String(opts.phone || process.env.ADMIN_PHONE || '').trim();
  const orgKey = String(opts.orgKey || process.env.ADMIN_ORG_KEY || '').trim();
  const orgLabel = String(opts.orgLabel || process.env.ADMIN_ORG_LABEL || orgKey).trim();
  const password = opts.password || process.env.ADMIN_INITIAL_PASSWORD || '';
  const location = String(process.env.ADMIN_LOCATION || 'HQ').trim();
  const dept = String(process.env.ADMIN_DEPT || 'Management').trim();
  const desig = String(process.env.ADMIN_DESIG || 'Dealer Principal').trim();
  const force = Boolean(opts.force);

  const missing = [];
  if (!name) missing.push('ADMIN_NAME');
  if (!phone) missing.push('ADMIN_PHONE');
  if (!orgKey) missing.push('ADMIN_ORG_KEY');
  if (!password) missing.push('ADMIN_INITIAL_PASSWORD');
  if (missing.length) throw new Error(`Missing required env variable(s): ${missing.join(', ')}`);

  if (!/^\d{10}$/.test(phone)) {
    throw new Error(`ADMIN_PHONE must be a 10-digit mobile number, received "${phone}".`);
  }
  if (!isStrongSuperAdminPassword(password, phone)) {
    throw new Error(
      'ADMIN_INITIAL_PASSWORD is too weak: needs 10+ characters with uppercase, lowercase, ' +
      'digit and special character, and must not be the phone number.'
    );
  }

  console.log(`[Admin] Target database: ${dbLabel()}`);

  // 1. Organisation
  const org = await queryOne('SELECT org_key, label FROM organizations WHERE org_key = $1', [orgKey]);
  if (!org) {
    await query(
      `INSERT INTO organizations (org_key, label, company_profile)
       VALUES ($1, $2, '{}'::jsonb)
       ON CONFLICT (org_key) DO NOTHING`,
      [orgKey, orgLabel]
    );
    console.log(`[Admin] Created organisation "${orgKey}" (${orgLabel})`);
  }

  // 2. Role must exist (migrations seed the roles table)
  const role = await queryOne('SELECT role_key FROM roles WHERE role_key = $1', ['Admin']);
  if (!role) {
    throw new Error('Role "Admin" is missing from the roles table. Run the migrations before creating users.');
  }

  const userKey = String(process.env.ADMIN_USER_KEY || `admin_${phone}`).trim();
  const existing = await queryOne(
    'SELECT user_key, phone FROM provisioned_users WHERE user_key = $1',
    [userKey]
  );

  if (existing && !force) {
    throw new Error(
      `Admin account "${userKey}" already exists (phone ${maskPhone(existing.phone)}). ` +
      'Re-run with --force to reset its password. --force also invalidates existing sessions.'
    );
  }

  const hash = await hashPassword(password);

  // 3. Upsert the Admin. password_value stays empty on purpose: no plaintext is ever stored.
  await query(
    `INSERT INTO provisioned_users (
       user_key, org_key, emp_key, name, phone, punch, role, role_key,
       location, dept, desig, doj, salary, password_value, password_hash,
       must_change_password, is_platform_super_admin, token_version, created_at, updated_at
     ) VALUES (
       $1, $2, '', $3, $4, '', 'Admin', 'Admin',
       $5, $6, $7, '', 0, '', $8,
       TRUE, FALSE, 1, NOW(), NOW()
     )
     ON CONFLICT (user_key) DO UPDATE SET
       name = EXCLUDED.name,
       phone = EXCLUDED.phone,
       role = 'Admin',
       role_key = 'Admin',
       password_value = '',
       password_hash = EXCLUDED.password_hash,
       must_change_password = TRUE,
       token_version = COALESCE(provisioned_users.token_version, 1) + 1,
       updated_at = NOW()`,
    [userKey, orgKey, name, phone, location, dept, desig, hash]
  );

  // 4. Audit trail
  await query(
    `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
     VALUES ($1, $2, 'SystemCLI', $3, $4::jsonb, NOW())`,
    [
      orgKey,
      existing ? 'ADMIN_PASSWORD_RESET' : 'ADMIN_ACCOUNT_CREATED',
      userKey,
      JSON.stringify({ name, phone, role: 'Admin', mustChangePassword: true })
    ]
  );

  return { userKey, orgKey, name, phone, existedBefore: Boolean(existing) };
}

if (require.main === module) {
  (async () => {
    try {
      const res = await seedOrgAdmin({ force: process.argv.includes('--force') });
      console.log('\n[Admin] Done.');
      console.log(`  user_key : ${res.userKey}`);
      console.log(`  phone    : ${maskPhone(res.phone)}`);
      console.log(`  org      : ${res.orgKey}`);
      console.log(`  status   : ${res.existedBefore ? 'password reset' : 'account created'}`);
      console.log('  First login will force a password change, as intended.');
      await closePool();
      process.exit(0);
    } catch (err) {
      console.error('[Admin] Failed:', err.message);
      await closePool().catch(() => {});
      process.exit(1);
    }
  })();
}

module.exports = { seedOrgAdmin };