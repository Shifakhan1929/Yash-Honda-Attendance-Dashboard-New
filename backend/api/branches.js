/**
 * Branch / Dealership Location Management API (/api/branches)
 *
 * Uses existing organizations.locations (JSONB) + org_employees.loc + biometric_devices.location_name.
 * Endpoints:
 * - GET    /api/branches  - List branches with live active/inactive employee counts & device counts
 * - POST   /api/branches  - Add a new branch
 * - PUT    /api/branches  - Rename an existing branch atomically across org, employees, users & devices
 * - DELETE /api/branches  - Safe-delete a branch (blocks with 409 if employees or devices are assigned)
 */

const { sendJson, parseRequestBody } = require('./_lib/http');
const { query: pgQuery, queryOne: pgQueryOne, transaction: pgTransaction, getDatabaseMode } = require('./_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, SOVEREIGN_ROLES, isOwnerOrSuperAdmin, requireOwnerForDelete } = require('./_lib/auth');
const { broadcastToOrg } = require('./_lib/ws-server');
const { isDemoUser } = require('./_lib/demo-sandbox');

const DEFAULT_BRANCHES = ['Bigwing'];

const CANONICAL_LOC_MAP = {
  'BW': 'Bigwing',
  'RW': 'Redwing',
  'WS': 'Wadki',
  'SM': 'Phursungi',
  'SDG': 'Saswad',
  'ALL': 'Bigwing',
  'HQ': 'Bigwing',
  'MAIN FACILITY': 'Bigwing',
  'MAIN BRANCH': 'Bigwing',
  'HADAPSAR HQ': 'Bigwing',
  'PUNE MAIN': 'Bigwing',
  'SERVICE WORKSHOP': 'Wadki',
  'WORKSHOP': 'Wadki',
  'RED WING': 'Redwing',
  'BIG WING': 'Bigwing',
  'SANGVI': 'Saswad',
  'FURSUNGI': 'Phursungi',
  'HAIRPOT': 'Hairport'
};

function normalizeBranchName(raw, knownBranches = DEFAULT_BRANCHES) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'Bigwing';
  const upper = trimmed.toUpperCase();
  if (CANONICAL_LOC_MAP[upper]) return CANONICAL_LOC_MAP[upper];
  const match = (knownBranches || []).find(b => b.toLowerCase() === trimmed.toLowerCase());
  return match || trimmed;
}

function getAllAliasesForBranch(branchName) {
  const target = String(branchName || '').trim();
  const aliases = new Set([target.toLowerCase()]);
  for (const [alias, canonical] of Object.entries(CANONICAL_LOC_MAP)) {
    if (canonical.toLowerCase() === target.toLowerCase()) {
      aliases.add(alias.toLowerCase());
    }
  }
  return Array.from(aliases);
}

function resolveDefaultBrandForBranch(branchName) {
  return /\bhairport\b/i.test(String(branchName || '').trim()) ? 'Hairport' : 'Yash Honda';
}

function buildDefaultHrFooter(brandName) {
  return `Please save this official ${brandName} HR number in your contacts to ensure uninterrupted attendance alerts.`;
}

function getBranchBrandConfig(branchName, branchBrands = {}) {
  const key = String(branchName || '').trim().toLowerCase();
  let stored = null;
  if (branchBrands && typeof branchBrands === 'object') {
    for (const [k, v] of Object.entries(branchBrands)) {
      if (String(k || '').trim().toLowerCase() === key && v && typeof v === 'object') {
        stored = v;
        break;
      }
    }
  }
  const brandName = String(stored?.brandName || '').trim() || resolveDefaultBrandForBranch(branchName);
  const hrFooter = String(stored?.hrFooter || '').trim() || buildDefaultHrFooter(brandName);
  return { brandName, hrFooter };
}

async function resolveOrgBranchesList(tx, orgKey) {
  const orgRow = await tx.query('SELECT locations FROM organizations WHERE org_key = $1 LIMIT 1', [orgKey]);
  const stored = orgRow.rows?.[0]?.locations;
  if (Array.isArray(stored)) {
    return stored.map(x => String(x || '').trim()).filter(Boolean);
  }
  return [...DEFAULT_BRANCHES];
}

