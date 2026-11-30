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
import { MONTHS, CURRENT_YEAR, friendlyLocName } from '../../utils/constants';
import { getCalendarDaysInfo, getEmployeeKey } from '../../utils/dateHelpers';
import { getEmployeeDayBiometric } from '../../utils/attendanceCalculations';

const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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
  const { allRosterEmployees, currentActiveDay, currentOrgKey, selectedMonthIdx, selectedYear } = useOrgStore();
  const { rules } = useRules();

  const [level, setLevel] = useState(1);
  const [employeeKey, setEmployeeKey] = useState(null);
  const [filterText, setFilterText] = useState('');
  const [activeTab, setActiveTab] = useState(0);
  const [toast, setToast] = useState('');

  const isOpen = activeModal?.id === 'drilldownModal';
  const payload = activeModal?.payload || {};

  const year = Number(selectedYear || CURRENT_YEAR);
  const monthMeta = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 };
  const dayNum = payload.dayNum != null ? Number(payload.dayNum) : null;

  // Reset to level 1 every time a new grid cell is opened.
  useEffect(() => {
    if (!isOpen) return;
    setLevel(1);
    setEmployeeKey(null);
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

  // Tabs mirror the reference: the clicked day, plus the month-to-date equivalent.
  const tabs = useMemo(() => {
    const dayList = Array.isArray(payload.employees) ? payload.employees : [];
    if (!dayNum) return [{ id: 'mtd', label: 'Month-to-Date', list: dayList }];
    const dow = DOW_SHORT[new Date(year, selectedMonthIdx, dayNum).getDay()];
    const mtdList = Array.isArray(payload.mtdEmployees) ? payload.mtdEmployees : [];
    if (!mtdList.length) return [{ id: 'day', label: `Day ${dayNum} (${dow})`, list: dayList }];
    return [
      { id: 'day', label: `Day ${dayNum} (${dow})`, list: dayList },
      { id: 'mtd', label: 'Month-to-Date', list: mtdList }
    ];
  }, [payload.employees, payload.mtdEmployees, dayNum, year, selectedMonthIdx]);

  const activeList = tabs[Math.min(activeTab, tabs.length - 1)] || tabs[0];
  const isDayView = activeList?.id === 'day';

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
        remarks: remarks.join(' · ')
      });
    }

    return { rows, totals };
  }, [employee, rules, selectedMonthIdx, year, daysInMonth, dayNum, daysOfWeek, sundays]);

  if (!isOpen) return null;

  const orgLabel = payload.orgName
    || (currentOrgKey === 'yashhonda' ? 'Yash Honda' : (currentOrgKey || 'Organization'));
  const categoryLabel = payload.categoryLabel || payload.label || payload.title || 'Staff';
  const branchLabel = payload.branchName || 'All Branches';
  const scopeNote = dayNum
    ? `${branchLabel} · ${String(dayNum).padStart(2, '0')} ${monthMeta.short} ${year}`
    : `${branchLabel} · ${monthMeta.name} ${year} (MTD)`;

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

        {/* ---------------- Header (shared by both levels) ---------------- */}
        <div className="yh-dd-head">
          <div style={{ minWidth: 0 }}>
            {level === 1 ? (
              <>
                <div className="yh-dd-eyebrow">{orgLabel} · {scopeNote}</div>
                <h3 className="yh-dd-title">
                  {categoryLabel}
                  <span style={{ fontWeight: 600, fontSize: 13, color: '#64748B' }}> &nbsp;(Count: {activeList?.list?.length || 0})</span>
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
                  <span style={{ color: '#4F46E5' }}>2nd-Level Biometric Ledger</span>
                </div>
                <h3 className="yh-dd-title">
                  <span style={{ color: '#4F46E5', marginRight: 6 }}><i className="fa-solid fa-user-check" /></span>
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
              <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
                <i
                  className="fa-solid fa-magnifying-glass"
                  style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 11, color: '#94A3B8' }}
                />
                <input
                  type="text"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                  placeholder="Search staff…"
                  className="w-full bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:outline-none"
                  style={{ paddingLeft: 30, paddingRight: 10, paddingTop: 7, paddingBottom: 7 }}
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
                  <thead>
                    <tr>
                      <th rowSpan={2} style={{ textAlign: 'left', paddingLeft: 20 }}>Staff Profile</th>
                      {isDayView && dayNum && (
                        <th className="dd-group-day" colSpan={4} style={{ textAlign: 'center' }}>
                          {String(dayNum).padStart(2, '0')} {monthMeta.short} · {DOW_SHORT[new Date(year, selectedMonthIdx, dayNum).getDay()]}
                        </th>
                      )}
                      <th className="dd-group-mtd" colSpan={6} style={{ textAlign: 'center' }}>Month to Date</th>
                    </tr>
                    <tr>
                      {isDayView && dayNum && (
                        <>
                          <th className="dd-group-day" style={{ textAlign: 'center' }}>Status</th>
                          <th className="dd-group-day" style={{ textAlign: 'center' }}>In</th>
                          <th className="dd-group-day" style={{ textAlign: 'center' }}>Out</th>
                          <th className="dd-group-day" style={{ textAlign: 'center' }}>Hours</th>
                        </>
                      )}
                      <th className="dd-group-mtd" style={{ textAlign: 'center' }}>TPD</th>
                      <th className="dd-group-mtd" style={{ textAlign: 'center' }}>Late</th>
                      <th className="dd-group-mtd" style={{ textAlign: 'center' }}>Abs</th>
                      <th className="dd-group-mtd" style={{ textAlign: 'center' }}>Early</th>
                      <th className="dd-group-mtd" style={{ textAlign: 'center' }}>Cut</th>
                      <th className="dd-group-mtd" style={{ textAlign: 'center' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((emp) => {
                      const key = getEmployeeKey(emp);
                      const bio = isDayView && dayNum
                        ? getEmployeeDayBiometric(emp, dayNum, rules, { monthIdx: selectedMonthIdx, year })
                        : null;
                      const dayCode = bio
                        ? (bio.status || (emp.days || {})[String(dayNum)] || '')
                        : '';
                      return (
                        <tr key={key} onClick={() => { setEmployeeKey(key); setLevel(2); }}>
                          <td style={{ paddingLeft: 20 }}>
                            <div className="yh-dd-empname">
                              <i className="fa-solid fa-user" style={{ fontSize: 11, color: '#6366F1' }} />
                              <span>{emp.name || 'Unnamed'}</span>
                              <span className="yh-dd-ledger-chip">
                                <span>31-Day Ledger</span>
                                <i className="fa-solid fa-arrow-right" style={{ fontSize: 7.5 }} />
                              </span>
                            </div>
                            <div className="yh-dd-empsub">
                              <span style={{ fontFamily: 'var(--font-mono)', color: '#94A3B8' }}>#{emp.punc || emp.sl || '—'}</span>
                              <span>•</span>
                              <span>{emp._deptName || emp.dept || 'General'}</span>
                              <span>•</span>
                              <span style={{ color: '#475569', fontWeight: 600 }}>{emp.desig || 'Staff'}</span>
                              <span className="yh-dd-pill" style={{ marginLeft: 4 }}>{friendlyLocName(emp.loc)}</span>
                              <span className="yh-dd-pill yh-dd-pill-shift">
                                <i className="fa-regular fa-clock" style={{ fontSize: 8, marginRight: 4 }} />
                                Shift: {emp.shift || '10:00 - 20:00'}
                              </span>
                              {emp.newJoiner ? <span className="yh-dd-pill" style={{ background: '#ECFEFF', color: '#0E7490' }}>NEW JOINER</span> : null}
                            </div>
                          </td>
                          {isDayView && dayNum && (
                            <>
                              <td className="yh-dd-daycell">
                                <span className={statusClass(dayCode)}>{dayCode || '—'}</span>
                              </td>
                              <td className="yh-dd-daycell" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>{bio?.inTime || '—'}</td>
                              <td className="yh-dd-daycell" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>{bio?.outTime || '—'}</td>
                              <td className="yh-dd-daycell" style={{ fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                                {bio?.duration || bio?.totDuration || '—'}
                              </td>
                            </>
                          )}
                          <td className="yh-dd-mtdcell" style={{ color: '#047857' }}>{num(emp.tpd)}</td>
                          <td className="yh-dd-mtdcell" style={{ color: num(emp.late) > 0 ? '#B45309' : '#94A3B8' }}>
                            {num(emp.late)}
                            {num(emp.lateMin) > 0 ? <span style={{ display: 'block', fontSize: 9.5, fontWeight: 400, color: '#94A3B8' }}>{emp.lateMin}m</span> : null}
                          </td>
                          <td className="yh-dd-mtdcell" style={{ color: num(emp.ab) > 0 ? '#BE123C' : '#94A3B8' }}>{num(emp.ab)}</td>
                          <td className="yh-dd-mtdcell" style={{ color: num(emp.early) > 0 ? '#C2410C' : '#94A3B8' }}>
                            {num(emp.early)}
                            {num(emp.earlyMin) > 0 ? <span style={{ display: 'block', fontSize: 9.5, fontWeight: 400, color: '#94A3B8' }}>{emp.earlyMin}m</span> : null}
                          </td>
                          <td className="yh-dd-mtdcell" style={{ color: num(emp.latCut) > 0 ? '#BE123C' : '#94A3B8' }}>{num(emp.latCut)}</td>
                          <td className="yh-dd-mtdcell" style={{ color: '#047857' }}>{emp.tot != null ? Number(emp.tot).toFixed(1).replace(/\.0$/, '') : num(emp.tpd)}</td>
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
                {toast ? <span style={{ marginLeft: 10, color: '#4F46E5', fontWeight: 700 }}>{toast}</span> : null}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
                  onClick={() => downloadCsv(exportFileName, [
                    ['#', 'Employee', 'Punch ID', 'Department', 'Designation', 'Location', 'Day Status', 'In', 'Out', 'Hours', 'TPD', 'Late', 'Absent', 'Early', 'Late Cut', 'Total'],
                    ...listRowsForExport
                  ])}
                >
                  <i className="fa-solid fa-file-excel" />
                  <span>Export to Excel</span>
                </button>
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
                  <i className="fa-solid fa-arrow-left" style={{ color: '#6366F1' }} />
                  <span>Back to Staff List</span>
                </button>
                <span className="yh-dd-chip">
                  <i className="fa-solid fa-layer-group" style={{ fontSize: 9.5 }} />
                  <span>Biometric Ledger</span>
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="yh-dd-btn"
                  onClick={() => copyRows([['Date', 'Status', 'In', 'Out', 'Hours', 'Remarks'], ...ledgerRowsForExport], 'Ledger')}
                >
                  <i className="fa-regular fa-copy" style={{ color: '#6366F1' }} />
                  <span>Copy Ledger</span>
                </button>
                <button
                  type="button"
                  className="yh-dd-btn yh-dd-btn-emerald"
                  onClick={() => downloadCsv(exportFileName, [['Date', 'Status', 'In', 'Out', 'Hours', 'Remarks'], ...ledgerRowsForExport])}
                >
                  <i className="fa-solid fa-file-excel" />
                  <span>Export 31-Day Ledger</span>
                </button>
              </div>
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
                    {employee.shift ? (<><span>•</span><span><strong style={{ color: '#334155' }}>Shift:</strong> {employee.shift}</span></>) : null}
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

            {/* Month summary tiles */}
            <div className="yh-dd-kpigate">
              <div className="yh-dd-kpi">
                <div className="yh-dd-kpi-lbl">Month Days</div>
                <div className="yh-dd-kpi-num">{daysInMonth}</div>
                <div className="yh-dd-kpi-sub">{monthMeta.short} {year}</div>
              </div>
              <div className="yh-dd-kpi tone-present">
                <div className="yh-dd-kpi-lbl">Present (TPD)</div>
                <div className="yh-dd-kpi-num">{employee.tpd != null ? num(employee.tpd) : ledger.totals.present}</div>
                <div className="yh-dd-kpi-sub">{Math.round(((num(employee.tpd) || ledger.totals.present) / daysInMonth) * 100)}% rate</div>
              </div>
              <div className="yh-dd-kpi tone-late">
                <div className="yh-dd-kpi-lbl">Late Arrivals</div>
                <div className="yh-dd-kpi-num">{employee.late != null ? num(employee.late) : ledger.totals.late}</div>
                <div className="yh-dd-kpi-sub">{num(employee.lateMin) || ledger.totals.lateMin} mins total</div>
              </div>
              <div className="yh-dd-kpi tone-missing">
                <div className="yh-dd-kpi-lbl">Missing Punch</div>
                <div className="yh-dd-kpi-num">{employee.missing != null ? num(employee.missing) : ledger.totals.missing}</div>
                <div className="yh-dd-kpi-sub">biometric flags</div>
              </div>
              <div className="yh-dd-kpi tone-early">
                <div className="yh-dd-kpi-lbl">Early Out</div>
                <div className="yh-dd-kpi-num">{employee.early != null ? num(employee.early) : ledger.totals.early}</div>
                <div className="yh-dd-kpi-sub">{num(employee.earlyMin) || ledger.totals.earlyMin} mins total</div>
              </div>
              <div className="yh-dd-kpi tone-absent">
                <div className="yh-dd-kpi-lbl">Total Absents</div>
                <div className="yh-dd-kpi-num">{employee.ab != null ? num(employee.ab) : ledger.totals.absent}</div>
                <div className="yh-dd-kpi-sub">unpaid / LOP</div>
              </div>
              <div className="yh-dd-kpi tone-absent">
                <div className="yh-dd-kpi-lbl">Late Cut Days</div>
                <div className="yh-dd-kpi-num">{num(employee.latCut)}</div>
                <div className="yh-dd-kpi-sub">penalty deduct</div>
              </div>
              <div className="yh-dd-kpi tone-net">
                <div className="yh-dd-kpi-lbl">Net Payable</div>
                <div className="yh-dd-kpi-num">
                  {employee.tot != null ? Number(employee.tot).toFixed(1).replace(/\.0$/, '') : num(employee.tpd)}
                </div>
                <div className="yh-dd-kpi-sub">final salary days</div>
              </div>
            </div>

            {/* 31-day ledger */}
            <div className="yh-dd-ledgerwrap">
              <div className="yh-dd-ledgerhead">
                <span>
                  <i className="fa-solid fa-calendar-days" style={{ color: '#4F46E5', marginRight: 6 }} />
                  31-Day Biometric Attendance Ledger ({monthMeta.name} {year})
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <span className="yh-dd-legend"><i className="is-active" /> Active metric day{dayNum ? ` (${dayNum} ${monthMeta.short})` : ''}</span>
                  <span className="yh-dd-legend"><i /> Weekly off</span>
                  {toast ? <span style={{ color: '#4F46E5', fontWeight: 700 }}>{toast}</span> : null}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="yh-dd-ledger">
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
                    {ledger.rows.map((row) => (
                      <tr
                        key={row.day}
                        className={row.isActiveDay ? 'is-active-day' : (row.isSunday ? 'is-sunday' : '')}
                      >
                        <td>{row.padDay} <span style={{ color: '#94A3B8', fontWeight: 600 }}>{row.dayName}</span></td>
                        <td><span className={statusClass(row.status)}>{row.status || '—'}</span></td>
                        <td>{row.inTime || '—'}</td>
                        <td>{row.outTime || '—'}</td>
                        <td>{row.duration || '—'}</td>
                        <td>{row.remarks || <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {level === 2 && !employee && (
          <div className="yh-dd-empty">That employee is no longer in the roster for this month.</div>
        )}
      </div>
    </div>
  );
}
