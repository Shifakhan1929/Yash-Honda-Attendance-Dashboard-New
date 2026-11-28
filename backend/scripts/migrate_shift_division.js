/**
 * Migration Runner: 20261127_005_shift_division_multi_assign.sql
 * Safe & idempotent migration for Shift Division, grace_minutes, employee_shifts, and employee_shift_schedules.
 */

const fs = require('fs');
const path = require('path');

try {
  const envFiles = [
    path.resolve(__dirname, '../.env.local'),
    path.resolve(__dirname, '../../.env.local'),
    path.resolve(__dirname, '../../.env')
  ];
  for (const envPath of envFiles) {
    if (fs.existsSync(envPath)) {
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
  }
} catch (e) {}

const { query, getDatabaseMode, getSanitizedDbInfo } = require('../api/_lib/db');

async function runMigration() {
  const dbMode = getDatabaseMode();
  const dbInfo = getSanitizedDbInfo();

  if (dbMode === 'mock' || !dbInfo.configured) {
    console.log('[MIGRATION] Database is in mock mode or not configured. Skipping live DDL migration.');
    return { ok: true, skipped: true };
  }

  const sqlPath = path.resolve(__dirname, '../migrations/20261127_005_shift_division_multi_assign.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  console.log(`[MIGRATION] Executing ${path.basename(sqlPath)} against PostgreSQL...`);
  await query(sql);
  console.log('[MIGRATION] Successfully executed shift division & multi-shift migration.');
  return { ok: true, executed: true };
}

if (require.main === module) {
  runMigration()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[MIGRATION] Failed:', err);
      process.exit(1);
    });
}

module.exports = { runMigration };
