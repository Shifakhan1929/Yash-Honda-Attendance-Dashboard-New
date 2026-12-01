// CEO Executive View — bento layout ported from the client's reference dashboard.
//
// The reference built this screen as a standalone HTML page with its own localStorage
// data engine, so it could only ever show invented numbers (including a demo salon
// tenant) and never received the authenticated JWT. This version keeps the exact same
// visual language — ribbon, day scrubber, 4 KPI tiles, location pills, breakdown matrix,
// MTD exception tiles — but every figure is computed from `allRosterEmployees`, which
// OrgStoreContext hydrates from PostgreSQL and rules-recalculates for the open month.
//
// All counts are precomputed once per (month, day, mode) into an index; the matrix,
// the KPIs and the tiles only read lookups, so switching day or facility stays instant.

import React, { useMemo, useState } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useRules } from '../context/RulesContext';
import CeoDrilldownDrawer from '../components/common/CeoDrilldownDrawer';
import { useModal } from '../context/ModalContext';
import { MONTHS, CURRENT_YEAR, friendlyLocName } from '../utils/constants';
import { getEmployeeDayBiometric } from '../utils/attendanceCalculations';
import { getEmployeeKey, getCalendarDaysInfo } from '../utils/dateHelpers';

const DOW_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const monthDayCount = (monthIdx, year) => getCalendarDaysInfo(monthIdx, year).totalDays;

// Row definition for the breakdown matrix — mirrors the reference exactly.
const DAY_ROWS = [
  { key: 'TOTAL', label: 'TOTAL COUNT', color: '' },
  { key: 'PRESENT', label: 'PRESENT', color: '#059669' },
  { key: 'ABSENT', label: 'ABSENTS', color: '#DC2626' },
  { key: 'LATE', label: 'LATES', color: '#D97706' },
  { key: 'MISSING', label: 'MISSING PUNCH', color: '#0284C7' },
  { key: 'EARLY', label: 'EARLY GOERS', color: '#7C3AED' },
  { key: 'HALF_DAY', label: 'HALF DAY', color: '#2563EB' },
  { key: 'LEAVE', label: 'LEAVE', color: '#9333EA' },
  { key: 'NEWLY', label: 'NEWLY JOINED', color: '#0D9488' },
  { key: 'OT', label: 'OT (HOURS)', color: '#4F46E5' },
  { key: 'TERMINATED', label: 'LEFT / TERMINATED', color: '#DC2626' }
];

const MTD_ROWS = [
  { key: 'TOTAL', label: 'TOTAL STAFF', color: '' },
  { key: 'PRESENT', label: 'PRESENT (SHIFTS)', color: '#059669' },
  { key: 'ABSENT', label: 'ABSENT (SHIFTS)', color: '#DC2626' },
  { key: 'LATE', label: 'LATE OCCURRENCES', color: '#D97706' },
  { key: 'MISSING', label: 'MISSING PUNCHES', color: '#0284C7' },
  { key: 'EARLY', label: 'EARLY DEPARTURES', color: '#7C3AED' },
  { key: 'NEWLY', label: 'NEW RECRUITS MTD', color: '#0D9488' },
  { key: 'OT', label: 'OVERTIME (HOURS)', color: '#4F46E5' },
  { key: 'TERMINATED', label: 'LEFT / TERMINATED', color: '#DC2626' }
];

/**
 * Which metrics does this employee carry — on one day, or across the month?
 * Kept in one place so the matrix, the KPI tiles and the drill-down lists can never
 * disagree with each other.
 */
