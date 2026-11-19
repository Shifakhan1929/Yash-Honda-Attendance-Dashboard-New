const fs = require('fs');
const path = require('path');

// Load environment from backend/.env.local
const envFiles = [
  path.resolve(__dirname, '../.env.local'),
  path.resolve(__dirname, '../../.env.local'),
  path.resolve(__dirname, '../../.env')
];
for (const envPath of envFiles) {
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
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

const { query, closePool } = require('../api/_lib/db');
const { RBAC_PERMISSIONS } = require('../api/_lib/auth');

// Read frontend constants for DEFAULT_RBAC
const constantsFile = fs.readFileSync(path.resolve(__dirname, '../../frontend/src/utils/constants.js'), 'utf8');

// Extract DEFAULT_RBAC object from constants.js
const defaultRbacMatch = constantsFile.match(/export const DEFAULT_RBAC = (\{[\s\S]*?\n\};)/);
let DEFAULT_RBAC = {};
if (defaultRbacMatch) {
  // Safe evaluation of the object literal
  const cleanObj = defaultRbacMatch[1].replace(/;$/, '');
  DEFAULT_RBAC = Function('"use strict"; return (' + cleanObj + ')')();
}

async function audit() {
  console.log('=====================================================');
  console.log('   STEP 4.5: ROLE PERMISSION MATRIX HARDENING AUDIT  ');
  console.log('=====================================================\n');

  // 1. Inspect DB Permissions
  const allPermsRes = await query('SELECT permission_key, section_key, label FROM permissions ORDER BY section_key, permission_key');
  console.log(`[1] Total Permissions in Database: ${allPermsRes.rows.length}`);

  // 2. Inspect DB Role Permissions
  const rolePermsRes = await query('SELECT role_key, permission_key FROM role_permissions WHERE is_granted = TRUE ORDER BY role_key, permission_key');
  const dbPermsByRole = {};
  for (const row of rolePermsRes.rows) {
    if (!dbPermsByRole[row.role_key]) dbPermsByRole[row.role_key] = new Set();
    dbPermsByRole[row.role_key].add(row.permission_key);
  }

  console.log('[2] Database Permissions Per Role:');
  for (const [r, set] of Object.entries(dbPermsByRole)) {
    console.log(`    - ${r}: ${set.size} permissions`);
  }

  // 3. Inspect Frontend DEFAULT_RBAC
  const feRoles = Object.keys(DEFAULT_RBAC);
  console.log(`\n[3] Frontend DEFAULT_RBAC Roles: ${feRoles.join(', ')}`);
  for (const r of feRoles) {
    const obj = DEFAULT_RBAC[r];
    if (obj.all === true) {
      console.log(`    - ${r}: { all: true } (Sovereign)`);
    } else {
      const activeKeys = Object.keys(obj).filter(k => obj[k] === true);
      console.log(`    - ${r}: ${activeKeys.length} permissions active`);
    }
  }

  // 4. Triangulate Parity: DB vs backend auth.js vs frontend DEFAULT_RBAC
  console.log('\n[4] Parity Triangulation Across All 7 Roles:');
  const roles = ['Admin', 'CEO', 'HR', 'Finance', 'Auditor', 'Manager', 'Employee'];
  let issues = 0;

  for (const role of roles) {
    console.log(`\n--- Auditing Role: ${role} ---`);
    const dbSet = dbPermsByRole[role] || new Set();
    const authPerms = RBAC_PERMISSIONS[role];
    const feObj = DEFAULT_RBAC[role] || {};

    if (role === 'Admin' || role === 'CEO') {
      if (authPerms.all !== true) {
        console.error(`  [ISSUE] ${role} should have { all: true } in auth.js!`);
        issues++;
      } else {
        console.log(`  [OK] auth.js: Sovereign { all: true }`);
      }
      if (feObj.all !== true) {
        console.error(`  [ISSUE] ${role} should have { all: true } in DEFAULT_RBAC!`);
        issues++;
      } else {
        console.log(`  [OK] DEFAULT_RBAC: Sovereign { all: true }`);
      }
      if (dbSet.size !== allPermsRes.rows.length) {
        console.error(`  [ISSUE] ${role} in DB has ${dbSet.size}/${allPermsRes.rows.length} perms!`);
        issues++;
      } else {
        console.log(`  [OK] Database: All ${dbSet.size} permissions granted.`);
      }
      continue;
    }

    // For operational roles (HR, Finance, Auditor, Manager, Employee)
    const feKeys = new Set(Object.keys(feObj).filter(k => feObj[k] === true));

    // Compare auth.js with DB
    for (const p of authPerms) {
      if (!dbSet.has(p)) {
        console.error(`  [DISCREPANCY] ${role}: auth.js has '${p}', but missing in DB!`);
        issues++;
      }
    }
    for (const p of dbSet) {
      if (!authPerms.has(p)) {
        console.error(`  [DISCREPANCY] ${role}: DB has '${p}', but missing in auth.js!`);
        issues++;
      }
    }

    // Compare auth.js with Frontend DEFAULT_RBAC
    for (const p of authPerms) {
      if (!feKeys.has(p)) {
        console.error(`  [DISCREPANCY] ${role}: auth.js has '${p}', but missing in DEFAULT_RBAC!`);
        issues++;
      }
    }
    for (const p of feKeys) {
      if (!authPerms.has(p)) {
        console.error(`  [DISCREPANCY] ${role}: DEFAULT_RBAC has '${p}', but missing in auth.js!`);
        issues++;
      }
    }

    if (authPerms.size === dbSet.size && authPerms.size === feKeys.size) {
      console.log(`  [OK] Perfect 3-way parity (${authPerms.size} permissions): DB == auth.js == DEFAULT_RBAC`);
    }
  }

  console.log('\n=====================================================');
  console.log(`TRIANGULATION AUDIT FINISHED: ${issues} Discrepancies Found`);
  console.log('=====================================================\n');

  await closePool();
}

audit().catch(err => {
  console.error('Audit script failed:', err);
  process.exit(1);
});
