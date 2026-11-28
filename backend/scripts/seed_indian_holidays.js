require('./migrate_shift_division');
const { query } = require('../api/_lib/db');
const { seedStandardIndianHolidays } = require('../api/_lib/holiday-sync');

async function run() {
  const orgsRes = await query(`SELECT DISTINCT org_key FROM org_employees`);
  const orgKeys = (orgsRes.rows || []).map(r => r.org_key).filter(Boolean);
  if (orgKeys.length === 0) orgKeys.push('yashhonda');

  for (const orgKey of orgKeys) {
    const res = await seedStandardIndianHolidays(orgKey, 2026, 'System Seed');
    console.log(`[seed_indian_holidays] org=${orgKey} inserted=${res.insertedCount} attendanceRowsUpdated=${res.totalUpdatedRows} totalHolidays=${res.holidays.length}`);
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('[seed_indian_holidays] Failed:', err);
  process.exit(1);
});