function classify(emp, { mode, dayNum, monthIdx, year, rules }) {
  const marks = new Set();
  const code = String((emp.days || {})[String(dayNum)] ?? '').trim().toUpperCase();

  if (mode === 'mtd') {
    marks.add('TOTAL');
    if (num(emp.tpd) > 0) marks.add('PRESENT');
    if (num(emp.ab) > 0) marks.add('ABSENT');
    if (num(emp.late) > 0) marks.add('LATE');
    if (num(emp.missing) > 0) marks.add('MISSING');
    if (num(emp.early) > 0) marks.add('EARLY');
    if (num(emp.se) > 0) marks.add('HALF_DAY');
    if (emp.newJoiner) marks.add('NEWLY');
    if (num(emp.otMin) > 0 || num(emp.otHours) > 0 || num(emp.ot) > 0) marks.add('OT');
    if (emp.terminated) marks.add('TERMINATED');
    return marks;
  }

  if (/^LEFT/.test(code) || emp.terminated) {
    marks.add('TERMINATED');
    marks.add('TOTAL');
    return marks;
  }
  if (/^WO\b|SWO|SUN|OFF|^H\b|^HMS/.test(code)) return marks;
  if (/LOP|ABSENT|^A\b|^\d{1,2}A\b|^DA\b/.test(code)) {
    marks.add('ABSENT');
    marks.add('TOTAL');
    return marks;
  }
  if (/MP|MISS/.test(code)) {
    marks.add('MISSING');
    marks.add('TOTAL');
    return marks;
  }
  if (/^(HDL|HD|SE)\b/.test(code)) {
    marks.add('HALF_DAY');
    marks.add('TOTAL');
    if (emp.newJoiner) marks.add('NEWLY');
    return marks;
  }
  if (/^(PL|CL|SL|EL|L|LEAVE)\b/.test(code)) {
    marks.add('LEAVE');
    marks.add('TOTAL');
    if (emp.newJoiner) marks.add('NEWLY');
    return marks;
  }

  const bio = getEmployeeDayBiometric(emp, dayNum, rules, { monthIdx, year });
  const hasActivity = Boolean(code) || Boolean(bio.inTime) || Boolean(bio.outTime);
  if (hasActivity) {
    marks.add('TOTAL');
    if (num(bio.lateMin) > 0) {
      marks.add('LATE');
    } else if (num(bio.earlyMin) > 0) {
      marks.add('EARLY');
    } else {
      marks.add('PRESENT');
    }
    if (num(bio.otMin) > 0 || /OT/.test(code)) marks.add('OT');
    if (emp.newJoiner) marks.add('NEWLY');
  }
  return marks;
}

