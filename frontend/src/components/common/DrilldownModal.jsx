// Drill-down Inspector — two-level card, ported from the client's reference dashboard.
//
// Level 1 : the staff list behind a clicked grid number (Day / Month-to-Date tabs).
// Level 2 : clicking a staff row opens the 31-day biometric ledger *inside the same
//           card*, with a breadcrumb header and a "Back to Staff List" action.
//
// Visual values live in global.css under the `.yh-dd-*` namespace, because the app
// ships a precompiled Tailwind build and arbitrary utilities (text-[10px] etc.) are
// silently absent from it.

import React, { useEffect, useMemo, useState } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { MONTHS, CURRENT_YEAR, friendlyLocName } from '../../utils/constants';
import { getCalendarDaysInfo, getEmployeeKey, resolveEmployeeShiftForDate } from '../../utils/dateHelpers';
import { getEmployeeDayBiometric } from '../../utils/attendanceCalculations';
import { canExportData, exportStyledTableToExcel } from '../../utils/excelService';
import { isSpecialShiftObj, parseShiftStringHours } from '../../utils/shiftHelpers';
import SpecialShiftTag from './SpecialShiftTag';

const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ---- Hover explanations -----------------------------------------------------
// Every figure in the card explains itself on hover. The wording lives here so the
// header, the day columns, the MTD columns and the badges stay consistent.

function statusTip(code) {
  const c = String(code || '').toUpperCase().trim();
  if (!c || c === '-') return 'Nothing recorded for this day yet — no attendance code and no punch.';
  if (/^(PL|CL|SL|EL|L|LEAVE|HDL)/.test(c)) return 'Leave recorded in the roster. Leave category depends on the policy configured in Rules.';
  if (/MP|MISS/.test(c)) return 'Missing punch — the device captured only one side of the day, so worked hours cannot be closed.';
  if (/^WO|SWO|SUN|OFF/.test(c)) return 'Weekly off / rest day. Counts as neither present nor absent.';
  if (/LOP|ABSENT|^A$|^\d{1,2}A$|^DA/.test(c)) return 'Absent — an uncounted absence day. Late-cut tiers ignore it.';
  if (/^LT/.test(c)) return 'Late arrival — punched in after the shift start plus the grace minutes.';
  if (/^EG/.test(c)) return 'Early out — punched out before the shift end plus the grace minutes.';
  if (/^HD\b|^H$|^SE\b/.test(c)) return 'Half day / short day — counts as 0.5 of a present day in the totals.';
  if (/^P\b|PRESENT|NJ|FLEX/.test(c)) return 'Present — both punches landed inside the rostered shift.';
  return 'Attendance code as imported from the biometric device or the roster upload.';
}