async function handleListBranches(req, res, authUser) {
  const orgKey = String(req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  if (isDemoUser(authUser)) {
    return sendJson(res, 200, {
      ok: true,
      demoSandbox: true,
      orgKey,
      branches: [
        {
          name: 'Demo Showroom',
          brandName: 'Yash Honda & Hairport (Demo)',
          hrFooter: '',
          totalEmployees: 1,
          activeEmployees: 1,
          inactiveEmployees: 0,
          deviceCount: 0
        }
      ]
    });
  }

  if (getDatabaseMode() === 'mock') {
    return sendJson(res, 200, {
      ok: true,
      orgKey,
      branches: DEFAULT_BRANCHES.map(name => ({
        name,
        totalEmployees: 0,
        activeEmployees: 0,
        inactiveEmployees: 0,
        deviceCount: 0
      }))
    });
  }

  try {
    const [orgRow, empRes, devRes] = await Promise.all([
      pgQueryOne('SELECT locations, company_profile FROM organizations WHERE org_key = $1 LIMIT 1', [orgKey]),
      pgQuery('SELECT emp_key, loc, extra_meta FROM org_employees WHERE org_key = $1', [orgKey]),
      pgQuery('SELECT device_id, location_name FROM biometric_devices WHERE org_key = $1', [orgKey]).catch(() => ({ rows: [] }))
    ]);

    const branchBrands = (orgRow?.company_profile && typeof orgRow.company_profile.branchBrands === 'object')
      ? orgRow.company_profile.branchBrands
      : {};
    const hasExplicitLocations = Array.isArray(orgRow?.locations);
    const baseList = hasExplicitLocations
      ? orgRow.locations.map(x => String(x || '').trim()).filter(Boolean)
      : [...DEFAULT_BRANCHES];

    const branchMap = new Map();
    for (const b of baseList) {
      const brandCfg = getBranchBrandConfig(b, branchBrands);
      branchMap.set(b.toLowerCase(), {
        name: b,
        brandName: brandCfg.brandName,
        hrFooter: brandCfg.hrFooter,
        totalEmployees: 0,
        activeEmployees: 0,
        inactiveEmployees: 0,
        deviceCount: 0
      });
    }

    for (const emp of (empRes.rows || [])) {
      const rawLoc = String(emp.loc || '').trim();
      const norm = normalizeBranchName(rawLoc, baseList);
      const key = norm.toLowerCase();
      if (!branchMap.has(key)) {
        // Never resurrect deleted branches when organizations.locations is already explicitly managed
        if (hasExplicitLocations) continue;
        const brandCfg = getBranchBrandConfig(norm, branchBrands);
        branchMap.set(key, {
          name: norm,
          brandName: brandCfg.brandName,
          hrFooter: brandCfg.hrFooter,
          totalEmployees: 0,
          activeEmployees: 0,
          inactiveEmployees: 0,
          deviceCount: 0
        });
      }
      const entry = branchMap.get(key);
      const meta = emp.extra_meta || {};
      const isInactive = Boolean(meta.terminated) || String(meta.status || '').toLowerCase() === 'inactive';
      entry.totalEmployees += 1;
      if (isInactive) entry.inactiveEmployees += 1;
      else entry.activeEmployees += 1;
    }

    for (const dev of (devRes.rows || [])) {
      const norm = normalizeBranchName(dev.location_name, baseList);
      const key = norm.toLowerCase();
      if (branchMap.has(key)) {
        branchMap.get(key).deviceCount += 1;
      }
    }

    return sendJson(res, 200, {
      ok: true,
      orgKey,
      branches: Array.from(branchMap.values())
    });
  } catch (err) {
    console.error('[branches] List failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to load branches: ' + err.message });
  }
}