export default function CeoBentoPage() {
  const { allRosterEmployees, selectedMonthIdx, selectedYear, currentActiveDay, setCurrentActiveDay, switchView, updateEmployeeMaster } = useOrgStore();
  const { rules } = useRules();
  const { openModal, toast } = useModal();

  const [mode, setMode] = useState('day');
  const [locationFilter, setLocationFilter] = useState('all');
  const [layoutMode, setLayoutMode] = useState(() =>
    (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) ? 'mobile' : 'desktop'
  );
  const [drawerDrill, setDrawerDrill] = useState(null);

  const year = Number(selectedYear || CURRENT_YEAR);
  const monthMeta = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 };
  const daysInMonth = monthDayCount(selectedMonthIdx, year);
  const dayNum = Math.min(Math.max(num(currentActiveDay) || 1, 1), daysInMonth);

  const staff = Array.isArray(allRosterEmployees) ? allRosterEmployees : [];

  const applyDay = (nextDay) => {
    const clamped = Math.min(Math.max(nextDay, 1), daysInMonth);
    if (typeof setCurrentActiveDay === 'function') setCurrentActiveDay(clamped);
  };

  // Facility columns, biggest crew first — same order the reference uses.
  const facilities = useMemo(() => {
    const map = new Map();
    staff.forEach((emp) => {
      const name = friendlyLocName(emp.loc);
      map.set(name, (map.get(name) || 0) + 1);
    });
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [staff]);

  // One pass per (month, day, mode): employee marks, per-facility counts, totals.
  const index = useMemo(() => {
    const marksByEmp = new Map();
    const countByFacility = new Map(facilities.map((f) => [f.name, {}]));
    const totals = {};
    const leaveTotals = {};

    facilities.forEach((f) => {
      countByFacility.get(f.name).TOTAL = 0;
    });

    staff.forEach((emp) => {
      const marks = classify(emp, { mode, dayNum, monthIdx: selectedMonthIdx, year, rules });
      const key = getEmployeeKey(emp);
      marksByEmp.set(key, marks);
      const facName = friendlyLocName(emp.loc);
      const bucket = countByFacility.get(facName);
      if (marks.has('TOTAL')) {
        if (bucket) bucket.TOTAL = (bucket.TOTAL || 0) + 1;
        totals.TOTAL = (totals.TOTAL || 0) + 1;
      }

      marks.forEach((metric) => {
        if (metric === 'TOTAL') return;
        if (bucket) bucket[metric] = (bucket[metric] || 0) + 1;
        totals[metric] = (totals[metric] || 0) + 1;
      });
    });

    return { marksByEmp, countByFacility, totals, leaveTotals };
  }, [staff, facilities, mode, dayNum, selectedMonthIdx, year, rules]);

  const listFor = (facilityName, metricKey) => staff.filter((emp) => {
    if (facilityName !== 'all' && friendlyLocName(emp.loc) !== facilityName) return false;
    const marks = index.marksByEmp.get(getEmployeeKey(emp));
    return Boolean(marks && marks.has(metricKey));
  });

  const mtdListFor = (facilityName, metricKey) => staff.filter((emp) => {
    if (facilityName !== 'all' && friendlyLocName(emp.loc) !== facilityName) return false;
    if (metricKey === 'TOTAL') return true;
    const marks = classify(emp, { mode: 'mtd', dayNum, monthIdx: selectedMonthIdx, year, rules });
    return marks.has(metricKey);
  });

  const openDrill = (label, facilityName, metricKey) => {
    const dayList = listFor(facilityName, metricKey);
    const mtdList = mtdListFor(facilityName, metricKey);
    const activeEmployees = mode === 'day' ? dayList : mtdList;
    setDrawerDrill({
      title: label,
      branchLabel: facilityName === 'all' ? 'All Locations' : facilityName,
      employees: activeEmployees
    });
  };

  const openIncidentDrill = (title, metricKey, field) => {
    const ranked = staff
      .map((emp) => ({ emp, n: num(emp[field]) }))
      .filter((row) => row.n > 0)
      .sort((a, b) => b.n - a.n)
      .map((row) => ({ ...row.emp, _incidentCount: row.n }));
    setDrawerDrill({
      title,
      branchLabel: 'All Locations (Hotspots)',
      employees: ranked
    });
  };

  // KPI tiles
  const totalStaff = index.totals.TOTAL || 0;
  const presentCount = index.totals.PRESENT || 0;
  const absentCount = index.totals.ABSENT || 0;
  const lateCount = index.totals.LATE || 0;
  const presentPct = totalStaff > 0 ? ((presentCount / totalStaff) * 100).toFixed(1) : '0.0';
  const absentPct = (presentCount + absentCount) > 0
    ? ((absentCount / (presentCount + absentCount)) * 100).toFixed(1)
    : '0.0';

  // MTD exception tiles
  const hotspots = useMemo(() => {
    const build = (field) => {
      const rows = staff
        .map((emp) => ({ emp, n: num(emp[field]) }))
        .filter((row) => row.n > 0)
        .sort((a, b) => b.n - a.n);
      return {
        sum: rows.reduce((acc, row) => acc + row.n, 0),
        top: rows.slice(0, 2).map((row) => `${String(row.emp.name || '').split(' ')[0]} (${row.n})`)
      };
    };
    return {
      late: build('late'),
      missing: build('missing'),
      absent: build('ab'),
      early: build('early')
    };
  }, [staff]);

  const dow = DOW_SHORT[new Date(year, selectedMonthIdx, dayNum).getDay()];
  const rows = mode === 'day' ? DAY_ROWS : MTD_ROWS;
  const visibleFacilities = locationFilter === 'all'
    ? facilities
    : facilities.filter((f) => f.name === locationFilter);

  const cellValue = (facilityName, metricKey) => {
    if (facilityName === 'all') return index.totals[metricKey] || 0;
    const bucket = index.countByFacility.get(facilityName);
    return (bucket && bucket[metricKey]) || 0;
  };

  const pctValue = (facilityName, metricKey) => {
    if (metricKey === 'TOTAL') return '100%';
    const whole = cellValue(facilityName, 'TOTAL');
    if (!whole) return '0.0%';
    return `${((cellValue(facilityName, metricKey) / whole) * 100).toFixed(1)}%`;
  };

  const hotspotsSub = (bucket) => (bucket.sum > 0 ? `Top: ${bucket.top.join(', ')} →` : 'No records for month');

  return (
    <div id="module-ceo-bento" className={`yh-ceo ${layoutMode === 'mobile' ? 'is-mobile-preview' : 'is-desktop-preview'}`}>

      {/* Ribbon */}
      <div className="yh-ceo-ribbon">
        <div className="yh-ceo-brand">
          <div className="yh-ceo-crown"><i className="fa-solid fa-crown" /></div>
          <div>
            <div className="yh-ceo-title">Owner Executive View</div>
            <div className="yh-ceo-subtitle">
              Yash Honda · {monthMeta.name} {year} · {totalStaff} staff · live from PostgreSQL
            </div>
          </div>
        </div>
        <div
          className="yh-view-toggle"
          role="group"
          aria-label="Layout mode"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            padding: '4px',
            marginLeft: 'auto',
            borderRadius: '9999px',
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            boxShadow: '0 2px 6px rgba(15, 23, 42, 0.08)'
          }}
        >
          <button
            type="button"
            className={`yh-view-pill${layoutMode === 'mobile' ? ' is-active' : ''}`}
            onClick={() => setLayoutMode('mobile')}
            title="Mobile preview layout"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '9999px',
              fontSize: '12px',
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
              backgroundColor: layoutMode === 'mobile' ? '#0F172A' : 'transparent',
              color: layoutMode === 'mobile' ? '#FFFFFF' : '#64748B',
              boxShadow: layoutMode === 'mobile' ? '0 2px 6px rgba(15, 23, 42, 0.22)' : 'none',
              transition: 'all 0.15s ease'
            }}
          >
            <i className="fa-solid fa-mobile-screen-button" style={{ fontSize: 11 }} />
            <span>Mobile</span>
          </button>
          <button
            type="button"
            className={`yh-view-pill${layoutMode === 'desktop' ? ' is-active' : ''}`}
            onClick={() => setLayoutMode('desktop')}
            title="Desktop layout"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 14px',
              borderRadius: '9999px',
              fontSize: '12px',
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
              backgroundColor: layoutMode === 'desktop' ? '#0F172A' : 'transparent',
              color: layoutMode === 'desktop' ? '#FFFFFF' : '#64748B',
              boxShadow: layoutMode === 'desktop' ? '0 2px 6px rgba(15, 23, 42, 0.22)' : 'none',
              transition: 'all 0.15s ease'
            }}
          >
            <i className="fa-solid fa-desktop" style={{ fontSize: 11 }} />
            <span>Desktop</span>
          </button>
        </div>
      </div>

      {/* Day scrubber + Day/MTD switch */}
      <div className="yh-ceo-scrub">
        <div className="yh-ceo-scrubrow">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="yh-scrub-btn" onClick={() => applyDay(dayNum - 1)} disabled={dayNum <= 1} title="Previous day">
              <i className="fa-solid fa-chevron-left" style={{ fontSize: 10 }} />
            </button>
            <div className="yh-scrub-date">
              <i className="fa-regular fa-calendar" style={{ color: '#94A3B8', fontSize: 11 }} />
              <span>{String(dayNum).padStart(2, '0')} {monthMeta.short} {year}</span>
              <span className="yh-dow-badge">{dow}</span>
            </div>
            <button type="button" className="yh-scrub-btn" onClick={() => applyDay(dayNum + 1)} disabled={dayNum >= daysInMonth} title="Next day">
              <i className="fa-solid fa-chevron-right" style={{ fontSize: 10 }} />
            </button>
          </div>

          <div className="yh-mode-switch">
            <button type="button" className={`yh-mode-pill${mode === 'day' ? ' is-active' : ''}`} onClick={() => setMode('day')}>
              <span>Day</span>
            </button>
            <button type="button" className={`yh-mode-pill${mode === 'mtd' ? ' is-active' : ''}`} onClick={() => setMode('mtd')}>
              <i className="fa-solid fa-chart-simple" style={{ fontSize: 9.5, marginRight: 4 }} />
              <span>MTD Data</span>
            </button>
          </div>
        </div>
        <div className="yh-ceo-metasub">
          <span>{mode === 'day' ? 'Realtime daily biometric logs' : `Month-to-date · 01 – ${String(dayNum).padStart(2, '0')} ${monthMeta.short}`}</span>
          <span className="yh-ceo-live">{mode === 'day' ? 'Live punches' : 'Aggregated'}</span>
        </div>
      </div>

      {/* 4 KPI tiles */}
      <div className="yh-kpi-grid">
        <div className="yh-kpi-tile" onClick={() => openDrill('Total Staff', 'all', 'TOTAL')} title="Total staff">
          <span className="yh-kpi-lbl">Total Staff</span>
          <span className="yh-kpi-num">{totalStaff}</span>
          <span className="yh-kpi-sub">{facilities.length} facilities</span>
        </div>
        <div className="yh-kpi-tile tone-present" onClick={() => openDrill('Present', 'all', 'PRESENT')} title="Present">
          <span className="yh-kpi-lbl">Present</span>
          <span className="yh-kpi-num">{presentPct}%</span>
          <span className="yh-kpi-sub">{presentCount} staff</span>
        </div>
        <div className="yh-kpi-tile tone-absent" onClick={() => openDrill('Absents', 'all', 'ABSENT')} title="Absent">
          <span className="yh-kpi-lbl">Absent</span>
          <span className="yh-kpi-num">{absentCount}</span>
          <span className="yh-kpi-sub">{absentPct}%</span>
        </div>
        <div className="yh-kpi-tile tone-late" onClick={() => openDrill('Lates', 'all', 'LATE')} title="Late">
          <span className="yh-kpi-lbl">Lates</span>
          <span className="yh-kpi-num">{lateCount}</span>
          <span className="yh-kpi-sub">{mode === 'day' ? 'today' : 'MTD'}</span>
        </div>
      </div>

      {/* Location pills */}
      <div className="yh-loc-pills">
        <button
          type="button"
          className={`yh-loc-pill${locationFilter === 'all' ? ' is-active' : ''}`}
          onClick={() => setLocationFilter('all')}
        >
          All Locations
        </button>
        {facilities.map((facility) => (
          <button
            key={facility.name}
            type="button"
            className={`yh-loc-pill${locationFilter === facility.name ? ' is-active' : ''}`}
            onClick={() => setLocationFilter(facility.name)}
          >
            {facility.name}
          </button>
        ))}
      </div>

      {/* Breakdown matrix */}
      <div className="yh-bento-panel">
        <div className="yh-panel-head">
          <span>Location Breakdown</span>
          <span>{locationFilter === 'all' ? 'All Locations' : locationFilter}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="yh-bento-table">
            <thead>
              <tr>
                <th>Metric</th>
                {visibleFacilities.map((facility) => (
                  <th key={facility.name}>{facility.name}</th>
                ))}
                {locationFilter === 'all' && <th>Total</th>}
                <th>% Rate</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td style={row.color ? { color: row.color } : undefined}>{row.label}</td>
                  {visibleFacilities.map((facility) => (
                    <td key={`${row.key}-${facility.name}`}>
                      <span
                        className="yh-val-btn"
                        title={`${facility.name} · ${row.label} · click for staff list`}
                        onClick={() => openDrill(row.label, facility.name, row.key)}
                      >
                        {cellValue(facility.name, row.key)}
                      </span>
                    </td>
                  ))}
                  {locationFilter === 'all' && (
                    <td>
                      <span
                        className="yh-val-btn"
                        style={{ fontWeight: 800 }}
                        title={`All Locations · ${row.label} · click for staff list`}
                        onClick={() => {
                          setLocationFilter('all');
                          openDrill(row.label, 'all', row.key);
                        }}
                      >
                        {cellValue('all', row.key)}
                      </span>
                    </td>
                  )}
                  <td>{pctValue(locationFilter, row.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* MTD exceptions */}
      <div className="yh-bento-section-label">
        <span>MTD Exceptions</span>
        <button type="button" onClick={() => setMode('mtd')}>All MTD →</button>
      </div>
      <div className="yh-mtd-grid">
        <div className="yh-mtd-tile" onClick={() => openIncidentDrill('Top Late Comers MTD', 'LATE', 'late')} title="Top latecomers">
          <span className="yh-mtd-title" style={{ color: '#D97706' }}>Top Lates MTD</span>
          <span className="yh-mtd-count">{hotspots.late.sum}</span>
          <span className="yh-mtd-sub">{hotspotsSub(hotspots.late)}</span>
        </div>
        <div className="yh-mtd-tile" onClick={() => openIncidentDrill('Top Missing Punches', 'MISSING', 'missing')} title="Top missing punches">
          <span className="yh-mtd-title" style={{ color: '#0284C7' }}>Missing Punches</span>
          <span className="yh-mtd-count">{hotspots.missing.sum}</span>
          <span className="yh-mtd-sub">{hotspotsSub(hotspots.missing)}</span>
        </div>
        <div className="yh-mtd-tile" onClick={() => openIncidentDrill('Top Absents MTD', 'ABSENT', 'ab')} title="Top absents">
          <span className="yh-mtd-title" style={{ color: '#DC2626' }}>Top Absents MTD</span>
          <span className="yh-mtd-count">{hotspots.absent.sum}</span>
          <span className="yh-mtd-sub">{hotspotsSub(hotspots.absent)}</span>
        </div>
        <div className="yh-mtd-tile" onClick={() => openIncidentDrill('Top Early Goers MTD', 'EARLY', 'early')} title="Top early departures">
          <span className="yh-mtd-title" style={{ color: '#7C3AED' }}>Early Goers MTD</span>
          <span className="yh-mtd-count">{hotspots.early.sum}</span>
          <span className="yh-mtd-sub">{hotspotsSub(hotspots.early)}</span>
        </div>
      </div>

      <CeoDrilldownDrawer
        drillState={drawerDrill}
        onClose={() => setDrawerDrill(null)}
        onToggleTerminated={async (emp, nextTerminated) => {
          const empKey = emp.empKey || emp.id || (emp.punc ? `punc_${emp.punc}` : '');
          if (!empKey || !updateEmployeeMaster) return false;
          const res = await updateEmployeeMaster(empKey, {
            terminated: nextTerminated,
            left: nextTerminated,
            terminationType: nextTerminated ? 'full_month' : 'active'
          });
          if (res && res.ok !== false) {
            toast(
              nextTerminated
                ? `${emp.name} marked as Left / Terminated.`
                : `Reinstated ${emp.name} (removed terminated tag).`,
              nextTerminated ? 'warning' : 'success'
            );
            return true;
          }
          toast(res?.error || 'Failed to update employee status.', 'error');
          return false;
        }}
        selectedMonthIdx={selectedMonthIdx}
        selectedYear={selectedYear}
        dayNum={dayNum}
        rules={rules}
      />
    </div>
  );
}
