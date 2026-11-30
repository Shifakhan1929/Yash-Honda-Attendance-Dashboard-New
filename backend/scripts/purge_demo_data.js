/**
 * Remove demo/dummy data before handing a database to a client.
 *
 * SAFE BY DEFAULT: this script only reads and prints a plan. Nothing is deleted
 * unless you pass --confirm.
 *
 *   node backend/scripts/purge_demo_data.js             # dry run, prints what WOULD go
 *   node backend/scripts/purge_demo_data.js --confirm    # actually deletes
 *
 * What it removes:
 *   1. Every organisation except KEEP_ORG (all of its employees, punches, attendance,
 *      devices, shifts, leaves, holidays, notes and audit rows).
 *   2. Every demo login inside KEEP_ORG whose user_key matches 'DEMO-%'.
 *
 * KEEP_ORG resolution order: KEEP_ORG env -> ADMIN_ORG_KEY env -> 'yashhonda'
 *
 * The client's real Admin account is created by seed_org_admin.js, not here.
 */

const fs = require('fs');
const path = require('path');

// Load environment from backend/.env.local or root .env.local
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

const { query, queryOne, transaction, closePool } = require('../api/_lib/db');

const KEEP_ORG = String(process.env.KEEP_ORG || process.env.ADMIN_ORG_KEY || 'yashhonda').trim();
const DEMO_USER_PATTERN = 'DEMO-%';
const CONFIRMED = process.argv.includes('--confirm');

// Child tables first, organisations last. Deleting an organisation cascades, but we
// delete explicitly so the row counts we print are the rows actually removed.
const ORG_SCOPED_TABLES = [
  'employee_shift_schedules',
  'employee_shifts',
  'org_shifts',
  'org_leave_requests',
  'org_regularization_requests',
  'org_holidays',
  'org_exception_days',
  'device_status_notes',
  'period_locks',
  'attendance_monthly',
  'raw_biometric_punches',
  'dat_import_batches',
  'ingest_batches',
  'biometric_devices',
  'org_employees',
  'provisioned_users',
  'audit_logs'
];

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

async function existingTables() {
  const res = await query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
  );
  return new Set(res.rows.map((r) => r.table_name));
}

async function buildPlan() {
  const present = await existingTables();

  const orgsRes = await query('SELECT org_key, label FROM organizations ORDER BY org_key');
  const keepOrgRow = orgsRes.rows.find((r) => r.org_key === KEEP_ORG);
  if (!keepOrgRow) {
    throw new Error(
      `KEEP_ORG "${KEEP_ORG}" does not exist in the organizations table. ` +
      'Refusing to run: this would delete every organisation. Set KEEP_ORG to the org you want to keep.'
    );
  }

  const orgsToDelete = orgsRes.rows.filter((r) => r.org_key !== KEEP_ORG);

  const tableCounts = [];
  for (const table of ORG_SCOPED_TABLES) {
    if (!present.has(table)) continue;
    const res = await query(
      `SELECT COUNT(*)::int AS n FROM ${table} WHERE org_key <> $1`,
      [KEEP_ORG]
    );
    tableCounts.push({ table, rows: res.rows[0].n });
  }

  const demoUsers = present.has('provisioned_users')
    ? (await query(
        `SELECT user_key, name, phone, role FROM provisioned_users
         WHERE org_key = $1 AND user_key LIKE $2
         ORDER BY user_key`,
        [KEEP_ORG, DEMO_USER_PATTERN]
      )).rows
    : [];

  return { orgsToDelete, keepOrg: keepOrgRow, tableCounts, demoUsers };
}

async function purgeDemoData() {
  console.log('='.repeat(64));
  console.log(CONFIRMED ? '  DEMO DATA PURGE  —  EXECUTE' : '  DEMO DATA PURGE  —  DRY RUN');
  console.log('='.repeat(64));
  console.log(`Database : ${dbLabel()}`);
  console.log(`Keeping  : ${KEEP_ORG}`);
  console.log('');

  const plan = await buildPlan();

  if (plan.orgsToDelete.length === 0) {
    console.log('No extra organisations found.');
  } else {
    console.log('Organisations to DELETE (and all their data):');
    for (const o of plan.orgsToDelete) {
      console.log(`  - ${o.org_key.padEnd(28)} ${o.label || ''}`);
    }
  }

  const rowsByTable = plan.tableCounts.filter((t) => t.rows > 0);
  if (rowsByTable.length) {
    console.log('\nRows to DELETE outside the kept organisation:');
    for (const t of rowsByTable) {
      console.log(`  - ${t.table.padEnd(28)} ${String(t.rows).padStart(7)}`);
    }
  }

  if (plan.demoUsers.length) {
    console.log(`\nDemo logins to DELETE inside "${KEEP_ORG}":`);
    for (const u of plan.demoUsers) {
      console.log(`  - ${String(u.user_key).padEnd(20)} ${String(u.name || '').padEnd(22)} ${u.phone || ''} (${u.role})`);
    }
  } else {
    console.log(`\nNo demo logins (${DEMO_USER_PATTERN}) found inside "${KEEP_ORG}".`);
  }

  const totalOrgRows = plan.tableCounts.reduce((sum, t) => sum + t.rows, 0);
  const totalRows = totalOrgRows + plan.demoUsers.length;

  console.log('\n' + '-'.repeat(64));
  console.log(`Total rows to delete: ${totalRows} (plus ${plan.orgsToDelete.length} organisation records)`);
  console.log('-'.repeat(64));

  if (!CONFIRMED) {
    console.log('\nDRY RUN — nothing was deleted.');
    console.log('Re-run with --confirm to execute.\n');
    return { executed: false, totalRows, orgs: plan.orgsToDelete.length };
  }

  if (totalRows === 0 && plan.orgsToDelete.length === 0) {
    console.log('\nNothing to do.\n');
    return { executed: false, totalRows: 0, orgs: 0 };
  }

  const present = await existingTables();

  await transaction(async (tx) => {
    // 1. Demo logins inside the organisation we are keeping
    if (present.has('provisioned_users')) {
      await tx.query(
        `DELETE FROM provisioned_users WHERE org_key = $1 AND user_key LIKE $2`,
        [KEEP_ORG, DEMO_USER_PATTERN]
      );
    }

    // 2. Everything belonging to the organisations being dropped
    for (const table of ORG_SCOPED_TABLES) {
      if (!present.has(table)) continue;
      await tx.query(`DELETE FROM ${table} WHERE org_key <> $1`, [KEEP_ORG]);
    }

    // 3. The organisations themselves
    await tx.query(`DELETE FROM organizations WHERE org_key <> $1`, [KEEP_ORG]);
  });

  console.log('\nPURGE COMPLETE. All changes committed in a single transaction.\n');
  return { executed: true, totalRows, orgs: plan.orgsToDelete.length };
}

if (require.main === module) {
  (async () => {
    try {
      await purgeDemoData();
      await closePool();
      process.exit(0);
    } catch (err) {
      console.error('[Purge] Failed:', err.message);
      await closePool().catch(() => {});
      process.exit(1);
    }
  })();
}

module.exports = { purgeDemoData };