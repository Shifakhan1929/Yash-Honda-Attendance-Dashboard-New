/**
 * Master Biometric Attendance History API Endpoint (GET /api/biometrics/history)
 *
 * Returns complete employee Punch IN / Punch OUT history across all biometric devices:
 * - mode='daily' (default): aggregated per employee x IST date (Punch IN, Punch OUT,
 *   all intermediate scan timestamps, worked duration, reconciled attendance status & shift).
 * - mode='raw': every individual raw scan from raw_biometric_punches annotated with its
 *   derived role within that day (Punch IN, Punch OUT, Intermediate Scan, Single Punch).
 *
 * Security & Governance:
 * - RFC 7519 JWT Bearer authentication required.
 * - 'masterBiometric' RBAC capability enforced (Employee role rejected with HTTP 403).
 * - Strict organization scoping via enforceOrgAccess.
 */

const { sendJson } = require('../_lib/http');
const { getDatabaseMode, select: pgSelect } = require('../_lib/db');
const { authenticateToken, checkPermission, enforceOrgAccess, SOVEREIGN_ROLES } = require('../_lib/auth');
const { toIstComponents } = require('../_lib/biometric-reconciler');
const { getOrgAttendanceRules } = require('../_lib/rules');

const mockStore = {
  punches: [],
  employees: [],
  devices: [],
  attendanceMonthly: []
};

function resetMockBiometricHistoryStore() {
  mockStore.punches = [];
  mockStore.employees = [];
  mockStore.devices = [];
  mockStore.attendanceMonthly = [];
}

function getIstDateIsoNow(offsetDays = 0) {
  const istMs = Date.now() + (330 * 60 * 1000) + (offsetDays * 86400 * 1000);
  return new Date(istMs).toISOString().slice(0, 10);
}

function formatSecondsDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function enumerateMonthPairs(startIso, endIso) {
  const [sy, sm] = startIso.split('-').map(Number);
  const [ey, em] = endIso.split('-').map(Number);
  const pairs = [];
  let curY = sy;
  let curM = sm - 1;
  const endY = ey;
  const endM = em - 1;
  let guard = 0;
  while ((curY < endY || (curY === endY && curM <= endM)) && guard < 24) {
    pairs.push({ year: curY, monthIdx: curM });
    curM += 1;
    if (curM > 11) {
      curM = 0;
      curY += 1;
    }
    guard += 1;
  }
  return pairs;
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. GET is required.' });
  }

  const authUser = await authenticateToken(req, res);
  if (!authUser) return;

  if (!checkPermission(req, res, 'masterBiometric')) return;

  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const queryOrg = url.searchParams.get('orgKey') ? String(url.searchParams.get('orgKey')).trim().toLowerCase() : null;
    const roleLower = String(authUser.role || '').trim().toLowerCase();

    let orgKey = String(authUser.orgKey || 'yashhonda').trim().toLowerCase();
    if (queryOrg) {
      if (SOVEREIGN_ROLES.has(roleLower)) {
        orgKey = queryOrg;
      } else {
        if (!enforceOrgAccess(req, res, queryOrg)) return;
      }
    }

    const mode = String(url.searchParams.get('mode') || 'daily').trim().toLowerCase() === 'raw' ? 'raw' : 'daily';
    const defaultEnd = getIstDateIsoNow(0);
    const defaultStart = getIstDateIsoNow(-6);
    let startDate = String(url.searchParams.get('startDate') || defaultStart).trim().slice(0, 10);
    let endDate = String(url.searchParams.get('endDate') || defaultEnd).trim().slice(0, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) startDate = defaultStart;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) endDate = defaultEnd;
    if (startDate > endDate) {
      const tmp = startDate;
      startDate = endDate;
      endDate = tmp;
    }

    const filterBranch = String(url.searchParams.get('branch') || 'ALL').trim();
    const filterDept = String(url.searchParams.get('dept') || 'ALL').trim();
    const filterDeviceSn = String(url.searchParams.get('deviceSn') || 'ALL').trim();
    const filterEmpKey = String(url.searchParams.get('empKey') || 'ALL').trim();
    const filterPunchRole = String(url.searchParams.get('punchRole') || 'all').trim().toLowerCase();
    const search = String(url.searchParams.get('search') || '').trim().toLowerCase();
    const isExport = url.searchParams.get('export') === '1';

    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const maxLimit = isExport ? 5000 : 200;
    const limit = Math.max(1, Math.min(maxLimit, parseInt(url.searchParams.get('limit') || '50', 10) || 50));

    const startBound = `${startDate}T00:00:00+05:30`;
    const endBound = `${endDate}T23:59:59.999+05:30`;

    let empRows = [];
    let deviceRows = [];
    let punchRows = [];
    let attRows = [];
    let orgRules = { duplicatePunchMinutes: 15 };

    if (getDatabaseMode() !== 'postgres') {
      empRows = mockStore.employees.filter((e) => (e.org_key || 'yashhonda') === orgKey);
      deviceRows = mockStore.devices.filter((d) => (d.org_key || 'yashhonda') === orgKey);
      const startMs = new Date(startBound).getTime();
      const endMs = new Date(endBound).getTime();
      punchRows = mockStore.punches
        .filter((p) => {
          if ((p.org_key || 'yashhonda') !== orgKey) return false;
          const ms = new Date(p.punch_time).getTime();
          return ms >= startMs && ms <= endMs;
        })
        .sort((a, b) => new Date(a.punch_time) - new Date(b.punch_time));
      attRows = mockStore.attendanceMonthly.filter((a) => (a.org_key || 'yashhonda') === orgKey);
    } else {
      const monthPairs = enumerateMonthPairs(startDate, endDate);
      const monthFilterSql = monthPairs.length > 0
        ? ` AND (${monthPairs.map((_, idx) => `(year = $${idx * 2 + 2} AND month_idx = $${idx * 2 + 3})`).join(' OR ')})`
        : '';
      const monthParams = [orgKey];
      for (const mp of monthPairs) {
        monthParams.push(mp.year, mp.monthIdx);
      }

      orgRules = await getOrgAttendanceRules(orgKey).catch(() => ({ duplicatePunchMinutes: 15 }));
      [empRows, deviceRows, punchRows, attRows] = await Promise.all([
        pgSelect(
          `SELECT emp_key, sl, punc, name, dept_name, desig, loc, shift
             FROM org_employees
            WHERE org_key = $1`,
          [orgKey]
        ).catch(() => []),
        pgSelect(
          `SELECT device_id, device_name, serial_number, location_name
             FROM biometric_devices
            WHERE org_key = $1`,
          [orgKey]
        ).catch(() => []),
        pgSelect(
          `SELECT id, device_id, device_sn, enroll_number, punch_time,
                  device_status_code, punch_type, verify_mode, work_code,
                  source_channel, matched_emp_key, processing_status, created_at
             FROM raw_biometric_punches
            WHERE org_key = $1
              AND punch_time >= $2::timestamptz
              AND punch_time <= $3::timestamptz
            ORDER BY punch_time ASC
            LIMIT 25000`,
          [orgKey, startBound, endBound]
        ).catch(() => []),
        monthPairs.length > 0
          ? pgSelect(
              `SELECT emp_key, year, month_idx, days, day_details
                 FROM attendance_monthly
                WHERE org_key = $1${monthFilterSql}`,
              monthParams
            ).catch(() => [])
          : Promise.resolve([])
      ]);
    }

    // Lookup maps
    const empByKey = new Map();
    const empByEnroll = new Map();
    for (const e of empRows) {
      if (e.emp_key) empByKey.set(String(e.emp_key).trim(), e);
      if (e.punc != null && String(e.punc).trim() !== '') {
        empByEnroll.set(String(e.punc).trim(), e);
      }
    }

    const devById = new Map();
    const devBySn = new Map();
    for (const d of deviceRows) {
      if (d.device_id) devById.set(String(d.device_id).trim(), d);
      if (d.serial_number) devBySn.set(String(d.serial_number).trim(), d);
    }

    const attByEmpMonth = new Map();
    for (const a of attRows) {
      attByEmpMonth.set(`${a.emp_key}::${a.year}::${a.month_idx}`, a);
    }

    const branchesSet = new Set();
    const deptsSet = new Set();
    const devicesMap = new Map();

    for (const e of empRows) {
      if (e.loc) branchesSet.add(String(e.loc).trim());
      if (e.dept_name) deptsSet.add(String(e.dept_name).trim());
    }
    for (const d of deviceRows) {
      if (d.location_name) branchesSet.add(String(d.location_name).trim());
      const sn = String(d.serial_number || d.device_id || '').trim();
      if (sn) {
        devicesMap.set(sn, {
          deviceSn: sn,
          deviceName: d.device_name || sn,
          locationName: d.location_name || ''
        });
      }
    }

    // Group raw scans per (personKey, dateIso) chronologically to derive IN / OUT / intermediate scans
    const dailyGroups = new Map();
    const normalizedRaw = [];

    for (const r of punchRows) {
      const ist = toIstComponents(r.punch_time);
      const timeHms = `${String(ist.hours).padStart(2, '0')}:${String(ist.minutes).padStart(2, '0')}:${String(ist.seconds).padStart(2, '0')}`;
      const enroll = String(r.enroll_number || '').trim();
      const matchedKey = r.matched_emp_key ? String(r.matched_emp_key).trim() : '';
      const emp = (matchedKey && empByKey.get(matchedKey)) || (enroll && empByEnroll.get(enroll)) || null;
      const dev = (r.device_id && devById.get(String(r.device_id).trim())) || (r.device_sn && devBySn.get(String(r.device_sn).trim())) || null;

      const deviceSn = String(r.device_sn || dev?.serial_number || 'UNKNOWN').trim();
      const deviceName = String(dev?.device_name || deviceSn).trim();
      const scanLocation = String(dev?.location_name || emp?.loc || 'HQ').trim();

      if (deviceSn && !devicesMap.has(deviceSn)) {
        devicesMap.set(deviceSn, { deviceSn, deviceName, locationName: scanLocation });
      }
      if (scanLocation) branchesSet.add(scanLocation);

      const personKey = emp?.emp_key || matchedKey || `enroll_${enroll}`;
      const empName = emp?.name || `Unmatched (#${enroll})`;
      const empDept = emp?.dept_name || 'Unassigned';
      const empDesig = emp?.desig || 'Staff';
      const empLoc = emp?.loc || scanLocation;
      const isMatched = Boolean(emp || matchedKey);

      const groupKey = `${personKey}::${ist.dateStr}`;
      if (!dailyGroups.has(groupKey)) {
        dailyGroups.set(groupKey, {
          groupKey,
          empKey: emp?.emp_key || matchedKey || '',
          enrollNumber: enroll || emp?.punc || '',
          empName,
          empDept,
          empDesig,
          empBranch: empLoc,
          empShift: emp?.shift || '',
          isMatched,
          dateIso: ist.dateStr,
          year: ist.year,
          monthIdx: ist.monthIdx,
          dayNum: ist.dayNum,
          scans: []
        });
      }

      const rawItem = {
        id: r.id != null ? String(r.id) : `${groupKey}_${ist.timeStr}_${ist.seconds}`,
        groupKey,
        empKey: emp?.emp_key || matchedKey || '',
        enrollNumber: enroll || emp?.punc || '',
        empName,
        empDept,
        empDesig,
        empBranch: empLoc,
        isMatched,
        dateIso: ist.dateStr,
        timeStr: ist.timeStr,
        timeHms,
        punchTimeIso: new Date(r.punch_time).toISOString(),
        punchType: r.punch_type || 'check_in',
        verifyMode: r.verify_mode || 'fingerprint',
        sourceChannel: r.source_channel || 'adms_push',
        deviceSn,
        deviceName,
        location: scanLocation,
        processingStatus: r.processing_status || 'pending',
        punchMs: new Date(r.punch_time).getTime()
      };

      dailyGroups.get(groupKey).scans.push(rawItem);
      normalizedRaw.push(rawItem);
    }

    // Annotate each scan's derived role inside its day group and build Daily IN / OUT records
    const dupWindowMin = Math.max(1, Math.min(60, Number(orgRules?.duplicatePunchMinutes ?? 15) || 15));
    const dailyRecords = [];
    for (const grp of dailyGroups.values()) {
      const scans = grp.scans.sort((a, b) => a.punchMs - b.punchMs);
      const first = scans[0];
      const last = scans[scans.length - 1];
      const spanMin = scans.length > 1 ? Math.round((last.punchMs - first.punchMs) / 60000) : 0;
      const isSinglePunch = scans.length === 1 || (first.timeStr === last.timeStr) || (spanMin < dupWindowMin);

      scans.forEach((sc, idx) => {
        if (isSinglePunch && idx === 0) {
          sc.derivedRole = 'single';
          sc.derivedLabel = scans.length > 1 ? 'Repeat Scan (Single Punch)' : 'Punch IN (No OUT)';
        } else if (idx === 0) {
          sc.derivedRole = 'in';
          sc.derivedLabel = 'Punch IN';
        } else if (idx === scans.length - 1) {
          sc.derivedRole = 'out';
          sc.derivedLabel = 'Punch OUT';
        } else {
          sc.derivedRole = 'mid';
          sc.derivedLabel = `Scan #${idx + 1}`;
        }
        sc.scanIndex = idx + 1;
        sc.dayScanCount = scans.length;
      });

      const attRow = grp.empKey
        ? attByEmpMonth.get(`${grp.empKey}::${grp.year}::${grp.monthIdx}`)
        : null;
      const dayKey = String(grp.dayNum);
      const reconciledStatus = attRow && attRow.days ? String(attRow.days[dayKey] || '').trim() : '';
      const dayDetail = attRow && attRow.day_details ? (attRow.day_details[dayKey] || null) : null;
      const shiftLabel = (dayDetail?.shiftInfo && dayDetail.shiftInfo.start && dayDetail.shiftInfo.end)
        ? `${dayDetail.shiftInfo.start} - ${dayDetail.shiftInfo.end}`
        : (grp.empShift || '');

      const durationStr = !isSinglePunch && last.punchMs > first.punchMs
        ? formatSecondsDuration((last.punchMs - first.punchMs) / 1000)
        : (dayDetail?.duration || '');

      dailyRecords.push({
        id: grp.groupKey,
        dateIso: grp.dateIso,
        empKey: grp.empKey,
        enrollNumber: grp.enrollNumber,
        empName: grp.empName,
        empDept: grp.empDept,
        empDesig: grp.empDesig,
        empBranch: grp.empBranch,
        isMatched: grp.isMatched,
        shiftLabel,
        status: reconciledStatus || (isSinglePunch ? 'MP' : 'P'),
        inTime: first.timeStr,
        inTimeHms: first.timeHms,
        inLocation: first.location,
        inDeviceName: first.deviceName,
        inDeviceSn: first.deviceSn,
        outTime: isSinglePunch ? '' : last.timeStr,
        outTimeHms: isSinglePunch ? '' : last.timeHms,
        outLocation: isSinglePunch ? '' : last.location,
        outDeviceName: isSinglePunch ? '' : last.deviceName,
        outDeviceSn: isSinglePunch ? '' : last.deviceSn,
        isCrossLocation: !isSinglePunch && first.location !== last.location,
        isSinglePunch,
        duration: durationStr,
        scanCount: scans.length,
        scanTimes: scans.map((s) => ({
          id: s.id,
          timeStr: s.timeStr,
          timeHms: s.timeHms,
          role: s.derivedRole,
          label: s.derivedLabel,
          deviceSn: s.deviceSn,
          location: s.location
        })),
        sortMs: first.punchMs
      });
    }

    const matchesBranch = (recBranch, scanBranchList = []) => {
      if (!filterBranch || filterBranch === 'ALL') return true;
      const fb = filterBranch.toLowerCase();
      if (String(recBranch || '').toLowerCase() === fb) return true;
      return scanBranchList.some((b) => String(b || '').toLowerCase() === fb);
    };
    const matchesDept = (dept) => {
      if (!filterDept || filterDept === 'ALL') return true;
      return String(dept || '').toLowerCase() === filterDept.toLowerCase();
    };
    const matchesEmp = (empKey, enroll) => {
      if (!filterEmpKey || filterEmpKey === 'ALL') return true;
      return String(empKey || '') === filterEmpKey || String(enroll || '') === filterEmpKey || `punc_${enroll}` === filterEmpKey;
    };
    const matchesDevice = (sns = []) => {
      if (!filterDeviceSn || filterDeviceSn === 'ALL') return true;
      return sns.some((sn) => String(sn || '') === filterDeviceSn);
    };
    const matchesSearch = (parts = []) => {
      if (!search) return true;
      return parts.some((v) => String(v || '').toLowerCase().includes(search));
    };

    const filteredDaily = dailyRecords
      .filter((d) => {
        if (!matchesBranch(d.empBranch, [d.inLocation, d.outLocation])) return false;
        if (!matchesDept(d.empDept)) return false;
        if (!matchesEmp(d.empKey, d.enrollNumber)) return false;
        if (!matchesDevice(d.scanTimes.map((s) => s.deviceSn))) return false;
        if (filterPunchRole === 'single' && !d.isSinglePunch) return false;
        if (filterPunchRole === 'unmatched' && d.isMatched) return false;
        if (!matchesSearch([d.empName, d.enrollNumber, d.empDept, d.empBranch, d.inDeviceSn, d.outDeviceSn, d.inLocation, d.outLocation, d.status])) return false;
        return true;
      })
      .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.sortMs - a.sortMs);

    const filteredRaw = normalizedRaw
      .filter((r) => {
        if (!matchesBranch(r.empBranch, [r.location])) return false;
        if (!matchesDept(r.empDept)) return false;
        if (!matchesEmp(r.empKey, r.enrollNumber)) return false;
        if (!matchesDevice([r.deviceSn])) return false;
        if (filterPunchRole === 'in' && r.derivedRole !== 'in' && r.derivedRole !== 'single') return false;
        if (filterPunchRole === 'out' && r.derivedRole !== 'out') return false;
        if (filterPunchRole === 'single' && r.derivedRole !== 'single') return false;
        if (filterPunchRole === 'unmatched' && r.isMatched) return false;
        if (!matchesSearch([r.empName, r.enrollNumber, r.empDept, r.empBranch, r.deviceSn, r.deviceName, r.location, r.derivedLabel])) return false;
        return true;
      })
      .sort((a, b) => b.punchMs - a.punchMs);

    const summary = {
      totalPunches: filteredRaw.length,
      dailyRecords: filteredDaily.length,
      uniqueStaff: new Set(filteredDaily.map((d) => d.empKey || d.enrollNumber).filter(Boolean)).size,
      singlePunchDays: filteredDaily.filter((d) => d.isSinglePunch).length,
      unmatchedPunches: filteredRaw.filter((r) => !r.isMatched).length
    };

    const dataset = mode === 'raw' ? filteredRaw : filteredDaily;
    const total = dataset.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const startIdx = (safePage - 1) * limit;
    const rows = dataset.slice(startIdx, startIdx + limit);

    return sendJson(res, 200, {
      ok: true,
      mode,
      orgKey,
      startDate,
      endDate,
      summary,
      filterOptions: {
        branches: Array.from(branchesSet).sort(),
        departments: Array.from(deptsSet).sort(),
        devices: Array.from(devicesMap.values()).sort((a, b) => a.deviceName.localeCompare(b.deviceName))
      },
      rows,
      pagination: {
        page: safePage,
        limit,
        total,
        totalPages
      }
    });
  } catch (err) {
    console.error('[api/biometrics/history GET] Error:', err);
    return sendJson(res, 500, { ok: false, error: 'Failed to load biometric punch history: ' + err.message });
  }
};

module.exports.mockStore = mockStore;
module.exports.resetMockBiometricHistoryStore = resetMockBiometricHistoryStore;
