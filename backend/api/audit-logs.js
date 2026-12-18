/**
 * GET /api/audit-logs?orgKey=...&scope=muster&limit=250
 * Returns structured single-line Muster edit logs from audit_logs,
 * enriched with employee name, punch ID, and branch from org_employees.
 */
const { sendJson } = require('./_lib/http');
const { getDatabaseMode, select: pgSelect } = require('./_lib/db');
const { authenticateRequest } = require('./_lib/auth');

const MONTH_SHORTS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMusterDay(day, monthIdx) {
  const d = Number(day);
  const m = Number(monthIdx);
  if (!Number.isInteger(d) || d < 1 || d > 31 || !Number.isInteger(m) || m < 0 || m > 11) return '-';
  return `${d} ${MONTH_SHORTS[m]}`;
}

function buildMonthKey(year, monthIdx) {
  const y = Number(year);
  const m = Number(monthIdx);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 0 || m > 11) return '';
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function normalizeAuditRow(row, empMap) {
  const d = (row.details && typeof row.details === 'object') ? row.details : {};
  const action = String(row.action || '').trim();
  const createdAt = row.created_at ? new Date(row.created_at) : new Date();
  const targetKey = String(row.target_key || d.empKey || '').trim();
  const empMeta = empMap.get(targetKey) || {};

  if (action === 'MUSTER_CELL_EDIT') {
    const year = Number(d.year || createdAt.getFullYear());
    const monthIdx = Number.isInteger(Number(d.monthIdx)) ? Number(d.monthIdx) : createdAt.getMonth();
    const day = Number(d.day || 0);
    return {
      id: String(row.id || ''),
      action,
      category: d.category === 'timing' ? 'timing' : 'status',
      createdAt: createdAt.toISOString(),
      monthKey: buildMonthKey(year, monthIdx),
      year,
      monthIdx,
      day,
      musterDay: formatMusterDay(day, monthIdx),
      empKey: targetKey,
      empName: String(d.empName || empMeta.name || targetKey || 'Staff'),
      punc: String(d.punc || empMeta.punc || ''),
      branch: String(d.branch || empMeta.loc || ''),
      fromCode: String(d.fromCode || '-'),
      toCode: String(d.toCode || '-'),
      detail: String(d.detail || 'Muster cell updated'),
      actor: String(row.actor || 'Admin')
    };
  }

  // Reconciler / Regularization / Leave / Import events
  const istDate = new Date(createdAt.getTime() + (330 * 60 * 1000));
  const fallbackYear = istDate.getUTCFullYear();
  const fallbackMonthIdx = istDate.getUTCMonth();

  if (action === 'BIOMETRIC_RECONCILIATION_COMPLETED') {
    const targetDate = String(d.targetDate || d.dateIso || '').trim();
    const mDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(targetDate);
    const y = mDate ? Number(mDate[1]) : fallbackYear;
    const mIdx = mDate ? (Number(mDate[2]) - 1) : fallbackMonthIdx;
    const dy = mDate ? Number(mDate[3]) : istDate.getUTCDate();
    const updated = d.employeesUpdated ?? d.updatedCount ?? '';
    const punches = d.punchesProcessed ?? d.reconciledPunches ?? '';
    const detailBits = [];
    if (updated !== '') detailBits.push(`Employees: ${updated}`);
    if (punches !== '') detailBits.push(`Punches: ${punches}`);
    if (d.reason) detailBits.push(String(d.reason));
    return {
      id: String(row.id || ''),
      action,
      category: 'sync',
      createdAt: createdAt.toISOString(),
      monthKey: buildMonthKey(y, mIdx),
      year: y,
      monthIdx: mIdx,
      day: dy,
      musterDay: mDate ? formatMusterDay(dy, mIdx) : 'All Days',
      empKey: targetKey,
      empName: targetKey ? (empMeta.name || targetKey) : 'All Staff (Auto Sync)',
      punc: empMeta.punc || '',
      branch: empMeta.loc || 'All Branches',
      fromCode: 'AUTO',
      toCode: 'SYNC',
      detail: detailBits.join(' | ') || 'Biometric rules re-synced',
      actor: String(row.actor || 'System Auto')
    };
  }

  if (action.startsWith('REGULARIZATION_') || action.startsWith('LEAVE_')) {
    const dateStr = String(d.date || d.startDate || '').trim();
    const mDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    const y = mDate ? Number(mDate[1]) : fallbackYear;
    const mIdx = mDate ? (Number(mDate[2]) - 1) : fallbackMonthIdx;
    const dy = mDate ? Number(mDate[3]) : istDate.getUTCDate();
    const isApproved = action.includes('APPROVED');
    return {
      id: String(row.id || ''),
      action,
      category: 'status',
      createdAt: createdAt.toISOString(),
      monthKey: buildMonthKey(y, mIdx),
      year: y,
      monthIdx: mIdx,
      day: dy,
      musterDay: mDate ? formatMusterDay(dy, mIdx) : '-',
      empKey: targetKey,
      empName: String(d.empName || empMeta.name || targetKey || 'Staff'),
      punc: String(d.punc || empMeta.punc || ''),
      branch: String(d.branch || empMeta.loc || ''),
      fromCode: String(d.fromStatus || d.currentStatus || '-'),
      toCode: isApproved ? String(d.requestedStatus || d.leaveType || 'P') : 'REJ',
      detail: String(d.reason || d.remarks || action.replace(/_/g, ' ')),
      actor: String(row.actor || 'Admin')
    };
  }

  return null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  const authUser = await authenticateRequest(req);
  if (!authUser) {
    return sendJson(res, 401, { ok: false, error: 'Authentication required' });
  }

  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const orgKey = String(reqUrl.searchParams.get('orgKey') || authUser.orgKey || 'yashhonda').trim().toLowerCase();
    const limit = Math.min(500, Math.max(20, Number(reqUrl.searchParams.get('limit') || 250)));

    if (getDatabaseMode() !== 'postgres') {
      return sendJson(res, 200, { ok: true, logs: [] });
    }

    const [auditRows, empRows] = await Promise.all([
      pgSelect(
        `SELECT id, org_key, action, actor, target_key, details, created_at
         FROM audit_logs
         WHERE org_key = $1
           AND action IN (
             'MUSTER_CELL_EDIT',
             'BIOMETRIC_RECONCILIATION_COMPLETED',
             'REGULARIZATION_APPROVED',
             'REGULARIZATION_REJECTED',
             'LEAVE_APPROVED',
             'LEAVE_REJECTED'
           )
         ORDER BY created_at DESC
         LIMIT $2`,
        [orgKey, limit]
      ),
      pgSelect(
        `SELECT emp_key, name, punc, loc FROM org_employees WHERE org_key = $1`,
        [orgKey]
      )
    ]);

    const empMap = new Map();
    for (const e of empRows || []) {
      empMap.set(String(e.emp_key || ''), {
        name: e.name || '',
        punc: e.punc || '',
        loc: e.loc || ''
      });
    }

    const logs = (auditRows || [])
      .map(r => normalizeAuditRow(r, empMap))
      .filter(Boolean);

    return sendJson(res, 200, { ok: true, orgKey, logs });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err.message || 'Failed to load audit logs' });
  }
};
