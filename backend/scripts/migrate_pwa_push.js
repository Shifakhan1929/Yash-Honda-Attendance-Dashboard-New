/**
 * Migration Runner: 20261207_012_pwa_web_push.sql
 * Targets the locally configured PostgreSQL database (never production unless explicitly run there).
 */

const fs = require('fs');
const path = require('path');

// Load local backend/.env.local if env vars are not already injected
if (!process.env.DATABASE_URL) {
  const envPath = path.resolve(__dirname, '../.env.local');
  if (fs.existsSync(envPath)) {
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
  console.log('=== RUNNING PWA WEB PUSH DATABASE MIGRATION ===');
  const dbMode = getDatabaseMode();
  console.log('Current DB Mode:', dbMode);

  if (dbMode === 'mock') {
    console.log('DB Mode is mock. Migration skipped.');
    return;
  }

  const sqlPath = path.resolve(__dirname, '../migrations/20261207_012_pwa_web_push.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  await query(sql);
  console.log('✔ Executed 20261207_012_pwa_web_push.sql');

  for (const tbl of ['pwa_push_subscriptions', 'push_notification_deliveries']) {
    const check = await query(
      `SELECT column_name, data_type
       FROM information_schema.columns
       WHERE table_name = $1
       ORDER BY ordinal_position`,
      [tbl]
    );
    console.log(`✔ Verified ${tbl} (${check.rows.length} columns)`);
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
