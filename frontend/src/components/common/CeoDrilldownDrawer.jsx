import React, { useState, useMemo, useEffect } from 'react';
import { getCalendarDaysInfo } from '../../utils/dateHelpers';
import { getEmployeeDayBiometric } from '../../utils/attendanceCalculations';
import { MONTHS, CURRENT_YEAR } from '../../utils/constants';

const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const friendlyLocName = (loc) => String(loc || 'HQ').trim() || 'HQ';

export default function CeoDrilldownDrawer({
  drillState,
  onClose,
  onToggleTerminated,
  selectedMonthIdx,
  selectedYear,
  dayNum,
  rules
}) {
  const [search, setSearch] = useState('');
  const [selectedEmp, setSelectedEmp] = useState(null);
  const [selectedDayRow, setSelectedDayRow] = useState(null);
  const [togglingTerminated, setTogglingTerminated] = useState(false);
  const [topOffset, setTopOffset] = useState(0);

  useEffect(() => {
    if (!drillState) return;
    const measureNavbar = () => {
      const desktopHdr = document.querySelector('header');
      const mobileHdr = document.getElementById('mobile-global-view-bar');
      const visibleHdr = (desktopHdr && desktopHdr.offsetParent !== null)
        ? desktopHdr
        : (mobileHdr && mobileHdr.offsetParent !== null ? mobileHdr : null);
      if (visibleHdr) {
        const rect = visibleHdr.getBoundingClientRect();
        setTopOffset(Math.max(0, Math.round(rect.bottom)));
      } else {
        setTopOffset(0);
      }
    };
    measureNavbar();
    window.addEventListener('resize', measureNavbar);
    window.addEventListener('scroll', measureNavbar, true);
    return () => {
      window.removeEventListener('resize', measureNavbar);
      window.removeEventListener('scroll', measureNavbar, true);
    };
  }, [drillState]);

  useEffect(() => {
    setSearch('');
    setSelectedEmp(null);
    setSelectedDayRow(null);
  }, [drillState]);

  useEffect(() => {
    if (!drillState) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drillState, onClose]);

  const year = Number(selectedYear || CURRENT_YEAR);
  const monthMeta = MONTHS[selectedMonthIdx] || { name: 'December', short: 'Dec', days: 31 };
  const { daysOfWeek, totalDays: daysInMonth } = useMemo(
    () => getCalendarDaysInfo(selectedMonthIdx, year),
    [selectedMonthIdx, year]
  );
  const firstWeekday = useMemo(
    () => new Date(year, selectedMonthIdx, 1).getDay(),
    [year, selectedMonthIdx]
  );

  const employees = drillState?.employees || [];
  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((emp) => {
      const name = String(emp.name || '').toLowerCase();
      const punc = String(emp.punc || emp.sl || '').toLowerCase();
      const dept = String(emp._deptName || emp.dept || '').toLowerCase();
      const loc = String(friendlyLocName(emp.loc) || '').toLowerCase();
      return name.includes(q) || punc.includes(q) || dept.includes(q) || loc.includes(q);
    });
  }, [employees, search]);

  const ledgerRows = useMemo(() => {
    if (!selectedEmp) return [];
    const rows = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const bio = getEmployeeDayBiometric(selectedEmp, d, rules, { monthIdx: selectedMonthIdx, year });
      const rawCode = String((selectedEmp.days || {})[String(d)] ?? '').trim();
      const status = rawCode || bio.status || (bio.inTime || bio.outTime ? 'P' : '—');
      const dayName = daysOfWeek ? daysOfWeek[(d - 1) % 7] : DOW_SHORT[new Date(year, selectedMonthIdx, d).getDay()];
      rows.push({
        day: d,
        padDay: String(d).padStart(2, '0'),
        dayName,
        status,
        inTime: bio.inTime || '',
        outTime: bio.outTime || '',
        duration: bio.duration || bio.totDuration || '',
        bio
      });
    }
    return rows;
  }, [selectedEmp, daysInMonth, rules, selectedMonthIdx, year, daysOfWeek]);

  if (!drillState) return null;

  const level = selectedDayRow ? 3 : selectedEmp ? 2 : 1;

  return (
    <div
      style={{
        position: 'fixed',
        top: `${topOffset}px`,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 35
      }}
      className="bg-slate-950/45 backdrop-blur-xs flex justify-end animate-fadeIn"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        style={{
          width: 'min(100vw, 640px)',
          boxShadow: '-12px 0 40px rgba(15, 23, 42, 0.18)'
        }}
        className="h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-white/10 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-start justify-between gap-3 shrink-0 bg-white dark:bg-slate-900">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white truncate">
              {level === 1
                ? drillState.title
                : level === 2
                  ? (selectedEmp?.name || 'Employee')
                  : `Day ${selectedDayRow.day} Punch Details`}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {level === 1
                ? `${drillState.branchLabel} • ${employees.length} Records • Level 1 Drilldown`
                : level === 2
                  ? `Punc #${selectedEmp?.punc || selectedEmp?.sl || '—'} • ${selectedEmp?._deptName || selectedEmp?.dept || 'General'} • Level 2 Drilldown`
                  : `${selectedDayRow.dayName}, ${selectedDayRow.day} ${monthMeta.short} ${year} • Level 3 Deep Drilldown`}
            </p>
            {level > 1 && (
              <div className="flex items-center gap-1.5 text-xs font-bold mt-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDayRow(null);
                    setSelectedEmp(null);
                  }}
                  className="text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer inline-flex items-center gap-1"
                >
                  <i className="fa-solid fa-arrow-left text-[10px]"></i>
                  <span>{drillState.title}</span>
                </button>
                <span className="text-slate-300">/</span>
                {level === 2 ? (
                  <span className="text-slate-900 dark:text-white">
                    {selectedEmp?.name} ({daysInMonth}-Day Ledger)
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setSelectedDayRow(null)}
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                    >
                      {selectedEmp?.name} (Ledger)
                    </button>
                    <span className="text-slate-300">/</span>
                    <span className="text-slate-900 dark:text-white">
                      Day {selectedDayRow.day} Details
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              backgroundColor: '#FFFFFF',
              color: '#475569',
              border: '1px solid #E2E8F0'
            }}
            className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-slate-50 transition cursor-pointer shrink-0"
            aria-label="Close panel"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Level 1: Search & Staff Cards */}
        {level === 1 && (
          <>
            <div className="px-5 py-3 border-b border-slate-100 dark:border-white/5 shrink-0 bg-slate-50/50 dark:bg-slate-800/30">
              <div
                className="flex items-center gap-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 focus-within:border-red-400 transition"
                style={{ padding: '0 12px' }}
              >
                <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs shrink-0" aria-hidden="true"></i>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search candidate by name or punch #..."
                  className="w-full text-xs bg-transparent text-slate-900 dark:text-white focus:outline-none"
                  style={{ border: 'none', boxShadow: 'none', padding: '8px 0', outline: 'none' }}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                    className="text-slate-400 hover:text-slate-600 cursor-pointer shrink-0 p-1"
                  >
                    <i className="fa-solid fa-xmark text-xs" aria-hidden="true"></i>
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2.5 bg-slate-50/40 dark:bg-slate-950/30">
              {filteredEmployees.length === 0 ? (
                <div className="py-12 text-center text-xs font-semibold text-slate-400">
                  No records match this filter.
                </div>
              ) : (
                filteredEmployees.map((emp, idx) => {
                  const locBadge = String(friendlyLocName(emp.loc) || 'HQ').toUpperCase();
                  const deptName = emp._deptName || emp.dept || 'General';
                  const punc = emp.punc || emp.sl || '—';
                  const bio = dayNum
                    ? getEmployeeDayBiometric(emp, dayNum, rules, { monthIdx: selectedMonthIdx, year })
                    : null;

                  let metricLine = '';
                  if (emp._incidentCount != null) {
                    metricLine = `${emp._incidentCount} occurrences MTD`;
                  } else if (bio && (bio.inTime || bio.outTime || bio.status)) {
                    const st = bio.status || '—';
                    const timing = bio.inTime || bio.outTime
                      ? ` • ${bio.inTime || '--:--'} – ${bio.outTime || '--:--'}`
                      : '';
                    metricLine = `Day ${String(dayNum).padStart(2, '0')}: ${st}${timing}`;
                  } else {
                    metricLine = `Present: ${emp.tpd || 0}d • Absent: ${emp.ab || 0}d`;
                  }

                  return (
                    <div
                      key={emp.empKey || emp.id || punc || idx}
                      onClick={() => setSelectedEmp(emp)}
                      className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/10 hover:border-sky-300 hover:shadow-sm transition cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13.5px] font-extrabold text-slate-900 dark:text-white truncate">
                            {emp.name || 'Unnamed'}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 text-[9.5px] font-extrabold uppercase tracking-wide shrink-0">
                            {locBadge}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          Punc #{punc} &bull; {deptName}
                        </div>
                        <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 pt-0.5">
                          {metricLine}
                        </div>
                      </div>

                      <span className="text-xs font-bold text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 shrink-0">
                        <span>31-Day Ledger</span>
                        <i className="fa-solid fa-chevron-right text-[10px]"></i>
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}

        {/* Level 2: Scrollable Identity + 4 KPIs + 7-Column Calendar Ledger */}
        {level === 2 && selectedEmp && (() => {
          const punc = selectedEmp.punc || selectedEmp.sl || '—';
          const deptName = selectedEmp._deptName || selectedEmp.dept || 'General';
          const locName = friendlyLocName(selectedEmp.loc);
          const desigName = selectedEmp.desig || '—';
          const presentVal = selectedEmp.tpd != null ? Number(selectedEmp.tpd) : ledgerRows.filter(r => /^(P|LT|EG|HD|SE|H|NJ|FLEX)\b/i.test(r.status)).length;
          const lateVal = selectedEmp.late != null ? Number(selectedEmp.late) : ledgerRows.filter(r => /LT/i.test(r.status)).length;
          const absentVal = selectedEmp.ab != null ? Number(selectedEmp.ab) : ledgerRows.filter(r => /^(A|LOP)\b/i.test(r.status)).length;
          const payableVal = selectedEmp.tot != null ? Number(selectedEmp.tot).toFixed(1) : Number(presentVal).toFixed(1);

          const tileStyleFor = (st) => {
            const up = String(st || '').toUpperCase().trim();
            if (!up || up === '—' || up === '-') {
              return { bg: '#F8FAFC', border: '#E2E8F0', text: '#94A3B8', dayColor: '#94A3B8' };
            }
            if (up === 'WO' || up === 'SWO') {
              return { bg: '#EEF2FF', border: '#C7D2FE', text: '#4338CA', dayColor: '#4F46E5' };
            }
            if (/^A\b|LOP|ABSENT/.test(up)) {
              return { bg: '#FFF1F2', border: '#FECDD3', text: '#DC2626', dayColor: '#E11D48' };
            }
            if (/LT/.test(up)) {
              return { bg: '#FFFBEB', border: '#FDE68A', text: '#B45309', dayColor: '#D97706' };
            }
            if (/^EG\b/.test(up)) {
              return { bg: '#F5F3FF', border: '#DDD6FE', text: '#6D28D9', dayColor: '#7C3AED' };
            }
            if (/^H\b/.test(up)) {
              return { bg: '#F0F9FF', border: '#BAE6FD', text: '#0284C7', dayColor: '#0284C7' };
            }
            if (/MP|MISS/.test(up)) {
              return { bg: '#EFF6FF', border: '#BFDBFE', text: '#1D4ED8', dayColor: '#2563EB' };
            }
            if (/^T\b|LEFT/.test(up)) {
              return { bg: '#FEF2F2', border: '#FCA5A5', text: '#B91C1C', dayColor: '#DC2626' };
            }
            return { bg: '#ECFDF5', border: '#A7F3D0', text: '#047857', dayColor: '#059669' };
          };

          const isTerminated = Boolean(
            selectedEmp.terminated ||
            selectedEmp.left ||
            String(selectedEmp.status || '').toUpperCase() === 'LEFT' ||
            (selectedEmp.meta && selectedEmp.meta.terminated)
          );

          const handleToggleStatus = async () => {
            if (!onToggleTerminated || togglingTerminated) return;
            const nextState = !isTerminated;
            setTogglingTerminated(true);
            try {
              const ok = await onToggleTerminated(selectedEmp, nextState);
              if (ok !== false) {
                setSelectedEmp(prev => (prev ? {
                  ...prev,
                  terminated: nextState,
                  left: nextState,
                  meta: { ...(prev.meta || {}), terminated: nextState }
                } : prev));
              }
            } finally {
              setTogglingTerminated(false);
            }
          };

          return (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-4 bg-white dark:bg-slate-900">
              {/* Employee Identity Card */}
              <div className="p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-800/50 border border-slate-200/90 dark:border-white/10 space-y-2.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {selectedEmp.name || 'Unnamed'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-white/10 text-slate-600 dark:text-slate-300 text-[11px] font-mono font-bold">
                    #{punc}
                  </span>
                  {isTerminated && (
                    <span
                      style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                      className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider"
                    >
                      LEFT / TERMINATED
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {deptName} &bull; {locName} &bull; {desigName}
                </div>
                <div className="flex items-center gap-2 flex-wrap pt-0.5">
                  <button
                    type="button"
                    disabled={togglingTerminated}
                    onClick={handleToggleStatus}
                    style={{
                      background: isTerminated
                        ? 'linear-gradient(135deg, #10B981 0%, #059669 100%)'
                        : 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                      color: '#FFFFFF',
                      boxShadow: isTerminated
                        ? '0 3px 10px rgba(5, 150, 105, 0.25)'
                        : '0 3px 10px rgba(220, 38, 38, 0.25)'
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold cursor-pointer hover:opacity-95 transition disabled:opacity-60"
                  >
                    <i className={`fa-solid ${togglingTerminated ? 'fa-spinner fa-spin' : (isTerminated ? 'fa-user-check' : 'fa-user-xmark')} text-[11px]`}></i>
                    <span>
                      {isTerminated ? 'Remove Terminated Tag (Reinstate)' : 'Mark as Left / Terminated'}
                    </span>
                  </button>
                  <span
                    style={{ backgroundColor: '#0F172A', color: '#FFFFFF' }}
                    className="px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-extrabold uppercase tracking-wider"
                  >
                    {monthMeta.short.toUpperCase()} {year}
                  </span>
                </div>
              </div>

              {/* 4 KPI Tiles */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '8px' }}>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 text-center">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">PRESENT</div>
                  <div className="text-lg font-mono font-black text-emerald-600 mt-0.5">{presentVal}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 text-center">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">LATE</div>
                  <div className="text-lg font-mono font-black text-amber-600 mt-0.5">{lateVal}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 text-center">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">ABSENT</div>
                  <div className="text-lg font-mono font-black text-rose-600 mt-0.5">{absentVal}</div>
                </div>
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 text-center">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">COUNTABLE DAYS</div>
                  <div className="text-lg font-mono font-black text-slate-900 dark:text-white mt-0.5">{payableVal}</div>
                </div>
              </div>

              {/* Calendar Section Header */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  {monthMeta.name.toUpperCase()} {daysInMonth}-DAY LEDGER
                </span>
                <span className="text-[11px] font-bold text-sky-600 inline-flex items-center gap-1">
                  <i className="fa-solid fa-hand-pointer text-[10px]"></i>
                  <span>Tap any day to inspect details</span>
                </span>
              </div>

              {/* 7-Column Weekday Headers & Day Tiles */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '8px', textAlign: 'center' }}>
                {['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].map((wd) => (
                  <div key={wd} className="text-[10.5px] font-extrabold uppercase text-slate-500 py-1">
                    {wd}
                  </div>
                ))}

                {/* Leading Empty Cells */}
                {Array.from({ length: firstWeekday }, (_, i) => (
                  <div key={`empty-${i}`} />
                ))}

                {/* Day Tiles */}
                {ledgerRows.map((row) => {
                  const displayCode = row.status || '—';
                  const st = tileStyleFor(displayCode);
                  const isActiveDay = row.day === dayNum;
                  return (
                    <button
                      key={row.day}
                      type="button"
                      onClick={() => setSelectedDayRow(row)}
                      style={{
                        backgroundColor: st.bg,
                        border: isActiveDay ? '2px solid #DC2626' : `1px solid ${st.border}`,
                        minHeight: '58px'
                      }}
                      className="rounded-xl p-1.5 flex flex-col items-center justify-center gap-0.5 cursor-pointer hover:shadow-sm transition text-center"
                      title={`Day ${row.padDay} ${monthMeta.short}: ${displayCode}`}
                    >
                      <span style={{ color: st.dayColor }} className="text-[10.5px] font-bold leading-none">
                        {row.day}
                      </span>
                      <span
                        style={{ color: st.text }}
                        className="text-[11px] font-mono font-extrabold leading-tight break-all"
                      >
                        {displayCode}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Legend */}
              <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-semibold text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-emerald-600 inline-block"></span>
                  <span>P = Present</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-amber-600 inline-block"></span>
                  <span>LT = Late Arrival</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-purple-600 inline-block"></span>
                  <span>EG = Early Out</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-rose-600 inline-block"></span>
                  <span>A = Absent</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-sky-600 inline-block"></span>
                  <span>H = Holiday</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-indigo-600 inline-block"></span>
                  <span>WO = Weekly Off</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded bg-red-600 inline-block"></span>
                  <span>T = Left / Terminated</span>
                </span>
              </div>
            </div>
          );
        })()}

        {/* Level 3: Single Day Punch Details (Scrollable) */}
        {level === 3 && selectedDayRow && (() => {
          const b = selectedDayRow.bio || {};
          const shiftInfo = b.shiftInfo || {};
          const punc = selectedEmp?.punc || selectedEmp?.sl || '—';
          const deptName = selectedEmp?._deptName || selectedEmp?.dept || 'General';
          const lateMin = Number(b.lateMin || 0);
          const earlyMin = Number(b.earlyMin || 0);
          const otMin = Number(b.otMin || 0);
          const graceMin = shiftInfo.graceMinutes ?? rules?.lateGraceMinutes ?? 15;
          const shiftStart = shiftInfo.startTime || rules?.shiftStartTime || '09:30 AM';
          const shiftEnd = shiftInfo.endTime || rules?.shiftEndTime || '07:00 PM';
          const displayCode = selectedDayRow.status || '—';

          const badgeText = /^(WO|SWO)\b/i.test(displayCode)
            ? (b.autoWoConverted ? 'WEEKLY OFF (AUTO-WO)' : 'WEEKLY OFF (WO)')
            : lateMin > 0
              ? `LATE BY ${lateMin}M`
              : earlyMin > 0
                ? `EARLY OUT ${earlyMin}M`
                : /^A\b|LOP/i.test(displayCode)
                  ? 'ABSENT'
                  : /^H\b/i.test(displayCode)
                    ? 'HOLIDAY'
                    : /MP|MISS/i.test(displayCode)
                      ? 'MISSING PUNCH'
                      : 'ON TIME / PRESENT';

          const badgeColors = /^(WO|SWO)\b/i.test(displayCode)
            ? { bg: '#EEF2FF', color: '#4338CA' }
            : lateMin > 0
              ? { bg: '#FEF3C7', color: '#B45309' }
              : earlyMin > 0
                ? { bg: '#F3E8FF', color: '#6D28D9' }
                : /^A\b|LOP/i.test(displayCode)
                  ? { bg: '#FEE2E2', color: '#DC2626' }
                  : { bg: '#DCFCE7', color: '#15803D' };

          const prevDayRow = selectedDayRow.day > 1
            ? ledgerRows.find(r => r.day === selectedDayRow.day - 1)
            : null;
          const nextDayRow = selectedDayRow.day < daysInMonth
            ? ledgerRows.find(r => r.day === selectedDayRow.day + 1)
            : null;

          return (
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-4 bg-white dark:bg-slate-900">
              {/* Hero Summary Card */}
              <div className="p-4 rounded-2xl bg-white dark:bg-slate-800/50 border border-slate-200 dark:border-white/10 flex items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <span
                    style={{ backgroundColor: badgeColors.bg, color: badgeColors.color }}
                    className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider"
                  >
                    {badgeText}
                  </span>
                  <div className="text-base font-extrabold text-slate-900 dark:text-white">
                    {selectedDayRow.dayName}, {selectedDayRow.day} {monthMeta.name} {year}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedEmp?.name} &bull; Punc #{punc} &bull; {deptName}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] font-bold uppercase text-slate-400">CODE</div>
                  <div style={{ color: badgeColors.color }} className="text-lg font-mono font-black">
                    {displayCode}
                  </div>
                </div>
              </div>

              {/* Biometric Timings & Durations */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  BIOMETRIC TIMINGS &amp; DURATIONS
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
                  <div className="p-3 rounded-xl bg-emerald-50/40 dark:bg-emerald-950/20 border border-emerald-200 space-y-0.5">
                    <div className="text-[10.5px] font-extrabold uppercase text-emerald-700 flex items-center gap-1">
                      <i className="fa-solid fa-arrow-right-to-bracket text-[10px]"></i>
                      <span>IN TIME</span>
                    </div>
                    <div className="text-base font-mono font-black text-emerald-700">
                      {selectedDayRow.inTime || '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">Official shift: {shiftStart}</div>
                  </div>

                  <div className="p-3 rounded-xl bg-sky-50/40 dark:bg-sky-950/20 border border-sky-200 space-y-0.5">
                    <div className="text-[10.5px] font-extrabold uppercase text-sky-700 flex items-center gap-1">
                      <i className="fa-solid fa-arrow-right-from-bracket text-[10px]"></i>
                      <span>OUT TIME</span>
                    </div>
                    <div className="text-base font-mono font-black text-sky-600">
                      {selectedDayRow.outTime || '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">Official shift: {shiftEnd}</div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 space-y-0.5">
                    <div className="text-[10.5px] font-extrabold uppercase text-slate-500 flex items-center gap-1">
                      <i className="fa-regular fa-clock text-[10px]"></i>
                      <span>IN TIME (EXACT)</span>
                    </div>
                    <div className="text-base font-mono font-black text-slate-900 dark:text-white">
                      {selectedDayRow.inTime || '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">Biometric Terminal Stamp</div>
                  </div>

                  <div className="p-3 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 space-y-0.5">
                    <div className="text-[10.5px] font-extrabold uppercase text-amber-700 flex items-center gap-1">
                      <i className="fa-solid fa-triangle-exclamation text-[10px]"></i>
                      <span>LT BY (LATE)</span>
                    </div>
                    <div className="text-base font-mono font-black text-amber-700">
                      {lateMin} mins
                    </div>
                    <div className="text-[11px] text-slate-500">Grace allowed: {graceMin} mins</div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 space-y-0.5">
                    <div className="text-[10.5px] font-extrabold uppercase text-slate-500 flex items-center gap-1">
                      <i className="fa-solid fa-person-walking-arrow-right text-[10px]"></i>
                      <span>EARLY OUT BY</span>
                    </div>
                    <div className="text-base font-mono font-black text-slate-900 dark:text-white">
                      {earlyMin} mins
                    </div>
                    <div className="text-[11px] text-slate-500">Shift end: {shiftEnd}</div>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-slate-800/40 border border-slate-200 dark:border-white/10 space-y-0.5">
                    <div className="text-[10.5px] font-extrabold uppercase text-slate-500 flex items-center gap-1">
                      <i className="fa-solid fa-briefcase text-[10px]"></i>
                      <span>TOTAL TIME</span>
                    </div>
                    <div className="text-base font-mono font-black text-slate-900 dark:text-white">
                      {selectedDayRow.duration || '—'}
                    </div>
                    <div className="text-[11px] text-slate-500">Excludes break recess</div>
                  </div>
                </div>
              </div>

              {/* Device & Policy Diagnostics */}
              <div className="space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  DEVICE &amp; POLICY DIAGNOSTICS
                </div>
                <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-white/5 text-xs">
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">Gross On-Premises</span>
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {b.totDuration || selectedDayRow.duration || '—'}
                    </strong>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">Overtime (OT)</span>
                    <strong className="font-mono text-indigo-600">
                      {otMin > 0 ? `${(otMin / 60).toFixed(1)} hrs` : '0 hrs'}
                    </strong>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">Assigned Shift</span>
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {shiftInfo.name || selectedEmp?.shift || '—'}
                    </strong>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">In-Punch Device</span>
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {b.inDeviceSn ? `${b.inDeviceSn} (${friendlyLocName(b.inLocation)})` : (selectedDayRow.inTime || '—')}
                    </strong>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-medium">Out-Punch Device</span>
                    <strong className="font-mono text-slate-900 dark:text-white">
                      {b.outDeviceSn ? `${b.outDeviceSn} (${friendlyLocName(b.outLocation)})` : (selectedDayRow.outTime || '—')}
                    </strong>
                  </div>
                  <div className="px-4 py-2.5 space-y-0.5">
                    <div className="text-slate-500 font-medium">Audit &amp; Regularization Note</div>
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Biometric Log (Punch #{punc})
                    </div>
                  </div>
                </div>
              </div>

              {/* Prev Day / Full Ledger / Next Day Footer */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px', paddingTop: '4px', paddingBottom: '8px' }}>
                <button
                  type="button"
                  disabled={!prevDayRow}
                  onClick={() => prevDayRow && setSelectedDayRow(prevDayRow)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: prevDayRow ? '#0F172A' : '#94A3B8',
                    border: '1px solid #E2E8F0'
                  }}
                  className="py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed hover:bg-slate-50 transition"
                >
                  <i className="fa-solid fa-chevron-left text-[10px]"></i>
                  <span>Prev Day ({selectedDayRow.day > 1 ? selectedDayRow.day - 1 : '—'})</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedDayRow(null)}
                  style={{
                    backgroundColor: '#0F172A',
                    color: '#FFFFFF'
                  }}
                  className="py-2.5 px-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-95 transition"
                >
                  <i className="fa-regular fa-calendar text-[11px]"></i>
                  <span>Full Ledger</span>
                </button>

                <button
                  type="button"
                  disabled={!nextDayRow}
                  onClick={() => nextDayRow && setSelectedDayRow(nextDayRow)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: nextDayRow ? '#0F172A' : '#94A3B8',
                    border: '1px solid #E2E8F0'
                  }}
                  className="py-2.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:cursor-not-allowed hover:bg-slate-50 transition"
                >
                  <span>Next Day ({selectedDayRow.day < daysInMonth ? selectedDayRow.day + 1 : '—'})</span>
                  <i className="fa-solid fa-chevron-right text-[10px]"></i>
                </button>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
