/**
 * Migration Runner: 20261208_013_whatsapp_bridge.sql
 * Targets the configured PostgreSQL database.
 */

const fs = require('fs');
const path = require('path');

if (!process.env.DATABASE_URL) {
  for (const envName of ['.env.local', '.env']) {
    const envPath = path.resolve(__dirname, '..', envName);
    if (!fs.existsSync(envPath)) continue;
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (m && !m[1].startsWith('#') && process.env[m[1]] === undefined) {
        let v = (m[2] || '').trim();
        if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
        process.env[m[1]] = v;
      }
    }
  }
}

const { query, getDatabaseMode } = require('../api/_lib/db');

async function runMigration() {
  console.log('=== RUNNING WHATSAPP BRIDGE DATABASE MIGRATION ===');
  const dbMode = getDatabaseMode();
  console.log('Current DB Mode:', dbMode);

  if (dbMode === 'mock') {
    console.log('DB Mode is mock. Migration skipped.');
    return;
  }

  for (const fileName of ['20261208_013_whatsapp_bridge.sql', '20261208_014_whatsapp_preferences.sql']) {
    const sqlPath = path.resolve(__dirname, '../migrations', fileName);
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await query(sql);
    console.log(`Executed ${fileName}`);
  }

  for (const tbl of ['whatsapp_bridge_sessions', 'whatsapp_dispatch_logs', 'whatsapp_employee_preferences']) {
    const check = await query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_name = $1
       ORDER BY ordinal_position`,
      [tbl]
    );
    console.log(`Verified ${tbl} (${check.rows.length} columns)`);
  }
}

if (require.main === module) {
  runMigration()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}

module.exports = { runMigration };