async function handleCreateBranch(req, res, authUser) {
  if (!checkPermission(req, res, 'companyProfile') && !checkPermission(req, res, 'masterBio_addEmployee') && !SOVEREIGN_ROLES.has(authUser.role)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient privileges to add branches.' });
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const branchName = String(body.name || body.branchName || '').trim();
  if (!branchName) {
    return sendJson(res, 400, { ok: false, error: 'Branch name is required.' });
  }
  if (branchName.length > 80) {
    return sendJson(res, 400, { ok: false, error: 'Branch name must be 80 characters or fewer.' });
  }

  try {
    return await pgTransaction(async (tx) => {
      const currentList = await resolveOrgBranchesList(tx, orgKey);
      if (currentList.some(b => b.toLowerCase() === branchName.toLowerCase())) {
        return sendJson(res, 409, { ok: false, error: `Branch "${branchName}" already exists.` });
      }

      const updatedList = [...currentList, branchName];
      const brandName = String(body.brandName || '').trim() || resolveDefaultBrandForBranch(branchName);
      const hrFooter = String(body.hrFooter || '').trim() || buildDefaultHrFooter(brandName);
      const orgProfileRes = await tx.query('SELECT company_profile FROM organizations WHERE org_key = $1 LIMIT 1', [orgKey]);
      const existingProfile = (orgProfileRes.rows?.[0]?.company_profile && typeof orgProfileRes.rows[0].company_profile === 'object')
        ? orgProfileRes.rows[0].company_profile
        : {};
      const nextBrands = { ...(existingProfile.branchBrands || {}), [branchName]: { brandName, hrFooter } };
      await tx.query(
        'UPDATE organizations SET locations = $1::jsonb, company_profile = $2::jsonb, updated_at = NOW() WHERE org_key = $3',
        [JSON.stringify(updatedList), JSON.stringify({ ...existingProfile, branchBrands: nextBrands }), orgKey]
      );

      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'BRANCH_CREATED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, branchName, JSON.stringify({ branchName })]
      );

      broadcastToOrg(orgKey, { type: 'BRANCH_UPDATED', resource: 'branch', action: 'created', branchName });

      return sendJson(res, 201, {
        ok: true,
        message: `Branch "${branchName}" created successfully.`,
        branches: updatedList
      });
    });
  } catch (err) {
    console.error('[branches] Create failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to create branch: ' + err.message });
  }
}

