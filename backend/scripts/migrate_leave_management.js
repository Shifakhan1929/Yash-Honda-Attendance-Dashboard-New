/**
 * Migration Runner: 20261126_003_leave_management.sql
 */

const fs = require('fs');
const path = require('path');
const { query, getDatabaseMode } = require('../api/_lib/db');

async function runMigration() {
  console.log('=== RUNNING LEAVE MANAGEMENT DATABASE MIGRATION ===');
  const dbMode = getDatabaseMode();
  console.log('Current DB Mode:', dbMode);

  if (dbMode === 'mock') {
    console.log('DB Mode is mock. Migration skipped.');
    return;
  }

  const sqlPath = path.resolve(__dirname, '../migrations/20261126_003_leave_management.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  try {
    await query(sql);
    console.log('✔ Successfully executed 20261126_003_leave_management.sql');

    const check = await query(`
      SELECT column_name, data_type
      FROM information_schema.columns
      WHERE table_name = 'org_leave_requests'
      ORDER BY ordinal_position
    `);

    console.log(`✔ Verified org_leave_requests table structure (${check.rows.length} columns)`);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }
}

if (require.main === module) {
  runMigration().then(() => process.exit(0));
}

module.exports = { runMigration };