// "+495m" reads like noise beside "+8m": anything past an hour collapses to h/m.
// The tooltip keeps the raw minute count, the chip stays two characters wide.
const fmtVar = (minutes) => {
  const m = num(minutes);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h}h${rest}m` : `${h}h`;
};

// "09" or "10:08 am" -> "9:28am". The card reads a 12-hour clock and keeps the
// meridiem tight against the time, so both import formats land the same way.
const fmtClock = (value) => {
  const s = String(value || '').trim();
  if (!s) return '';
  const m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?$/i);
  if (!m) return s;
  let hour = Number(m[1]);
  const meridiem = m[3] ? m[3].toLowerCase() : (hour >= 12 ? 'p' : 'a');
  if (!m[3]) {
    hour = hour % 12;
    if (hour === 0) hour = 12;
  }
  return `${hour}:${m[2]}${meridiem}m`;
};

// "09" -> "09:00". The legacy shifts imported from the old static shift names
// stored the hour alone, and "09 – 19" reads like a range of dates.
const fmtShiftTime = (value) => {
  const s = String(value || '').trim();
  if (!s) return '';
  return /^\d{1,2}$/.test(s) ? `${s.padStart(2, '0')}:00` : s;
};

// One document-level listener drives every tooltip in the card. No per-cell
// handlers and no React re-render while the pointer moves: hover costs nothing.
function HoverTip() {
  useEffect(() => {
    let node = null;
    let current = null;

    const hide = () => { if (node) node.style.display = 'none'; };
    const closestTip = (target) => (target && target.closest ? target.closest('[data-tip]') : null);

    const show = (target) => {
      const label = target.getAttribute('data-tip-label') || '';
      const body = target.getAttribute('data-tip') || '';
      if (!body && !label) return;
      if (!node) {
        node = document.createElement('div');
        node.className = 'yh-tip';
        document.body.appendChild(node);
      }
      node.textContent = '';
      if (label) {
        const head = document.createElement('div');
        head.className = 'yh-tip-label';
        head.textContent = label;
        node.appendChild(head);
      }
      if (body) {
        const text = document.createElement('div');
        text.className = 'yh-tip-body';
        text.textContent = body;
        node.appendChild(text);
      }
      node.style.display = 'block';

      const rect = target.getBoundingClientRect();
      const tw = node.offsetWidth;
      const th = node.offsetHeight;
      let left = rect.left + rect.width / 2 - tw / 2;
      left = Math.max(10, Math.min(left, window.innerWidth - tw - 10));
      let top = rect.top - th - 10;
      if (top < 10) top = rect.bottom + 10;
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    };

    const onOver = (e) => {
      const target = closestTip(e.target);
      if (!target || target === current) return;
      current = target;
      show(target);
    };
    const onOut = (e) => {
      const target = closestTip(e.target);
      if (!target) return;
      if (closestTip(e.relatedTarget) === target) return;
      current = null;
      hide();
    };

    document.addEventListener('mouseover', onOver);
    document.addEventListener('mouseout', onOut);
    document.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('mouseover', onOver);
      document.removeEventListener('mouseout', onOut);
      document.removeEventListener('scroll', hide, true);
      if (node && node.parentNode) node.parentNode.removeChild(node);
      node = null;
    };
  }, []);
  return null;
}

// One classifier for every badge in this modal, so a status never looks different
// in the list versus the ledger.
function statusClass(code) {
  const c = String(code || '').toUpperCase().trim();
  if (!c || c === '-') return 'yh-badge is-off';
  if (/MP|MISS/.test(c)) return 'yh-badge is-missing';
  if (/^WO\b|SWO|SUN|OFF/.test(c)) return 'yh-badge is-off';
  if (/LOP|ABSENT|^A\b|^\d{1,2}A\b|^DA\b/.test(c)) return 'yh-badge is-absent';
  if (/^(PL|CL|SL|EL|L|LEAVE|HDL)\b/.test(c)) return 'yh-badge is-leave';
  if (/LT|LATE/.test(c)) return 'yh-badge is-late';
  if (/EG|EARLY/.test(c)) return 'yh-badge is-early';
  if (/^P\b|PRESENT|^HD\b|^SE\b|^H\b|NJ|FLEX/.test(c)) return 'yh-badge is-present';
  return 'yh-badge';
}

const initialsOf = (name) => String(name || 'Staff')
  .split(/\s+/)
  .filter(Boolean)
  .slice(0, 2)
  .map((part) => part[0].toUpperCase())
  .join('');

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

function downloadCsv(filename, rows) {
  const csv = rows
    .map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function DrilldownModal() {
  const { activeModal, closeModal, openModal } = useModal();
  const { currentUser } = useAuth();
  const allowExport = canExportData(currentUser?.role);
  const { allRosterEmployees, currentActiveDay, currentOrgKey, selectedMonthIdx, selectedYear, shifts, openEmployeeFromPortal } = useOrgStore();
  const { rules } = useRules();

  const [level, setLevel] = useState(1);
  const [employeeKey, setEmployeeKey] = useState(null);
  const [selectedLedgerDay, setSelectedLedgerDay] = useState(null);
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState('ALL');
  const [filterText, setFilterText] = useState('');
  const [activeTab, setActiveTab] = useState(0);
  const [toast, setToast] = useState('');

  const isOpen = activeModal?.id === 'drilldownModal';
  const payload = activeModal?.payload || {};

  const year = Number(selectedYear || CURRENT_YEAR);
  const monthMeta = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 };
  const explicitDayNum = payload.dayNum != null ? Number(payload.dayNum) : null;

  // Reset to level 1 every time a new grid cell is opened.
  useEffect(() => {
    if (!isOpen) return;
    setLevel(1);
    setEmployeeKey(null);
    setSelectedLedgerDay(null);
    setLedgerStatusFilter('ALL');
    setFilterText('');
    setActiveTab(0);
    setToast('');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prevOverflow; };
  }, [isOpen, activeModal?.payload]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), 1800);
    return () => clearTimeout(timer);
  }, [toast]);

  const { daysOfWeek, sundays, totalDays: daysInMonth } = useMemo(
    () => getCalendarDaysInfo(selectedMonthIdx, year),
    [selectedMonthIdx, year]
  );

  const dayNum = explicitDayNum != null
    ? explicitDayNum
    : Math.min(Math.max(1, Number(currentActiveDay || new Date().getDate() || 1)), daysInMonth || 31);

  // Tabs mirror the reference: the clicked day, plus the month-to-date equivalent.
  const tabs = useMemo(() => {
    const dayList = Array.isArray(payload.employees) ? payload.employees : [];
    if (!explicitDayNum) return [{ id: 'mtd', label: 'Month-to-Date', list: dayList }];
    const dow = DOW_SHORT[new Date(year, selectedMonthIdx, explicitDayNum).getDay()];
    const mtdList = Array.isArray(payload.mtdEmployees) ? payload.mtdEmployees : [];
    if (!mtdList.length) return [{ id: 'day', label: `${monthMeta.short} ${explicitDayNum} (${dow})`, list: dayList }];
    return [
      { id: 'day', label: `${monthMeta.short} ${explicitDayNum} (${dow})`, list: dayList },
      { id: 'mtd', label: 'Month-to-Date', list: mtdList }
    ];
  }, [payload.employees, payload.mtdEmployees, explicitDayNum, year, selectedMonthIdx]);

  const activeList = tabs[Math.min(activeTab, tabs.length - 1)] || tabs[0];
  const isDayView = activeList?.id === 'day';
  const showDayCols = Boolean(dayNum);

  // Shift catalogue, looked up once per render instead of once per row.
  const shiftById = useMemo(() => new Map((shifts || []).map((s) => [s.shift_id, s])), [shifts]);

  // An employee can hold up to three shifts. We show every assigned slot, mark the
  // one the selected day is judged against, and fall back to the master shift string.
  const shiftPills = (emp) => {
    const assigned = Array.isArray(emp.assignedShifts) ? emp.assignedShifts : [];
    const resolved = resolveEmployeeShiftForDate(emp, {
      dayNum: dayNum || 1,
      monthIdx: selectedMonthIdx,
      year,
      shifts,
      rules
    });
    const resolvedId = resolved?.shift_id || emp.assignedShiftId || null;

    const list = [];
    assigned.forEach((a, idx) => {
      const def = shiftById.get(a.shiftId);
      if (!def) return;
      list.push({
        id: a.shiftId,
        slot: Number(a.slotOrder || idx + 1),
        start: fmtShiftTime(def.start_time) || '—',
        end: fmtShiftTime(def.end_time) || '—',
        name: def.name || 'Shift',
        requiredHours: num(def.required_hours) || 9,
        grace: def.grace_minutes != null ? Number(def.grace_minutes) : 5,
        days: Array.isArray(a.applicableDays) ? a.applicableDays : [0, 1, 2, 3, 4, 5, 6],
        isResolved: a.shiftId === resolvedId,
        isSpecial: isSpecialShiftObj(def)
      });
    });
    list.sort((a, b) => a.slot - b.slot);

    const pills = list.slice(0, 3);
    pills.forEach((p) => {
      p.label = `${p.start} – ${p.end}`;
      p.tipLabel = `Shift ${p.slot}${pills.length > 1 ? ` of ${pills.length}` : ''} · ${p.name}${p.isSpecial ? ' (Special Shift)' : ''}`;
      p.tipBody = `${p.start} – ${p.end} · ${p.requiredHours}h required · ${p.grace} min grace\n`
        + (p.days.length < 7 ? `Applies: ${p.days.map((d) => DOW_SHORT[d]).join(', ')}` : 'Applies: every day')
        + (p.isResolved ? '\nThis is the shift the selected day is measured against.' : '\nAlternate slot — used only on the days listed above.');
    });

    if (!pills.length) {
      const fallback = emp.shift || (resolved ? `${fmtShiftTime(resolved.start_time)} – ${fmtShiftTime(resolved.end_time)}` : '');
      if (fallback) {
        const parsedHrs = resolved ? null : parseShiftStringHours(fallback);
        const isSpec = resolved ? isSpecialShiftObj(resolved) : (parsedHrs !== null && Math.abs(parsedHrs - 9) > 0.01);
        pills.push({
          id: 'master-shift',
          slot: 1,
          label: fallback,
          isResolved: true,
          isSpecial: isSpec,
          grace: 5,
          requiredHours: 9,
          tipLabel: `Rostered shift${isSpec ? ' (Special Shift)' : ''}`,
          tipBody: `${fallback}\nTaken from the employee master because no shift slot is assigned.`
        });
      }
    }
    return pills;
  };

  const filtered = useMemo(() => {
    const list = activeList?.list || [];
    const needle = filterText.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((emp) => (
      String(emp.name || '').toLowerCase().includes(needle)
      || String(emp.punc || '').toLowerCase().includes(needle)
      || String(emp.desig || '').toLowerCase().includes(needle)
      || String(emp.loc || '').toLowerCase().includes(needle)
      || String(emp._deptName || emp.dept || '').toLowerCase().includes(needle)
    ));
  }, [activeList, filterText]);

  // Resolve the level-2 employee from the active tab first, then the whole roster.
  const employee = useMemo(() => {
    if (level !== 2 || !employeeKey) return null;
    const inTab = (tabs.flatMap((tab) => tab.list) || []).find((e) => getEmployeeKey(e) === employeeKey);
    if (inTab) return inTab;
    return (allRosterEmployees || []).find((e) => getEmployeeKey(e) === employeeKey) || null;
  }, [level, employeeKey, tabs, allRosterEmployees]);

  // The 31-day ledger is computed once per employee/month change, never per row render.
  const ledger = useMemo(() => {
    if (!employee) return null;
    const rows = [];
    const totals = { present: 0, absent: 0, late: 0, early: 0, missing: 0, leave: 0, half: 0, wo: 0, lateMin: 0, earlyMin: 0, otMin: 0 };

    for (let d = 1; d <= daysInMonth; d++) {
      const rawCode = String((employee.days || {})[String(d)] ?? '').trim();
      const bio = getEmployeeDayBiometric(employee, d, rules, { monthIdx: selectedMonthIdx, year });
      const status = bio.status || rawCode || (bio.inTime || bio.outTime ? 'P' : '-');
      const upper = status.toUpperCase();

      if (/^WO\b|SWO|SUN|OFF/.test(upper)) totals.wo++;
      else if (/MP|MISS/.test(upper)) totals.missing++;
      else if (/LOP|ABSENT|^A\b|^\d{1,2}A\b/.test(upper)) totals.absent++;
      else if (/^(PL|CL|SL|EL|L|LEAVE)\b/.test(upper) && !/^HDL/.test(upper)) totals.leave++;
      else if (/^HDL\b|^HD\b|^SE\b/.test(upper)) { totals.half++; totals.present++; }
      else if (/^P\b|PRESENT|^LT|^EG|NJ|FLEX|^H\b/.test(upper)) totals.present++;

      totals.lateMin += num(bio.lateMin);
      totals.earlyMin += num(bio.earlyMin);
      totals.otMin += num(bio.otMin);
      if (num(bio.lateMin) > 0) totals.late++;
      if (num(bio.earlyMin) > 0) totals.early++;

      const remarks = [];
      if (num(bio.lateMin) > 0) remarks.push(`${bio.lateMin}m late`);
      else if (bio.isLateWaived) remarks.push('late waived');
      if (num(bio.earlyMin) > 0) remarks.push(`${bio.earlyMin}m early out`);
      else if (bio.isEarlyWaived) remarks.push('early waived');
      if (num(bio.otMin) > 0) remarks.push(`${bio.otMin}m OT`);
      if (num(bio.shortfallMin) > 0 && bio.inTime && bio.outTime) remarks.push(`${bio.shortfallMin}m short of shift`);
      if (bio.isCrossLocation) remarks.push(`cross-site ${bio.inLocation || ''} → ${bio.outLocation || ''}`.trim());
      if (bio.isSynthesized && rawCode && !bio.inTime) remarks.push('code only, no punch timings');

      rows.push({
        day: d,
        padDay: String(d).padStart(2, '0'),
        dayName: daysOfWeek ? daysOfWeek[(d - 1) % 7] : DOW_SHORT[new Date(year, selectedMonthIdx, d).getDay()],
        isSunday: sundays ? sundays.includes(d) : new Date(year, selectedMonthIdx, d).getDay() === 0,
        isActiveDay: dayNum === d,
        status,
        inTime: bio.inTime || '',
        outTime: bio.outTime || '',
        duration: bio.duration || bio.totDuration || '',
        remarks: remarks.join(' · '),
        bio
      });
    }

    return { rows, totals };
  }, [employee, rules, selectedMonthIdx, year, daysInMonth, dayNum, daysOfWeek, sundays]);

  if (!isOpen) return null;

  const orgLabel = payload.orgName
    || (currentOrgKey === 'yashhonda' ? 'Yash Honda' : (currentOrgKey || 'Organization'));
  const categoryLabel = payload.categoryLabel || payload.label || payload.title || 'Staff';
  const branchLabel = payload.branchName || 'All Branches';
  const dayDow = dayNum ? DOW_SHORT[new Date(year, selectedMonthIdx, dayNum).getDay()] : '';
  const headDateLabel = dayNum
    ? `${String(dayNum).padStart(2, '0')} ${monthMeta.short} (${dayDow})`
    : `${monthMeta.name} ${year}`;
  const mtdRangeLabel = `01–${String(dayNum || daysInMonth).padStart(2, '0')} ${monthMeta.short}`;
  const staffCount = activeList?.list?.length || 0;

  const closeAll = () => closeModal();

  const copyRows = async (rows, label) => {
    const text = rows.map((row) => row.join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setToast(`${label} copied`);
    } catch {
      setToast('Copy blocked by the browser');
    }
  };

  const listRowsForExport = filtered.map((emp, idx) => {
    const bio = isDayView && dayNum
      ? getEmployeeDayBiometric(emp, dayNum, rules, { monthIdx: selectedMonthIdx, year })
      : null;
    return [
      idx + 1,
      emp.name || '',
      emp.punc || emp.sl || '',
      emp._deptName || emp.dept || '',
      emp.desig || '',
      friendlyLocName(emp.loc),
      bio ? (bio.status || (emp.days || {})[String(dayNum)] || '') : '',
      bio ? bio.inTime : '',
      bio ? bio.outTime : '',
      bio ? (bio.duration || bio.totDuration) : '',
      num(emp.tpd),
      num(emp.late),
      num(emp.ab),
      num(emp.early),
      num(emp.latCut),
      num(emp.tot)
    ];
  });

  const ledgerRowsForExport = ledger
    ? ledger.rows.map((row) => [
      `${row.padDay} ${row.dayName}`,
      row.status,
      row.inTime,
      row.outTime,
      row.duration,
      row.remarks
    ])
    : [];

  const exportFileName = (() => {
    const who = employee ? String(employee.name || 'staff').replace(/[^\w]+/g, '_') : categoryLabel.replace(/[^\w]+/g, '_');
    const when = dayNum ? `${String(dayNum).padStart(2, '0')}_${monthMeta.short}_${year}` : `${monthMeta.short}_${year}_MTD`;
    return `YashHonda_${who}_${when}.csv`;
  })();

  return (
    <div className="yh-dd-overlay" onClick={closeAll}>
      <div className="yh-dd-card animate-popover" onClick={(e) => e.stopPropagation()}>
        <HoverTip />

        {/* ---------------- Header (shared by both levels) ---------------- */}
        <div className="yh-dd-head">
          <div style={{ minWidth: 0 }}>
            {level === 1 ? (
              <>
                <div className="yh-dd-eyebrow">
                  Consolidated {orgLabel} · {staffCount} Staff · {headDateLabel}
                </div>
                <h3 className="yh-dd-title">
                  {categoryLabel}
                  <span className="yh-dd-titlecount">(Count: {staffCount})</span>
                </h3>
              </>
            ) : (
              <>
                <div className="yh-dd-eyebrow">
                  <span
                    role="button"
                    tabIndex={0}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setLevel(1)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setLevel(1); }}
                  >
                    Executive Master
                  </span>
                  <span style={{ color: '#CBD5E1' }}> / </span>
                  <span
                    role="button"
                    tabIndex={0}
                    style={{ cursor: 'pointer', color: '#64748B' }}
                    onClick={() => setLevel(1)}
                    onKeyDown={(e) => { if (e.key === 'Enter') setLevel(1); }}
                  >
                    {categoryLabel}
                  </span>
                  <span style={{ color: '#CBD5E1' }}> / </span>
                  <span
                    role="button"
                    tabIndex={0}
                    style={{ cursor: level === 3 ? 'pointer' : 'default', color: level === 3 ? '#64748B' : 'var(--brand-red)' }}
                    onClick={() => { if (level === 3) setLevel(2); }}
                    onKeyDown={(e) => { if (e.key === 'Enter' && level === 3) setLevel(2); }}
                  >
                    2nd-Level Biometric Ledger
                  </span>
                  {level === 3 && selectedLedgerDay && (
                    <>
                      <span style={{ color: '#CBD5E1' }}> / </span>
                      <span style={{ color: 'var(--brand-red)' }}>
                        {monthMeta.short} {selectedLedgerDay}
                      </span>
                    </>
                  )}
                </div>
                <h3 className="yh-dd-title">
                  <span style={{ color: 'var(--brand-red)', marginRight: 6 }}><i className="fa-solid fa-user-check" /></span>
                  {employee?.name || 'Employee'}
                  <span style={{ fontSize: 12, fontWeight: 400, color: '#94A3B8', marginLeft: 6 }}>
                    #{employee?.punc || employee?.sl || '—'}
                  </span>
                </h3>
              </>
            )}
          </div>

          <div className="yh-dd-actions">
            {level === 2 && (
              <button type="button" className="yh-dd-back" onClick={() => setLevel(1)}>
                <i className="fa-solid fa-arrow-left" />
                <span>Back to Staff List</span>
              </button>
            )}
            {level === 3 && (
              <button type="button" className="yh-dd-back" onClick={() => setLevel(2)}>
                <i className="fa-solid fa-arrow-left" />
                <span>Back to 31-Day Ledger</span>
              </button>
            )}
            <button type="button" className="yh-dd-close" onClick={closeAll} title="Close">
              <i className="fa-solid fa-xmark" />
            </button>
          </div>
        </div>

        {/* ---------------- LEVEL 1 : staff list ---------------- */}
        {level === 1 && (
          <>
            <div className="yh-dd-tabs" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              {tabs.length > 1 && (
                <div className="yh-dd-tabbar">
                  {tabs.map((tab, idx) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`yh-dd-tab${idx === activeTab ? ' is-active' : ''}`}
                      onClick={() => setActiveTab(idx)}
                    >
                      <i className={`fa-solid ${tab.id === 'mtd' ? 'fa-chart-pie' : 'fa-calendar-day'}`} />
                      <span>{tab.label}</span>
                      <span className="yh-dd-tab-count">{tab.list.length}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="yh-dd-search">
                <i className="fa-solid fa-magnifying-glass" />
                <input
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Search name, punch ID, department, location…"
                  className="yh-dd-searchinput"
                />
              </div>
            </div>

            <div className="yh-dd-body custom-scrollbar">
              {filtered.length === 0 ? (
                <div className="yh-dd-empty">
                  <i className="fa-solid fa-user-slash" style={{ marginRight: 8, color: '#CBD5E1' }} />
                  {filterText ? 'No staff match this search.' : `No staff in ${categoryLabel} for this ${isDayView ? 'day' : 'month'}.`}
                </div>
              ) : (
                <table className="yh-dd-table">
                  {/* Column hints keep the eleven cells evenly spaced on a wide
                      screen instead of letting one metric swallow the slack. */}
                  <colgroup>
                    <col />
                    {showDayCols && (
                      <>
                        <col style={{ width: 96 }} />
                        <col style={{ width: 104 }} />
                        <col style={{ width: 104 }} />
                        <col style={{ width: 136 }} />
                      </>
                    )}
                    <col style={{ width: 78 }} />
                    <col style={{ width: 96 }} />
                    <col style={{ width: 84 }} />
                    <col style={{ width: 96 }} />
                    <col style={{ width: 84 }} />
                    <col style={{ width: 96 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th rowSpan={2} className="yh-dd-th-emp">
                        <i className="fa-solid fa-user-group" style={{ marginRight: 6, color: 'var(--brand-red)' }} />
                        Employee Profile
                      </th>
                      {showDayCols && (
                        <th
                          className="yh-dd-groupband is-day"
                          colSpan={4}
                          data-tip-label={`${monthMeta.short} ${dayNum} (${dayDow})`}
                          data-tip="That single day's biometric record — status, first punch, last punch and the variance against the rostered shift."
                        >
                          <span className="yh-dd-groupdot is-day" />
                          {monthMeta.short} {dayNum} ({dayDow})
                        </th>
                      )}
                      <th
                        className="yh-dd-groupband is-mtd"
                        colSpan={6}
                        data-tip-label={`Month-to-date ${mtdRangeLabel}`}
                        data-tip="Running totals from the 1st of the month up to the selected day. Recalculated live from the roster, never cached."
                      >
                        <span className="yh-dd-groupdot is-mtd" />
                        Month-to-Date ({mtdRangeLabel})
                      </th>
                    </tr>
                    <tr>
                      {showDayCols && (
                        <>
                          <th className="dd-group-day" data-tip-label="Status" data-tip="Attendance code for the day: P present, LT late, EG early out, A absent, MP missing punch, HD half day, WO weekly off, PL/CL/SL leave.">Status</th>
                          <th className="dd-group-day" data-tip-label="Punch in" data-tip="First biometric punch of the day in device time. Hover a value to see the location it was recorded at.">Punch In</th>
                          <th className="dd-group-day" data-tip-label="Punch out" data-tip="Last biometric punch of the day. A cross-site note means the employee clocked out at another branch.">Punch Out</th>
                          <th className="dd-group-day" data-tip-label="Day hours / variance" data-tip="Hours worked between first-in and last-out. The chips beside it show how far the punch drifted from the rostered shift.">Day Hours</th>
                        </>
                      )}
                      <th className="dd-group-mtd is-good" data-tip-label="TPD — total present days" data-tip="Present days counted this month so far. Half days (HD) count as 0.5, weekly offs are excluded.">TPD</th>
                      <th className="dd-group-mtd is-late" data-tip-label="Lates (month-to-date)" data-tip="Number of days this month the employee punched in after shift start + grace. The small line is the total late minutes.">Lates (MTD)</th>
                      <th className="dd-group-mtd is-absent" data-tip-label="Absent" data-tip="Absent days this month. When the A-to-WO rule is on, excess absents are converted to weekly offs first.">Absent</th>
                      <th className="dd-group-mtd is-early" data-tip-label="Early out" data-tip="Days the employee left before shift end + grace. The small line is the total minutes left early.">Early Out</th>
                      <th className="dd-group-mtd is-cut" data-tip-label="Late cut" data-tip="Attendance days deducted because combined Late (LT), Early Goer (EG) & Single Punch (MP) count crossed the company threshold (for example 3 = 0.5 day, 6 = 1 day).">Late Cut</th>
                      <th className="dd-group-mtd is-good" data-tip-label="Net total" data-tip="Net days = present + half days − late cut.">Net Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((emp) => {
                      const key = getEmployeeKey(emp);
                      const bio = dayNum
                        ? getEmployeeDayBiometric(emp, dayNum, rules, { monthIdx: selectedMonthIdx, year })
                        : null;
                      const dayCode = bio
                        ? (bio.status || (emp.days || {})[String(dayNum)] || '')
                        : '';
                      const lateM = num(bio?.lateMin);
                      const earlyM = num(bio?.earlyMin);
                      const otM = num(bio?.otMin);
                      const shortM = num(bio?.shortfallMin);
                      const pills = shiftPills(emp);
                      const activePill = pills.find((p) => p.isResolved) || pills[0];
                      const shiftWindow = activePill ? activePill.label : '';
                      const graceM = activePill && activePill.grace != null ? activePill.grace : (rules?.lateGraceMinutes ?? 5);
                      const requiredH = activePill?.requiredHours || 9;
                      const tpd = num(emp.tpd);
                      const ab = num(emp.ab);
                      const presencePct = daysInMonth ? Math.round((tpd / daysInMonth) * 100) : 0;

                      return (
                        <tr key={key} onClick={() => { setEmployeeKey(key); setLevel(2); }}>
                          <td className="yh-dd-empcell">
                            <div className="yh-dd-empname">
                              <i className="fa-solid fa-user" style={{ fontSize: 10 }} />
                              <span>{emp.name || 'Unnamed'}</span>
                              <span className="yh-dd-ledger-chip">
                                <span>31-Day Ledger</span>
                                <i className="fa-solid fa-arrow-right" style={{ fontSize: 7 }} />
                              </span>
                              {emp.newJoiner ? <span className="yh-dd-pill is-new">NEW JOINER</span> : null}
                            </div>
                            <div className="yh-dd-empmeta">
                              <span className="yh-dd-mono">#{emp.punc || emp.sl || '—'}</span>
                              <span className="yh-dd-dot">·</span>
                              <span>{emp._deptName || emp.dept || 'General'}</span>
                              <span className="yh-dd-dot">·</span>
                              <span className="yh-dd-desig">{emp.desig || 'Staff'}</span>
                            </div>
                            <div className="yh-dd-locline">
                              <i className="fa-solid fa-location-dot" style={{ fontSize: 8 }} />
                              {friendlyLocName(emp.loc)}
                            </div>
                            <div className="yh-dd-shiftrow">
                              <span className="yh-dd-shiftlabel">
                                <i className="fa-regular fa-clock" style={{ fontSize: 8 }} />
                                {pills.length > 1 ? `Shifts (${pills.length}):` : 'Shift:'}
                              </span>
                              {pills.length === 0 ? <span className="yh-dd-shiftpill is-empty">not assigned</span> : null}
                              {pills.map((p) => (
                                <span
                                  key={p.id}
                                  className={`yh-dd-shiftpill${p.isResolved ? ' is-resolved' : ''}`}
                                >
                                  <span>{p.label}</span>
                                  {p.isSpecial && <SpecialShiftTag size="xs" compact className="ml-1" />}
                                </span>
                              ))}
                            </div>
                          </td>
                          {showDayCols && (
                            <>
                              <td className="yh-dd-daycell">
                                <span
                                  className={statusClass(dayCode)}
                                  data-tip-label={`Status · ${dayCode || 'not recorded'}`}
                                  data-tip={statusTip(dayCode)}
                                >
                                  {dayCode || '—'}
                                </span>
                              </td>
                              <td className="yh-dd-daycell">
                                <span
                                  className="yh-dd-time"
                                  data-tip-label={bio?.inTime ? `Punched in ${fmtClock(bio.inTime)}` : 'No punch in'}
                                  data-tip={bio?.inTime ? `Recorded at ${friendlyLocName(bio.inLocation)}${bio.isCrossLocation ? ' — cross-site punch' : ''}.` : 'No biometric punch-in on this day.'}
                                >
                                  {fmtClock(bio?.inTime) || '—'}
                                </span>
                              </td>
                              <td className="yh-dd-daycell">
                                <span
                                  className="yh-dd-time"
                                  data-tip-label={bio?.outTime ? `Punched out ${fmtClock(bio.outTime)}` : 'No punch out'}
                                  data-tip={bio?.outTime ? `Recorded at ${friendlyLocName(bio.outLocation)}${bio.isCrossLocation ? ' — cross-site punch' : ''}.` : 'No biometric punch-out on this day.'}
                                >
                                  {fmtClock(bio?.outTime) || '—'}
                                </span>
                              </td>
                              <td className="yh-dd-daycell">
                                <div className="yh-dd-hours">
                                  <span
                                    className="yh-dd-hoursval"
                                    data-tip-label={`Worked ${bio?.duration || '0:00'}${shiftWindow ? ` against ${shiftWindow}` : ''}`}
                                    data-tip={`${requiredH}h are required by this shift. Time is measured from the first punch to the last punch, break included.`}
                                  >
                                    {bio?.duration || bio?.totDuration || '—'}
                                  </span>
                                  {(() => {
                                    const showLateChip = lateM > 0 && !/\bLT[- ]?\d+/i.test(dayCode);
                                    const showEarlyChip = earlyM > 0 && !/\bEG[- ]?\d+/i.test(dayCode);
                                    const showOtChip = otM > 0;
                                    const showShortChip = lateM === 0 && earlyM === 0 && otM === 0 && shortM > 0;
                                    if (!showLateChip && !showEarlyChip && !showOtChip && !showShortChip) return null;
                                    return (
                                      <span className="yh-dd-vars">
                                        {showLateChip ? (
                                          <span
                                            className="yh-dd-var is-late"
                                            data-tip-label={`Late by ${lateM} min`}
                                            data-tip={`Punched in ${lateM} min after the shift start${shiftWindow ? ` (${shiftWindow})` : ''}. The ${graceM} min grace ${lateM <= graceM ? 'is applied' : 'was already used up'}.`}
                                          >
                                            +{fmtVar(lateM)}
                                          </span>
                                        ) : null}
                                        {showEarlyChip ? (
                                          <span
                                            className="yh-dd-var is-early"
                                            data-tip-label={`Early departure by ${earlyM} min`}
                                            data-tip={`Punched out ${earlyM} min before the shift end${shiftWindow ? ` (${shiftWindow})` : ''}.`}
                                          >
                                            -{fmtVar(earlyM)}
                                          </span>
                                        ) : null}
                                        {showOtChip ? (
                                          <span
                                            className="yh-dd-var is-ot"
                                            data-tip-label={`Overtime ${otM} min`}
                                            data-tip="Time beyond the shift end, counted once the overtime threshold in Rules is crossed."
                                          >
                                            +{fmtVar(otM)} OT
                                          </span>
                                        ) : null}
                                        {showShortChip ? (
                                          <span
                                            className="yh-dd-var is-short"
                                            data-tip-label={`${shortM} min short`}
                                            data-tip={`Worked less than the ${requiredH}h this shift requires, with no late or early flag.`}
                                          >
                                            -{fmtVar(shortM)}
                                          </span>
                                        ) : null}
                                      </span>
                                    );
                                  })()}
                                </div>
                              </td>
                            </>
                          )}
                          <td className="yh-dd-mtdcell" data-tip-label={`TPD ${tpd}`} data-tip={`Present days booked this month — ${presencePct}% of the ${daysInMonth} days in ${monthMeta.name}.`}>
                            <span className="yh-val is-good">{tpd}</span>
                            <span className="yh-sub">{presencePct}%</span>
                          </td>
                          <td className="yh-dd-mtdcell" data-tip-label={`Late ${num(emp.late)} day(s)`} data-tip={`${num(emp.lateMin)} late minutes in total this month. Every arrival after shift start + ${graceM} min grace is counted.`}>
                            <span className={`yh-val${num(emp.late) > 0 ? ' is-late' : ''}`}>{num(emp.late)}</span>
                            <span className="yh-sub">{num(emp.lateMin)}m</span>
                          </td>
                          <td className="yh-dd-mtdcell" data-tip-label={`Absent ${ab} day(s)`} data-tip="Absent (LOP) days this month — the days deducted.">
                            <span className={`yh-val${ab > 0 ? ' is-absent' : ''}`}>{ab}</span>
                            <span className="yh-sub">LOP</span>
                          </td>
                          <td className="yh-dd-mtdcell" data-tip-label={`Early out ${num(emp.early)} day(s)`} data-tip={`${num(emp.earlyMin)} minutes left early in total this month.`}>
                            <span className={`yh-val${num(emp.early) > 0 ? ' is-early' : ''}`}>{num(emp.early)}</span>
                            <span className="yh-sub">{num(emp.earlyMin)}m</span>
                          </td>
                          <td className="yh-dd-mtdcell" data-tip-label={`Late cut ${num(emp.latCut)} day(s)`} data-tip="Attendance days deducted because combined Late (LT), Early Goer (EG) & Single Punch (MP) crossed the tier threshold set in Rules.">
                            <span className={`yh-val${num(emp.latCut) > 0 ? ' is-cut' : ''}`}>{num(emp.latCut)}</span>
                            <span className="yh-sub">cut</span>
                          </td>
                          <td className="yh-dd-mtdcell" data-tip-label={`Net total ${emp.tot != null ? emp.tot : tpd}`} data-tip="Net attendance days = present + half days − late cut.">
                            <span className="yh-val is-good">{emp.tot != null ? Number(emp.tot).toFixed(1).replace(/\.0$/, '') : tpd}</span>
                            <span className="yh-sub">net</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="yh-dd-foot">
              <span className="yh-dd-footcount">
                Displaying {filtered.length} employee{filtered.length === 1 ? '' : 's'} · {activeList?.label}
                {toast ? <span style={{ marginLeft: 10, color: 'var(--brand-red)', fontWeight: 700 }}>{toast}</span> : null}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {allowExport && (
                  <>
                    <button
                      type="button"
                      className="yh-dd-btn"
                      onClick={() => copyRows([
                        ['#', 'Employee', 'Punch ID', 'Department', 'Designation', 'Location', 'Day Status', 'In', 'Out', 'Hours', 'TPD', 'Late', 'Absent', 'Early', 'Late Cut', 'Total'],
                        ...listRowsForExport
                      ], 'Staff list')}
                    >
                      <i className="fa-regular fa-copy" style={{ color: '#64748B' }} />
                      <span>Copy to Clipboard</span>
                    </button>
                    <button
                      type="button"
                      className="yh-dd-btn yh-dd-btn-primary"
                      onClick={() => exportStyledTableToExcel({
                        title: `Yash Honda — ${activeList?.label || 'Attendance Drilldown'}`,
                        subtitle: `Month: ${monthMeta.name} ${year} · Staff: ${listRowsForExport.length}`,
                        headers: ['#', 'Employee', 'Punch ID', 'Department', 'Designation', 'Location', 'Day Status', 'In', 'Out', 'Hours', 'TPD', 'Late', 'Absent', 'Early', 'Late Cut', 'Total'],
                        rows: listRowsForExport,
                        sheetName: 'Staff Attendance',
                        filename: exportFileName
                      })}
                    >
                      <i className="fa-solid fa-file-excel" />
                      <span>Export to Excel</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}

        {/* ---------------- LEVEL 2 : 31-day biometric ledger ---------------- */}
        {level === 2 && employee && ledger && (
          <div className="yh-dd-l2 custom-scrollbar">
            <div className="yh-dd-toolbar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="yh-dd-btn" onClick={() => setLevel(1)}>
                  <i className="fa-solid fa-arrow-left" style={{ color: 'var(--brand-red)' }} />
                  <span>Back to Staff List</span>
                </button>
                <span className="yh-dd-chip">
                  <i className="fa-solid fa-layer-group" style={{ fontSize: 9.5 }} />
                  <span>Biometric Ledger</span>
                </span>
              </div>
              {allowExport && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="yh-dd-btn"
                    onClick={() => copyRows([['Date', 'Status', 'In', 'Out', 'Hours', 'Remarks'], ...ledgerRowsForExport], 'Ledger')}
                  >
                    <i className="fa-regular fa-copy" style={{ color: 'var(--brand-red)' }} />
                    <span>Copy Ledger</span>
                  </button>
                  <button
                    type="button"
                    className="yh-dd-btn yh-dd-btn-emerald"
                    onClick={() => exportStyledTableToExcel({
                      title: `Yash Honda — ${employee.name || 'Employee'} 31-Day Biometric Ledger`,
                      subtitle: `Punch ID: #${employee.punc || employee.sl || '-'} · ${monthMeta.name} ${year}`,
                      headers: ['Date', 'Status', 'In', 'Out', 'Hours', 'Remarks'],
                      rows: ledgerRowsForExport,
                      sheetName: '31-Day Ledger',
                      filename: exportFileName
                    })}
                  >
                    <i className="fa-solid fa-file-excel" />
                    <span>Export 31-Day Ledger</span>
                  </button>
                </div>
              )}
            </div>

            {/* Identity card */}
            <div className="yh-dd-identity">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div className="yh-dd-avatar">{initialsOf(employee.name)}</div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="yh-dd-name">{employee.name || 'Unnamed'}</span>
                    <span className="yh-dd-tag">Punch ID: #{employee.punc || employee.sl || '—'}</span>
                    <span className="yh-dd-tag yh-dd-tag-loc">
                      <i className="fa-solid fa-location-dot" style={{ marginRight: 4 }} />
                      {friendlyLocName(employee.loc)}
                    </span>
                  </div>
                  <div className="yh-dd-metarow">
                    <span><strong style={{ color: '#334155' }}>Dept:</strong> {employee._deptName || employee.dept || 'General'}</span>
                    <span>•</span>
                    <span><strong style={{ color: '#334155' }}>Role:</strong> {employee.desig || 'Staff'}</span>
                    {shiftPills(employee).length ? (
                      <>
                        <span>•</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          <strong style={{ color: '#334155' }}>Shift:</strong>
                          {shiftPills(employee).map((p) => (
                            <span
                              key={p.id}
                              className={`yh-dd-shiftpill${p.isResolved ? ' is-resolved' : ''}`}
                            >
                              {p.label}
                            </span>
                          ))}
                        </span>
                      </>
                    ) : null}
                    {employee.doj ? (<><span>•</span><span><strong style={{ color: '#334155' }}>DOJ:</strong> {String(employee.doj).replace(/\s+00:00:00$/, '')}</span></>) : null}
                  </div>
                  {(employee.phone || employee.email) ? (
                    <div style={{ marginTop: 4, display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 11, color: '#94A3B8' }}>
                      {employee.phone ? <span style={{ color: '#059669', fontWeight: 600 }}><i className="fa-solid fa-phone" style={{ marginRight: 4, fontSize: 10 }} />{employee.phone}</span> : null}
                      {employee.email ? <span><i className="fa-solid fa-envelope" style={{ marginRight: 4, fontSize: 10 }} />{employee.email}</span> : null}
                    </div>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                className="yh-dd-btn"
                style={{ borderColor: '#FCD34D', background: '#FFFBEB', color: '#92400E' }}
                onClick={() => { closeModal(); openModal('staffOverrideEditModal', { employee }); }}
              >
                <i className="fa-solid fa-user-pen" style={{ fontSize: 11 }} />
                <span>Edit Master Override</span>
              </button>
            </div>

            {/* Month summary tiles (click to filter 31-day ledger) */}
            <div className="yh-dd-kpigate">
              <div
                className="yh-dd-kpi cursor-pointer"
                onClick={() => setLedgerStatusFilter('ALL')}
                title="Show all days"
              >
                <div className="yh-dd-kpi-lbl">Month Days</div>
                <div className="yh-dd-kpi-num">{daysInMonth}</div>
                <div className="yh-dd-kpi-sub">{monthMeta.short} {year}</div>
              </div>
              <div
                className={`yh-dd-kpi tone-present cursor-pointer ${ledgerStatusFilter === 'PRESENT' ? 'ring-2 ring-emerald-500' : ''}`}
                onClick={() => setLedgerStatusFilter(prev => prev === 'PRESENT' ? 'ALL' : 'PRESENT')}
                title="Click to filter Present days"
              >
                <div className="yh-dd-kpi-lbl">Present (TPD)</div>
                <div className="yh-dd-kpi-num">{employee.tpd != null ? num(employee.tpd) : ledger.totals.present}</div>
                <div className="yh-dd-kpi-sub">{Math.round(((num(employee.tpd) || ledger.totals.present) / daysInMonth) * 100)}% rate</div>
              </div>
              <div
                className={`yh-dd-kpi tone-late cursor-pointer ${ledgerStatusFilter === 'LATE' ? 'ring-2 ring-amber-500' : ''}`}
                onClick={() => setLedgerStatusFilter(prev => prev === 'LATE' ? 'ALL' : 'LATE')}
                title="Click to filter Late Arrival days"
              >
                <div className="yh-dd-kpi-lbl">Late Arrivals</div>
                <div className="yh-dd-kpi-num">{employee.late != null ? num(employee.late) : ledger.totals.late}</div>
                <div className="yh-dd-kpi-sub">{num(employee.lateMin) || ledger.totals.lateMin} mins total</div>
              </div>
              <div
                className={`yh-dd-kpi tone-missing cursor-pointer ${ledgerStatusFilter === 'MISSING' ? 'ring-2 ring-sky-500' : ''}`}
                onClick={() => setLedgerStatusFilter(prev => prev === 'MISSING' ? 'ALL' : 'MISSING')}
                title="Click to filter Missing Punch days"
              >
                <div className="yh-dd-kpi-lbl">Missing Punch</div>
                <div className="yh-dd-kpi-num">{employee.missing != null ? num(employee.missing) : ledger.totals.missing}</div>
                <div className="yh-dd-kpi-sub">biometric flags</div>
              </div>
              <div
                className={`yh-dd-kpi tone-early cursor-pointer ${ledgerStatusFilter === 'EARLY' ? 'ring-2 ring-purple-500' : ''}`}
                onClick={() => setLedgerStatusFilter(prev => prev === 'EARLY' ? 'ALL' : 'EARLY')}
                title="Click to filter Early Out days"
              >
                <div className="yh-dd-kpi-lbl">Early Out</div>
                <div className="yh-dd-kpi-num">{employee.early != null ? num(employee.early) : ledger.totals.early}</div>
                <div className="yh-dd-kpi-sub">{num(employee.earlyMin) || ledger.totals.earlyMin} mins total</div>
              </div>
              <div
                className={`yh-dd-kpi tone-absent cursor-pointer ${ledgerStatusFilter === 'ABSENT' ? 'ring-2 ring-rose-500' : ''}`}
                onClick={() => setLedgerStatusFilter(prev => prev === 'ABSENT' ? 'ALL' : 'ABSENT')}
                title="Click to filter Absent days"
              >
                <div className="yh-dd-kpi-lbl">Total Absents</div>
                <div className="yh-dd-kpi-num">{employee.ab != null ? num(employee.ab) : ledger.totals.absent}</div>
                <div className="yh-dd-kpi-sub">absent count</div>
              </div>
              <div className="yh-dd-kpi tone-absent">
                <div className="yh-dd-kpi-lbl">Late Cut Days</div>
                <div className="yh-dd-kpi-num">{num(employee.latCut)}</div>
                <div className="yh-dd-kpi-sub">penalty deduct</div>
              </div>
              <div className="yh-dd-kpi tone-net">
                <div className="yh-dd-kpi-lbl">Net Days</div>
                <div className="yh-dd-kpi-num">
                  {employee.tot != null ? Number(employee.tot).toFixed(1).replace(/\.0$/, '') : num(employee.tpd)}
                </div>
                <div className="yh-dd-kpi-sub">final net days</div>
              </div>
            </div>

            {/* 31-day ledger */}
            <div className="yh-dd-ledgerwrap">
              <div className="yh-dd-ledgerhead">
                <span>
                  <i className="fa-solid fa-calendar-days" style={{ color: 'var(--brand-red)', marginRight: 6 }} />
                  31-Day Biometric Attendance Ledger ({monthMeta.name} {year})
                  <span style={{ fontSize: 10.5, color: '#64748B', fontWeight: 500, marginLeft: 8 }}>
                    (Click any day for punch details)
                  </span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  {ledgerStatusFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setLedgerStatusFilter('ALL')}
                      style={{
                        backgroundColor: '#FEF2F2',
                        color: '#DC2626',
                        border: '1px solid #FECACA'
                      }}
                      className="px-2 py-0.5 rounded-full text-[10.5px] font-bold cursor-pointer"
                    >
                      Filter: {ledgerStatusFilter} &times;
                    </button>
                  )}
                  <span className="yh-dd-legend"><i className="is-active" /> Active metric day{dayNum ? ` (${dayNum} ${monthMeta.short})` : ''}</span>
                  {toast ? <span style={{ color: 'var(--brand-red)', fontWeight: 700 }}>{toast}</span> : null}
                </span>
              </div>
              <div className="yh-dd-ledger-scroll custom-scrollbar">
                <table className="yh-dd-ledger">
                  <colgroup>
                    <col style={{ width: 118 }} />
                    <col style={{ width: 168 }} />
                    <col style={{ width: 110 }} />
                    <col style={{ width: 110 }} />
                    <col style={{ width: 118 }} />
                    <col />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Date &amp; Day</th>
                      <th>Attendance Status</th>
                      <th>Punch In</th>
                      <th>Punch Out</th>
                      <th>Duration</th>
                      <th>Variance &amp; Biometric Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger.rows
                      .filter((row) => {
                        if (ledgerStatusFilter === 'ALL') return true;
                        const up = String(row.status || '').toUpperCase();
                        if (ledgerStatusFilter === 'PRESENT') return /^(P\b|LT|EG|NJ|FLEX|H\b|HD|SE)/.test(up);
                        if (ledgerStatusFilter === 'LATE') return num(row.bio?.lateMin) > 0 || /^LT/.test(up);
                        if (ledgerStatusFilter === 'MISSING') return /MP|MISS/.test(up);
                        if (ledgerStatusFilter === 'EARLY') return num(row.bio?.earlyMin) > 0 || /^EG/.test(up);
                        if (ledgerStatusFilter === 'ABSENT') return /LOP|ABSENT|^A\b|^\d{1,2}A\b/.test(up);
                        return true;
                      })
                      .map((row) => {
                        const isExplicitWo = /^(WO|SWO)\b/i.test(String(row.status || ''));
                        return (
                          <tr
                            key={row.day}
                            onClick={() => {
                              setSelectedLedgerDay(row.day);
                              setLevel(3);
                            }}
                            style={{ cursor: 'pointer' }}
                            className={`${row.isActiveDay ? 'is-active-day' : (isExplicitWo ? 'is-sunday' : '')} hover:bg-red-50/40`}
                            title="Click to inspect full biometric punches & shift details for this day"
                          >
                            <td>{row.padDay} <span style={{ color: '#94A3B8', fontWeight: 600 }}>{row.dayName}</span></td>
                            <td><span className={statusClass(row.status)}>{row.status || '—'}</span></td>
                            <td>{row.inTime || '—'}</td>
                            <td>{row.outTime || '—'}</td>
                            <td>{row.duration || '—'}</td>
                            <td>
                              <div className="flex items-center justify-between gap-2">
                                <span>{row.remarks || <span style={{ color: '#CBD5E1' }}>—</span>}</span>
                                <i className="fa-solid fa-chevron-right text-[10px] text-slate-300"></i>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ---------------- LEVEL 3 : Single-day biometric punch drilldown ---------------- */}
        {level === 3 && employee && ledger && (() => {
          const dayRow = ledger.rows.find(r => r.day === selectedLedgerDay);
          if (!dayRow) return null;
          const b = dayRow.bio || {};
          const shiftInfo = b.shiftInfo || {};
          const punches = Array.isArray(b.punchLocations) ? b.punchLocations : [];
          return (
            <div className="yh-dd-l2 custom-scrollbar space-y-4">
              <div className="yh-dd-toolbar">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="yh-dd-btn" onClick={() => setLevel(2)}>
                    <i className="fa-solid fa-arrow-left" style={{ color: 'var(--brand-red)' }} />
                    <span>Back to 31-Day Ledger</span>
                  </button>
                  <span className="yh-dd-chip">
                    <i className="fa-solid fa-calendar-day" style={{ fontSize: 9.5 }} />
                    <span>{dayRow.padDay} {monthMeta.short} {year} ({dayRow.dayName})</span>
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="yh-dd-btn"
                    style={{ borderColor: '#FCD34D', background: '#FFFBEB', color: '#92400E' }}
                    onClick={() => { closeModal(); openModal('staffOverrideEditModal', { employee }); }}
                  >
                    <i className="fa-solid fa-user-pen" style={{ fontSize: 11 }} />
                    <span>Edit Master Override</span>
                  </button>
                  {openEmployeeFromPortal && (
                    <button
                      type="button"
                      className="yh-dd-btn"
                      style={{ borderColor: '#FECACA', background: '#FEF2F2', color: '#B91C1C' }}
                      onClick={() => {
                        closeModal();
                        openEmployeeFromPortal(employee, '', 'report');
                      }}
                    >
                      <i className="fa-solid fa-file-lines" style={{ fontSize: 11 }} />
                      <span>Monthly Attendance Report</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Day Summary Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Day Status &amp; Shift</div>
                  <div className="flex items-center gap-2">
                    <span className={statusClass(dayRow.status)}>{dayRow.status || '—'}</span>
                    <span className="text-xs font-bold text-slate-700">{shiftInfo.name || employee.shift || 'General Shift'}</span>
                  </div>
                  <div className="text-xs font-mono text-slate-500">
                    Shift: {shiftInfo.startTime || '09:30'} &ndash; {shiftInfo.endTime || '18:30'} ({shiftInfo.graceMinutes ?? 5}m grace)
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-white border border-emerald-200 shadow-2xs space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">Punch In</div>
                  <div className="text-lg font-mono font-extrabold text-slate-900">{dayRow.inTime || '—'}</div>
                  <div className="text-xs text-slate-500">
                    Branch: <strong className="text-slate-700">{friendlyLocName(b.inLocation || employee.loc)}</strong>
                    {b.inDeviceSn ? <span className="ml-2 font-mono text-[11px]">(SN: {b.inDeviceSn})</span> : null}
                  </div>
                  {num(b.lateMin) > 0 && (
                    <div className="text-xs font-bold text-amber-600">{b.lateMin} mins late arrival</div>
                  )}
                </div>

                <div className="p-4 rounded-2xl bg-white border border-sky-200 shadow-2xs space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-sky-600">Punch Out</div>
                  <div className="text-lg font-mono font-extrabold text-slate-900">{dayRow.outTime || '—'}</div>
                  <div className="text-xs text-slate-500">
                    Branch: <strong className="text-slate-700">{friendlyLocName(b.outLocation || employee.loc)}</strong>
                    {b.outDeviceSn ? <span className="ml-2 font-mono text-[11px]">(SN: {b.outDeviceSn})</span> : null}
                  </div>
                  {b.isCrossLocation && (
                    <div className="text-xs font-bold text-indigo-600">Cross-site punch detected</div>
                  )}
                  {num(b.earlyMin) > 0 && (
                    <div className="text-xs font-bold text-purple-600">{b.earlyMin} mins early departure</div>
                  )}
                </div>
              </div>

              {/* Duration & Variance */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div>
                  <span className="text-slate-500 font-semibold">Working Duration: </span>
                  <strong className="font-mono text-slate-900">{dayRow.duration || '—'}</strong>
                </div>
                {num(b.shortfallMin) > 0 && (
                  <div>
                    <span className="text-slate-500 font-semibold">Shortfall: </span>
                    <strong className="font-mono text-rose-600">{b.shortfallMin} mins</strong>
                  </div>
                )}
                {num(b.otMin) > 0 && (
                  <div>
                    <span className="text-slate-500 font-semibold">Overtime: </span>
                    <strong className="font-mono text-emerald-600">{b.otMin} mins</strong>
                  </div>
                )}
                <div>
                  <span className="text-slate-500 font-semibold">Remarks: </span>
                  <strong className="text-slate-800">{dayRow.remarks || 'No variance flags'}</strong>
                </div>
              </div>

              {/* Raw Punch Events */}
              {punches.length > 0 && (
                <div className="p-4 rounded-2xl bg-white border border-slate-200 space-y-2">
                  <div className="text-xs font-extrabold text-slate-800">Raw Biometric Punch Sequence ({punches.length})</div>
                  <div className="flex flex-wrap gap-2">
                    {punches.map((p, idx) => (
                      <div key={idx} className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono">
                        <strong className="text-slate-900">{p.time}</strong>
                        <span className="text-slate-500 ml-1.5">• {friendlyLocName(p.loc)}</span>
                        {p.sn ? <span className="text-slate-400 ml-1">({p.sn})</span> : null}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {level === 2 && !employee && (
          <div className="yh-dd-empty">That employee is no longer in the roster for this month.</div>
        )}
      </div>
    </div>
  );
}