async function handleRenameBranch(req, res, authUser) {
  if (!checkPermission(req, res, 'companyProfile') && !checkPermission(req, res, 'masterBio_editStaff') && !SOVEREIGN_ROLES.has(authUser.role)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient privileges to rename branches.' });
  }

  let body;
  try {
    body = await parseRequestBody(req);
  } catch {
    return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload.' });
  }

  const orgKey = String(body.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const oldName = String(body.oldName || '').trim();
  const newName = String(body.newName || '').trim();
  const hasBrandUpdate = body.brandName !== undefined || body.hrFooter !== undefined;

  if (!oldName || !newName) {
    return sendJson(res, 400, { ok: false, error: 'Both oldName and newName are required.' });
  }
  if (oldName === newName && !hasBrandUpdate) {
    return sendJson(res, 200, { ok: true, message: 'No changes made.', updatedEmployees: 0 });
  }

  try {
    return await pgTransaction(async (tx) => {
      const orgRes = await tx.query('SELECT locations, company_profile FROM organizations WHERE org_key = $1 LIMIT 1', [orgKey]);
      const stored = orgRes.rows?.[0]?.locations;
      const currentList = Array.isArray(stored)
        ? stored.map(x => String(x || '').trim()).filter(Boolean)
        : [...DEFAULT_BRANCHES];
      const oldIdx = currentList.findIndex(b => b.toLowerCase() === oldName.toLowerCase());
      if (oldIdx === -1) {
        return sendJson(res, 404, { ok: false, error: `Branch "${oldName}" not found.` });
      }
      if (oldName !== newName && currentList.some((b, idx) => idx !== oldIdx && b.toLowerCase() === newName.toLowerCase())) {
        return sendJson(res, 409, { ok: false, error: `Branch "${newName}" already exists.` });
      }

      const existingProfile = (orgRes.rows?.[0]?.company_profile && typeof orgRes.rows[0].company_profile === 'object')
        ? orgRes.rows[0].company_profile
        : {};
      const nextBrands = { ...(existingProfile.branchBrands || {}) };
      const prevCfg = getBranchBrandConfig(oldName, nextBrands);
      for (const k of Object.keys(nextBrands)) {
        if (k.toLowerCase() === oldName.toLowerCase()) delete nextBrands[k];
      }
      const nextBrandName = body.brandName !== undefined
        ? (String(body.brandName || '').trim() || resolveDefaultBrandForBranch(newName))
        : prevCfg.brandName;
      const nextHrFooter = body.hrFooter !== undefined
        ? (String(body.hrFooter || '').trim() || buildDefaultHrFooter(nextBrandName))
        : prevCfg.hrFooter;
      nextBrands[newName] = { brandName: nextBrandName, hrFooter: nextHrFooter };

      const updatedList = currentList.map((b, idx) => (idx === oldIdx ? newName : b));
      await tx.query(
        'UPDATE organizations SET locations = $1::jsonb, company_profile = $2::jsonb, updated_at = NOW() WHERE org_key = $3',
        [JSON.stringify(updatedList), JSON.stringify({ ...existingProfile, branchBrands: nextBrands }), orgKey]
      );

      if (oldName === newName) {
        broadcastToOrg(orgKey, { type: 'BRANCH_UPDATED', resource: 'branch', action: 'updated', branchName: newName });
        return sendJson(res, 200, {
          ok: true,
          message: `Updated brand & HR footer for "${newName}".`,
          oldName,
          newName,
          updatedEmployees: 0,
          branches: updatedList
        });
      }

      const aliases = getAllAliasesForBranch(oldName);

      // Update employees assigned to this branch (exact or canonical alias)
      const empUpd = await tx.query(
        `UPDATE org_employees
         SET loc = $1, updated_at = NOW()
         WHERE org_key = $2 AND LOWER(TRIM(COALESCE(loc, ''))) = ANY($3::text[])
         RETURNING emp_key`,
        [newName, orgKey, aliases]
      );

      // Update provisioned users
      await tx.query(
        `UPDATE provisioned_users
         SET location = $1, updated_at = NOW()
         WHERE org_key = $2 AND LOWER(TRIM(COALESCE(location, ''))) = ANY($3::text[])`,
        [newName, orgKey, aliases]
      );

      // Update registered biometric devices
      await tx.query(
        `UPDATE biometric_devices
         SET location_name = $1, updated_at = NOW()
         WHERE org_key = $2 AND LOWER(TRIM(COALESCE(location_name, ''))) = ANY($3::text[])`,
        [newName, orgKey, aliases]
      );

      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'BRANCH_RENAMED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, newName, JSON.stringify({ oldName, newName, updatedEmployees: empUpd.rows.length })]
      );

      broadcastToOrg(orgKey, { type: 'BRANCH_UPDATED', resource: 'branch', action: 'renamed', oldName, newName });

      return sendJson(res, 200, {
        ok: true,
        message: `Renamed branch "${oldName}" to "${newName}" (${empUpd.rows.length} employee(s) updated).`,
        oldName,
        newName,
        updatedEmployees: empUpd.rows.length,
        branches: updatedList
      });
    });
  } catch (err) {
    console.error('[branches] Rename failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to rename branch: ' + err.message });
  }
}

