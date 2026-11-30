const fs = require('fs');
const path = require('path');

// Load environment from backend/.env.local or root .env.local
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

// ---------------------------------------------------------------------------
// DEV-ONLY GUARD
// This script writes 8 accounts that share publicly known passwords. It must never
// run against a client or production database.
// ---------------------------------------------------------------------------
if (process.env.ALLOW_DEMO_SEED !== '1') {
  console.error('');
  console.error('[Seed] REFUSED: demo users are for local development only.');
  console.error('[Seed] These accounts have known passwords and must never reach a client database.');
  console.error('[Seed] Re-run with ALLOW_DEMO_SEED=1 to confirm intent.');
  console.error('');
  process.exit(1);
}

const { query, closePool } = require('../api/_lib/db');
const { hashPassword } = require('../api/_lib/security');

async function seed() {
  const dbTarget = (process.env.DATABASE_URL || '(no DATABASE_URL)').replace(/\/\/[^@]*@/, '//***@');
  console.log(`[Seed] Seeding demo users into PostgreSQL: ${dbTarget}`);
  const demoUsers = [
    {
      user_key: 'DEMO-ADMIN',
      emp_key: 'SYS-ADMIN',
      org_key: 'yashhonda',
      name: 'Admin Director',
      phone: '9822000001',
      punch: '1001',
      role: 'Admin',
      role_key: 'Admin',
      location: 'HQ',
      dept: 'Executive',
      desig: 'Director & Admin',
      doj: '2020-01-01',
      salary: 0,
      password: 'AdminTest@2026',
      must_change_password: false
    },
    {
      user_key: 'DEMO-CEO',
      emp_key: 'SYS-CEO',
      org_key: 'yashhonda',
      name: 'Dealership CEO',
      phone: '9822000002',
      punch: '1002',
      role: 'CEO',
      role_key: 'CEO',
      location: 'HQ',
      dept: 'Management',
      desig: 'Chief Executive Officer',
      doj: '2020-01-01',
      salary: 0,
      password: 'Password@1',
      must_change_password: false
    },
    {
      user_key: 'DEMO-HR',
      emp_key: 'SYS-HR',
      org_key: 'yashhonda',
      name: 'HR Manager',
      phone: '9822000003',
      punch: '1003',
      role: 'HR',
      role_key: 'HR',
      location: 'HQ',
      dept: 'Human Resources',
      desig: 'HR Lead',
      doj: '2021-03-15',
      salary: 0,
      password: 'Password@1',
      must_change_password: false
    },
    {
      user_key: 'DEMO-EMP',
      emp_key: 'punc_1042',
      org_key: 'yashhonda',
      name: 'Aman Sharma',
      phone: '9822000004',
      punch: '1042',
      role: 'Employee',
      role_key: 'Employee',
      location: 'Wadki',
      dept: 'Workshop',
      desig: 'Master Technician',
      doj: '2022-06-01',
      salary: 28000,
      password: 'EmployeeTest@2026',
      must_change_password: false
    },
    {
      user_key: 'DEMO-RESET',
      emp_key: 'SYS-RESET',
      org_key: 'yashhonda',
      name: 'Priya Verma',
      phone: '9822000005',
      punch: '1005',
      role: 'Employee',
      role_key: 'Employee',
      location: 'Redwing',
      dept: 'Sales',
      desig: 'Sales Advisor',
      doj: '2023-01-10',
      salary: 22000,
      password: 'TempPassword@1',
      must_change_password: true
    },
    {
      user_key: 'DEMO-FINANCE',
      emp_key: 'SYS-FINANCE',
      org_key: 'yashhonda',
      name: 'Finance Controller',
      phone: '9822000006',
      punch: '1006',
      role: 'Finance',
      role_key: 'Finance',
      location: 'Bigwing',
      dept: 'Finance',
      desig: 'Chief Financial Officer',
      doj: '2021-04-01',
      salary: 0,
      password: 'Password@1',
      must_change_password: false
    },
    {
      user_key: 'DEMO-AUDITOR',
      emp_key: 'SYS-AUDITOR',
      org_key: 'yashhonda',
      name: 'Statutory Auditor',
      phone: '9822000007',
      punch: '1007',
      role: 'Auditor',
      role_key: 'Auditor',
      location: 'Bigwing',
      dept: 'Compliance',
      desig: 'External Auditor',
      doj: '2022-01-15',
      salary: 0,
      password: 'Password@1',
      must_change_password: false
    },
    {
      user_key: 'DEMO-MANAGER',
      emp_key: 'SYS-MANAGER',
      org_key: 'yashhonda',
      name: 'Workshop Manager',
      phone: '9822000008',
      punch: '1008',
      role: 'Manager',
      role_key: 'Manager',
      location: 'Wadki',
      dept: 'Service',
      desig: 'Works Manager',
      doj: '2020-08-01',
      salary: 45000,
      password: 'Password@1',
      must_change_password: false
    }
  ];

  for (const u of demoUsers) {
    const hash = await hashPassword(u.password);
    await query(
      `INSERT INTO provisioned_users (
         user_key, org_key, emp_key, name, phone, punch, role, role_key,
         location, dept, desig, doj, salary, password_value, password_hash,
         must_change_password, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8,
         $9, $10, $11, $12, $13, '[MIGRATED]', $14,
         $15, NOW()
       )
       ON CONFLICT (user_key) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           password_value = '[MIGRATED]',
           must_change_password = EXCLUDED.must_change_password,
           role = EXCLUDED.role,
           role_key = EXCLUDED.role_key,
           updated_at = NOW()`,
      [
        u.user_key,
        u.org_key,
        u.emp_key,
        u.name,
        u.phone,
        u.punch,
        u.role,
        u.role_key,
        u.location,
        u.dept,
        u.desig,
        u.doj,
        u.salary,
        hash,
        u.must_change_password
      ]
    );
    console.log(`[Seed] Seeded user ${u.name} (${u.phone}, role=${u.role_key}, mustChangePassword=${u.must_change_password})`);
  }

  await closePool();
  console.log('[Seed] Done.');
}

seed().catch(err => {
  console.error('[Seed] Error:', err);
  process.exit(1);
});