async function handleDeleteBranch(req, res, authUser) {
  if (!requireOwnerForDelete(req, res, 'branches')) return;
  if (!checkPermission(req, res, 'companyProfile') && !checkPermission(req, res, 'masterBio_editStaff') && !SOVEREIGN_ROLES.has(authUser.role)) {
    return sendJson(res, 403, { ok: false, error: 'Forbidden: Insufficient privileges to delete branches.' });
  }

  let body = {};
  try {
    body = await parseRequestBody(req);
  } catch {}

  const orgKey = String(body.orgKey || req.query.orgKey || authUser.orgKey || 'yashhonda').toLowerCase().trim();
  if (!enforceOrgAccess(req, res, orgKey)) return;

  const branchName = String(body.name || body.branchName || req.query.name || '').trim();
  if (!branchName) {
    return sendJson(res, 400, { ok: false, error: 'Branch name is required.' });
  }

  try {
    return await pgTransaction(async (tx) => {
      const currentList = await resolveOrgBranchesList(tx, orgKey);
      const idx = currentList.findIndex(b => b.toLowerCase() === branchName.toLowerCase());
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, error: `Branch "${branchName}" not found.` });
      }

      const aliases = getAllAliasesForBranch(branchName);

      const updatedList = currentList.filter((_, i) => i !== idx);
      const fallbackLoc = updatedList[0] || '';

      // Safe-delete check 1: Assigned employees (Owner can force-delete & reassign)
      const empCountRes = await tx.query(
        `SELECT COUNT(*)::int AS cnt FROM org_employees
         WHERE org_key = $1 AND LOWER(TRIM(COALESCE(loc, ''))) = ANY($2::text[])`,
        [orgKey, aliases]
      );
      const assignedEmployees = empCountRes.rows[0]?.cnt || 0;
      if (assignedEmployees > 0) {
        if (!isOwnerOrSuperAdmin(authUser)) {
          return sendJson(res, 409, {
            ok: false,
            error: `Cannot delete branch "${branchName}" because ${assignedEmployees} employee(s) are currently assigned to it. Please reassign those employees to another branch first.`
          });
        }
        await tx.query(
          `UPDATE org_employees SET loc = $1, updated_at = NOW()
           WHERE org_key = $2 AND LOWER(TRIM(COALESCE(loc, ''))) = ANY($3::text[])`,
          [fallbackLoc, orgKey, aliases]
        );
        await tx.query(
          `UPDATE provisioned_users SET location = $1, updated_at = NOW()
           WHERE org_key = $2 AND LOWER(TRIM(COALESCE(location, ''))) = ANY($3::text[])`,
          [fallbackLoc, orgKey, aliases]
        );
      }

      // Safe-delete check 2: Registered biometric devices (Owner can force-delete & reassign)
      const devCountRes = await tx.query(
        `SELECT COUNT(*)::int AS cnt FROM biometric_devices
         WHERE org_key = $1 AND LOWER(TRIM(COALESCE(location_name, ''))) = ANY($2::text[])`,
        [orgKey, aliases]
      );
      const assignedDevices = devCountRes.rows[0]?.cnt || 0;
      if (assignedDevices > 0) {
        if (!isOwnerOrSuperAdmin(authUser)) {
          return sendJson(res, 409, {
            ok: false,
            error: `Cannot delete branch "${branchName}" because ${assignedDevices} biometric device(s) are registered to it. Reassign or remove the device(s) first.`
          });
        }
        await tx.query(
          `UPDATE biometric_devices SET location_name = $1, updated_at = NOW()
           WHERE org_key = $2 AND LOWER(TRIM(COALESCE(location_name, ''))) = ANY($3::text[])`,
          [fallbackLoc, orgKey, aliases]
        );
      }
      await tx.query(
        'UPDATE organizations SET locations = $1::jsonb, updated_at = NOW() WHERE org_key = $2',
        [JSON.stringify(updatedList), orgKey]
      );

      const actor = authUser.name || authUser.phone || 'Admin';
      await tx.query(
        `INSERT INTO audit_logs (org_key, action, actor, target_key, details, created_at)
         VALUES ($1, 'BRANCH_DELETED', $2, $3, $4::jsonb, NOW())`,
        [orgKey, actor, branchName, JSON.stringify({ branchName })]
      );

      broadcastToOrg(orgKey, { type: 'BRANCH_UPDATED', resource: 'branch', action: 'deleted', branchName });

      return sendJson(res, 200, {
        ok: true,
        message: `Branch "${branchName}" deleted successfully.`,
        branches: updatedList
      });
    });
  } catch (err) {
    console.error('[branches] Delete failed:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to delete branch: ' + err.message });
  }
}

module.exports = async function handler(req, res) {
  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  switch (req.method) {
    case 'GET':
      return handleListBranches(req, res, authUser);
    case 'POST':
      return handleCreateBranch(req, res, authUser);
    case 'PUT':
      return handleRenameBranch(req, res, authUser);
    case 'DELETE':
      return handleDeleteBranch(req, res, authUser);
    default:
      res.setHeader('Allow', 'GET, POST, PUT, DELETE');
      return sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed.` });
  }
};
