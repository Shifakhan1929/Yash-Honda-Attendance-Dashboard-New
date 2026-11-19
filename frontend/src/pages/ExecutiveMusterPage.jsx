// Executive Multi-Facility Day-Wise Register matching dashboard-v1.html lines 2828-3195
// and strictly matching the authentic Day wise UI layout.

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { usePreferences } from '../context/PreferencesContext';
import { useRules } from '../context/RulesContext';
import { useModal } from '../context/ModalContext';
import { MONTHS, CURRENT_YEAR } from '../utils/constants';
import { getCalendarDaysInfo, isEmployeeNewJoiner } from '../utils/dateHelpers';

const METRIC_TEMPLATES = [
  {
    key: 'PRESENT',
    label: 'Present',
    color: 'text-emerald-700 dark:text-emerald-300',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/40',
    dotColor: 'bg-emerald-500'
  },
  {
    key: 'ABSENT',
    label: 'Absents',
    color: 'text-rose-700 dark:text-rose-300',
    badgeBg: 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200/60 dark:border-rose-800/40',
    dotColor: 'bg-rose-500'
  },
  {
    key: 'LATE',
    label: 'Lates',
    color: 'text-amber-700 dark:text-amber-300',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40',
    dotColor: 'bg-amber-500'
  },
  {
    key: 'MISSING',
    label: 'Missing Punch',
    color: 'text-indigo-700 dark:text-indigo-300',
    badgeBg: 'bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/40',
    dotColor: 'bg-indigo-500'
  },
  {
    key: 'EARLY',
    label: 'Early Goers',
    color: 'text-orange-700 dark:text-orange-300',
    badgeBg: 'bg-orange-50 dark:bg-orange-950/40 border border-orange-200/60 dark:border-orange-800/40',
    dotColor: 'bg-orange-500'
  },
  {
    key: 'NEWLY',
    label: 'Newly Joined',
    color: 'text-cyan-700 dark:text-cyan-300',
    badgeBg: 'bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-200/60 dark:border-cyan-800/40',
    dotColor: 'bg-cyan-500'
  },
  {
    key: 'OT',
    label: 'Overtime (staff)',
    color: 'text-sky-700 dark:text-sky-300',
    badgeBg: 'bg-sky-50 dark:bg-sky-950/40 border border-sky-200/60 dark:border-sky-800/40',
    dotColor: 'bg-sky-500'
  },
  {
    key: 'TERMINATED',
    label: 'Left / Terminated',
    color: 'text-red-700 dark:text-red-300',
    badgeBg: 'bg-red-50 dark:bg-red-950/40 border border-red-200/60 dark:border-red-800/40',
    dotColor: 'bg-red-600'
  }
];

const LOC_LABELS = {
  'RW': 'Red Wing (RW)',
  'BW': 'Big Wing (BW)',
  'WS': 'Service Workshop (WS)',
  'SM': 'Phursungi Sales (SM)',
  'SDG': 'Sangvi Depot (SDG)',
  'ALL': 'All Locations (Corporate)',
  'Main Facility': 'Main Facility',
  'Service Red Wing': 'Service Workshop (WS)',
  'Hadapsar Sales Showroom Red Wing': 'Red Wing (RW)',
  'Service Big Wing': 'Big Wing (BW)',
  'Krome Mall Sales Showroom': 'Big Wing (BW)',
  'Fursungi': 'Phursungi Sales (SM)'
};

const LOC_BADGES = {
  'WS': 'Red Wing',
  'RW': 'Sales',
  'BW': 'Big Wing',
  'SM': 'Phursungi',
  'SDG': 'Sangvi',
  'Main Facility': 'Main HQ'
};

function isEmployeeTerminatedOnDay(emp, d) {
  if (!emp) return false;
  if (emp.terminated || emp.isTerminated) {
    if (emp.terminationDate) {
      const parts = String(emp.terminationDate).split('-');
      const dayNum = parseInt(parts[2], 10);
      if (!isNaN(dayNum)) return Number(d) >= dayNum;
    }
    return true;
  }
  return false;
}

export default function ExecutiveMusterPage() {
  const {
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey
  } = useOrgStore();

  const {
    isMomExpanded,
    toggleMom,
    isTopMoversExpanded,
    toggleTopMovers
  } = usePreferences();

  const { rules } = useRules();
  const { openModal } = useModal();

  const [codeLegendOpen, setCodeLegendOpen] = useState(false);
  const [showMomMatrix, setShowMomMatrix] = useState(false);

  const yearToUse = Number(selectedYear || CURRENT_YEAR);
  const curMonth = {
    ...(MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 }),
    year: yearToUse
  };
  const prevMonth = {
    ...(MONTHS[(selectedMonthIdx - 1 + 12) % 12] || { name: 'October', short: 'Oct' }),
    year: selectedMonthIdx === 0 ? yearToUse - 1 : yearToUse
  };
  const isLeap = (yearToUse % 4 === 0 && (yearToUse % 100 !== 0 || yearToUse % 400 === 0));
  const totalDays = (selectedMonthIdx === 1) ? (isLeap ? 29 : 28) : (curMonth.days || 31);
  const { daysOfWeek, sundays } = useMemo(
    () => getCalendarDaysInfo(selectedMonthIdx, yearToUse),
    [selectedMonthIdx, yearToUse]
  );

  // Group real roster employees by facility location
  const { facilities, totalStaff } = useMemo(() => {
    const byLoc = {};
    allRosterEmployees.forEach(e => {
      let loc = String(e.loc || '').trim();
      if (!loc || /^(all|n\/?a|none|-)$/i.test(loc)) loc = 'Main Facility';
      (byLoc[loc] = byLoc[loc] || []).push(e);
    });

    const names = Object.keys(byLoc).sort((a, b) => byLoc[b].length - byLoc[a].length);
    const facList = names.map((nm, idx) => {
      const slot = idx + 1;
      return {
        slot,
        code: `LOC ${slot}`,
        rawLoc: nm,
        name: LOC_LABELS[nm] || nm,
        badge: LOC_BADGES[nm] || `LOC ${slot}`,
        staff: byLoc[nm].length,
        employees: byLoc[nm]
      };
    });

    return { facilities: facList, totalStaff: allRosterEmployees.length };
  }, [allRosterEmployees]);

  // Synchronized horizontal scroll across all tables
  const scrollerRefs = useRef([]);
  const isSyncingScroll = useRef(false);

  const handleTableScroll = (sourceIdx, e) => {
    if (isSyncingScroll.current) return;
    isSyncingScroll.current = true;
    const scrollLeft = e.target.scrollLeft;
    scrollerRefs.current.forEach((el, idx) => {
      if (el && idx !== sourceIdx && el.scrollLeft !== scrollLeft) {
        el.scrollLeft = scrollLeft;
      }
    });
    requestAnimationFrame(() => {
      isSyncingScroll.current = false;
    });
  };

  // Day metrics classifier matching dashboard-v1.html line 13726
  const getDayMetrics = (e, d) => {
    const res = new Set();
    if (d > currentActiveDay) return res;

    if (isEmployeeTerminatedOnDay(e, d)) {
      res.add('TERMINATED');
      return res;
    }

    const isSun = sundays.includes(d);
    const rawDayVal = (e.days || {})[String(d)] !== undefined ? (e.days || {})[String(d)] : (e.days || {})[d];
    const code = String(rawDayVal || '').trim().toUpperCase();
    const rawDetail = (e.dayDetails && (e.dayDetails[String(d)] || e.dayDetails[d])) || null;

    if ((!code || code === '-') && (!rawDetail || (!rawDetail.inTime && !rawDetail.outTime))) {
      return res;
    }

    if (isSun || /^WO\b/.test(code) || code === 'SWO') return res;
    if (/^LEFT/.test(code)) return res;
    if (/^A\b|^\d{1,2}A\b|^DA\b|LOP/.test(code)) { res.add('ABSENT'); return res; }
    if (/MP|MISS/.test(code)) { res.add('MISSING'); return res; }
    if (/^H\b|^HMS/.test(code)) return res;

    const lateGrace = (rules && typeof rules.lateGraceMinutes === 'number') ? rules.lateGraceMinutes : 5;
    const earlyGrace = (rules && typeof rules.earlyGraceMinutes === 'number') ? rules.earlyGraceMinutes : 5;
    const waiveUnder = (rules && rules.waiveGraceUnderThreshold !== false);

    let lateM = 0;
    let earlyM = 0;
    let otM = 0;

    const deptName = (e.department || e.dept || e._deptName || '').trim();
    const deptOverride = (rules && rules.departmentShifts && deptName && rules.departmentShifts[deptName])
      ? rules.departmentShifts[deptName]
      : null;

    if (deptOverride && rawDetail && rawDetail.inTime) {
      const [ih, im] = rawDetail.inTime.split(':').map(Number);
      const [sh, sm] = (deptOverride.shiftStartTime || rules.shiftStartTime || '09:30').split(':').map(Number);
      if (!isNaN(ih) && !isNaN(im) && !isNaN(sh) && !isNaN(sm)) {
        lateM = Math.max(0, (ih * 60 + im) - (sh * 60 + sm));
      }
    } else if (rawDetail && typeof rawDetail.lateMin === 'number') {
      lateM = rawDetail.lateMin;
    } else {
      const m = code.match(/LT[^\d]*(\d+)/i) || (/\bLT\b|LATE/i.test(code) ? code.match(/(\d+)/) : null);
      if (m) lateM = parseInt(m[1], 10);
      else if (/\bLT\b|LATE/i.test(code)) lateM = 15;
    }

    if (deptOverride && rawDetail && rawDetail.outTime) {
      const [oh, om] = rawDetail.outTime.split(':').map(Number);
      const [eh, em] = (deptOverride.shiftEndTime || rules.shiftEndTime || '18:30').split(':').map(Number);
      if (!isNaN(oh) && !isNaN(om) && !isNaN(eh) && !isNaN(em)) {
        earlyM = Math.max(0, (eh * 60 + em) - (oh * 60 + om));
      }
    } else if (rawDetail && typeof rawDetail.earlyMin === 'number') {
      earlyM = rawDetail.earlyMin;
    } else {
      const m = code.match(/EG[^\d]*(\d+)/i) || (/\bEG\b|EARLY/i.test(code) ? code.match(/(\d+)/) : null);
      if (m) earlyM = parseInt(m[1], 10);
    }

    if (rawDetail && typeof rawDetail.otMin === 'number') {
      otM = rawDetail.otMin;
    }

    const isLateWaived = (lateM > 0 && lateM <= lateGrace && waiveUnder);
    const isEarlyWaived = (earlyM > 0 && earlyM <= earlyGrace && waiveUnder);

    res.add('PRESENT');
    if (lateM > 0 && !isLateWaived) res.add('LATE');
    if (earlyM > 0 && !isEarlyWaived) res.add('EARLY');
    if (otM > 0 || /OT/.test(code)) res.add('OT');
    if (isEmployeeNewJoiner(e, selectedMonthIdx, rules)) res.add('NEWLY');

    return res;
  };

  const getLiveDayCount = (emps, key, d) => {
    let count = 0;
    emps.forEach(e => {
      if (getDayMetrics(e, d).has(key)) count++;
    });
    return count;
  };

  const getDayEmployees = (emps, key, d) => {
    return emps.filter(e => getDayMetrics(e, d).has(key));
  };

  const getMtdEmployees = (emps, key) => {
    if (key === 'TOTAL') return emps;
    if (key === 'NEWLY') {
      return emps.filter(e => isEmployeeNewJoiner(e, selectedMonthIdx, rules));
    }
    if (key === 'OT') {
      return emps.filter(e => {
        if ((e.otMin > 0) || (e.otHours > 0) || (e.ot > 0)) return true;
        for (let d = 1; d <= currentActiveDay; d++) {
          if (getDayMetrics(e, d).has('OT')) return true;
        }
        return false;
      });
    }
    if (key === 'TERMINATED') {
      return emps.filter(e => {
        for (let d = 1; d <= currentActiveDay; d++) {
          if (getDayMetrics(e, d).has('TERMINATED')) return true;
        }
        return false;
      });
    }

    return emps.filter(e => {
      for (let d = 1; d <= currentActiveDay; d++) {
        if (getDayMetrics(e, d).has(key)) return true;
      }
      return false;
    });
  };

  const handleCellDrilldown = (emps, title, subtitle) => {
    openModal('drilldownModal', {
      title,
      subtitle: `${emps.length} Staff Records (${subtitle})`,
      employees: emps
    });
  };

  // Render a full 31-day matrix table for a facility / master
  const renderMusterTable = (scopeEmps, scopeTitle, scopeBadge, slotIndex, isMaster = false) => {
    const totHead = scopeEmps.length;
    const scopeHasData = scopeEmps.some(e =>
      Object.keys(e.days || {}).length > 0 || Object.keys(e.dayDetails || {}).length > 0
    );

    return (
      <div
        className="overflow-x-auto h-sync-scroll relative custom-scrollbar"
        ref={el => scrollerRefs.current[slotIndex] = el}
        onScroll={e => handleTableScroll(slotIndex, e)}
      >
        <table className="w-full text-center border-collapse table-fixed select-none" style={{ minWidth: '2420px' }}>
          {/* Header Row */}
          <thead className="bg-slate-100 dark:bg-[#151D2A] border-b border-slate-200 dark:border-white/10 shadow-xs">
            <tr className="h-11 min-h-[44px]">
              <th className="w-56 sticky left-0 z-30 bg-slate-100 dark:bg-[#151D2A] text-left px-3.5 py-2 font-sans font-extrabold text-slate-900 dark:text-white border-r border-b border-slate-200 dark:border-white/10 text-xs align-middle">
                <span className="truncate block tracking-tight uppercase">OPERATIONAL METRIC</span>
              </th>

              {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                const dayName = daysOfWeek[(d - 1) % 7];
                const isSun = sundays.includes(d);
                const isToday = d === currentActiveDay;
                const isFuture = d > currentActiveDay;

                let colClass = 'bg-slate-100/70 dark:bg-slate-800/50';
                let dayClass = 'text-slate-600 dark:text-slate-400 font-bold';
                let numClass = 'text-slate-900 dark:text-slate-100 font-bold text-[12px] font-mono leading-tight';

                if (isToday) {
                  colClass = 'bg-purple-100/90 dark:bg-purple-950/70 border-x-2 border-purple-500';
                  dayClass = 'text-purple-700 dark:text-purple-300 font-extrabold';
                  numClass = 'w-5 h-5 rounded-full bg-purple-600 text-white flex items-center justify-center shadow-xs font-black text-[11px] mx-auto';
                } else if (isFuture) {
                  colClass = 'bg-slate-50/80 dark:bg-black/25';
                  dayClass = 'text-slate-400 dark:text-slate-500 font-bold';
                  numClass = 'text-slate-400 dark:text-slate-500 font-bold text-[12px] font-mono leading-tight';
                } else if (isSun) {
                  colClass = 'bg-rose-50/80 dark:bg-rose-950/30';
                  dayClass = 'text-rose-600 dark:text-rose-400 font-bold';
                  numClass = 'text-rose-700 dark:text-rose-300 font-bold text-[12px] font-mono leading-tight';
                }

                return (
                  <th
                    key={d}
                    className={`w-16 px-1 py-1.5 font-sans border-r border-b border-slate-200 dark:border-white/10 ${colClass}`}
                  >
                    <div className="flex flex-col items-center justify-center gap-0.5">
                      <span className={`text-[9.5px] uppercase tracking-wider leading-tight ${dayClass}`}>
                        {dayName}
                      </span>
                      <span className={numClass}>
                        {d}
                      </span>
                    </div>
                  </th>
                );
              })}

              <th
                className="w-16 sticky right-14 z-20 bg-slate-100 dark:bg-[#151D2A] text-right px-2.5 py-2 font-sans font-extrabold text-slate-900 dark:text-white border-l border-b border-slate-200 dark:border-white/10 text-xs cursor-help align-middle"
                title="Month-to-Date total count"
              >
                MTD
              </th>
              <th
                className="w-14 sticky right-0 z-20 bg-slate-100 dark:bg-[#151D2A] text-right pr-3 py-2 font-sans font-bold text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10 text-xs cursor-help align-middle"
                title="Month-to-Date capacity %"
              >
                %
              </th>
            </tr>
          </thead>

          {/* Table Body */}
          <tbody className="divide-y divide-slate-100 dark:divide-white/5">
            {/* ROW 1: TOTAL EMPLOYEES */}
            <tr className="h-7 bg-slate-50/60 dark:bg-white/[0.03]">
              <td className="w-56 sticky left-0 z-10 bg-slate-50 dark:bg-[#111725] text-left px-3 font-sans text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-white/10 text-[11.5px] whitespace-nowrap">
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full shrink-0 bg-slate-500"></span>
                    <span className="font-black text-[12px] tracking-tight truncate">Total Employees</span>
                  </div>
                  {isMaster ? (
                    <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 font-mono text-slate-500 dark:text-slate-300 font-bold tracking-wide">
                      ALL
                    </span>
                  ) : (
                    <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 font-mono font-bold tracking-wide ring-1 ring-indigo-500/15">
                      {scopeBadge}
                    </span>
                  )}
                </div>
              </td>

              {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                const isFuture = d > currentActiveDay;
                const isToday = d === currentActiveDay;

                if (isFuture || !scopeHasData) {
                  return (
                    <td key={d} className="w-16 px-0.5 py-0.5 text-center bg-slate-50/20 dark:bg-black/5">
                      <span className="text-slate-300 dark:text-slate-700 font-mono text-[10.5px]">-</span>
                    </td>
                  );
                }

                const todayCls = isToday ? ' border-x-2 border-purple-300 dark:border-purple-800/80 bg-purple-100/70 dark:bg-purple-950/40' : ' bg-slate-100/70 dark:bg-white/[0.06]';

                return (
                  <td
                    key={d}
                    className={`w-16 px-0.5 py-0.5 text-center${todayCls} cursor-pointer`}
                    onClick={() => handleCellDrilldown(scopeEmps, `${scopeTitle} - Total Employees`, `Day ${d}`)}
                  >
                    <span className="inline-flex items-center justify-center min-w-[28px] h-[20px] px-1.5 rounded bg-white dark:bg-black/40 ring-1 ring-slate-300/60 dark:ring-white/15 text-slate-800 dark:text-slate-100 font-mono font-black text-[11.5px]">
                      {totHead}
                    </span>
                  </td>
                );
              })}

              <td
                className="w-16 sticky right-14 z-10 bg-slate-50 dark:bg-[#111725] text-right px-2 font-black text-slate-900 dark:text-white border-l border-slate-200 dark:border-white/10 text-[11px] font-mono cursor-pointer hover:bg-white dark:hover:bg-white/5"
                onClick={() => handleCellDrilldown(scopeEmps, `${scopeTitle} - Total Employees`, 'MTD')}
              >
                {totHead.toLocaleString()}
              </td>
              <td className="w-14 sticky right-0 z-10 bg-slate-50 dark:bg-[#111725] text-right pr-2.5 font-bold text-slate-500 text-[11px] font-mono">
                100%
              </td>
            </tr>

            {/* ROWS 2-9: OPERATIONAL METRICS */}
            {METRIC_TEMPLATES.map(m => {
              const mtdEmps = getMtdEmployees(scopeEmps, m.key);
              const mtdDistinct = mtdEmps.length;
              const mtdPct = ((mtdDistinct / (totHead || 1)) * 100).toFixed(1) + '%';

              return (
                <tr key={m.key} className="h-7 hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition">
                  <td className="w-56 sticky left-0 z-10 bg-white dark:bg-slate-900 text-left px-3 font-sans font-semibold text-slate-900 dark:text-slate-100 border-r border-slate-200 dark:border-white/10 text-[11.5px] whitespace-nowrap">
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${m.dotColor}`}></span>
                        <span className="font-bold text-[12px] tracking-tight truncate">{m.label}</span>
                      </div>
                      {isMaster ? (
                        <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-white/10 font-mono text-slate-500 dark:text-slate-300 font-bold tracking-wide">
                          ALL
                        </span>
                      ) : (
                        <span className="shrink-0 text-[9px] px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 font-mono font-bold tracking-wide ring-1 ring-indigo-500/15">
                          {scopeBadge}
                        </span>
                      )}
                    </div>
                  </td>

                  {Array.from({ length: totalDays }, (_, i) => i + 1).map(d => {
                    const isSun = sundays.includes(d);
                    const isToday = d === currentActiveDay;
                    const isFuture = d > currentActiveDay;

                    if (isFuture || !scopeHasData) {
                      return (
                        <td key={d} className="w-16 px-0.5 py-0.5 text-center bg-slate-50/20 dark:bg-black/5">
                          <span className="text-slate-300 dark:text-slate-700 font-mono text-[10.5px]">-</span>
                        </td>
                      );
                    }

                    const val = getLiveDayCount(scopeEmps, m.key, d);
                    const todayCellClass = isToday
                      ? ' bg-purple-100/70 dark:bg-purple-950/40 border-x-2 border-purple-300 dark:border-purple-800/80 font-black'
                      : '';

                    if (val === 0 && isSun) {
                      return (
                        <td key={d} className={`w-16 px-0.5 py-0.5 text-center${todayCellClass}`}>
                          <span className="text-slate-300 dark:text-slate-600 font-mono text-[10px]">OFF</span>
                        </td>
                      );
                    }

                    return (
                      <td
                        key={d}
                        className={`w-16 px-0.5 py-0.5 text-center cursor-pointer${todayCellClass}`}
                        onClick={() => handleCellDrilldown(getDayEmployees(scopeEmps, m.key, d), `${scopeTitle} - ${m.label}`, `Day ${d}`)}
                      >
                        <div
                          className={`inline-flex items-center justify-center min-w-[28px] h-[20px] px-1.5 rounded ${m.badgeBg} ${m.color} font-mono font-bold text-[11.5px]${isToday ? ' ring-1.5 ring-purple-500 shadow-xs' : ''}`}
                        >
                          {val}
                        </div>
                      </td>
                    );
                  })}

                  <td
                    className="w-16 sticky right-14 z-10 bg-white dark:bg-slate-900 text-right px-2 font-bold text-slate-900 dark:text-white border-l border-slate-200 dark:border-white/10 text-[11px] font-mono cursor-pointer hover:bg-slate-50 dark:hover:bg-white/5"
                    onClick={() => handleCellDrilldown(mtdEmps, `${scopeTitle} - ${m.label}`, 'MTD')}
                  >
                    {mtdDistinct}
                  </td>
                  <td className="w-14 sticky right-0 z-10 bg-white dark:bg-slate-900 text-right pr-2.5 font-bold text-slate-500 text-[11px] font-mono">
                    {mtdPct}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div id="module-executive" className="flex-1 min-h-0 w-full flex flex-col overflow-y-auto custom-scrollbar relative z-10">
      {/* ================= ON-SCREEN ABBREVIATION / CODE LEGEND & VIEW CONTROLS ================= */}
      <section className="shrink-0 px-3 md:px-6 pt-2 pb-1">
        <div className="rounded-xl bg-white/70 dark:bg-white/[0.04] ring-1 ring-slate-200/80 dark:ring-white/10 px-3 py-2 text-[10.5px] font-semibold text-slate-600 dark:text-slate-300">
          <div className="flex items-center justify-between flex-wrap gap-2">
            {/* Left: All codes & columns dropdown toggle */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                id="code-legend-toggle"
                onClick={() => setCodeLegendOpen(prev => !prev)}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-50/90 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 dark:hover:bg-indigo-900/50 ring-1 ring-indigo-500/20 font-bold text-xs transition cursor-pointer shadow-2xs"
              >
                <i className="fa-solid fa-table-list text-[10px]"></i>
                <span>All codes &amp; columns</span>
                <i className={`fa-solid fa-chevron-${codeLegendOpen ? 'up' : 'down'} text-[9px] transition-transform`}></i>
              </button>
            </div>

            {/* Right: Visibility Toggles for Month comparison & Top movers */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                id="btn-toggle-mom-view"
                onClick={toggleMom}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-100/90 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-white/10 font-bold text-xs transition cursor-pointer shadow-2xs"
                title="Toggle Month comparison card"
              >
                <i className="fa-solid fa-chart-line text-indigo-500 text-[10.5px]"></i>
                <span>Month comparison</span>
                <i className={`fa-solid fa-chevron-${isMomExpanded ? 'up' : 'down'} text-[9px]`}></i>
              </button>
              <button
                type="button"
                id="btn-toggle-top-movers"
                onClick={toggleTopMovers}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-100/90 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 ring-1 ring-slate-200 dark:ring-white/10 font-bold text-xs transition cursor-pointer shadow-2xs"
                title="Toggle Top movers card"
              >
                <i className="fa-solid fa-bolt text-rose-500 text-[10.5px]"></i>
                <span>Top movers</span>
                <i className={`fa-solid fa-chevron-${isTopMoversExpanded ? 'up' : 'down'} text-[9px]`}></i>
              </button>
            </div>
          </div>

          {/* Full Code Legend Panel (Hidden by default) */}
          {codeLegendOpen && (
            <div
              id="code-legend-full"
              className="mt-2 pt-2 border-t border-slate-100 dark:border-white/10 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-3 gap-y-1 normal-case font-medium text-slate-500 dark:text-slate-400"
            >
              <span>P / blank = Present</span>
              <span>LT = Late (mins)</span>
              <span>EG = Early Goer (mins)</span>
              <span>WO = Weekly Off</span>
              <span>H = Holiday</span>
              <span>A = Absent</span>
              <span>MP = Missing Punch</span>
              <span>NJ = New Joiner</span>
              <span>DA = Day Absent</span>
              <span>HMS = Half / Medical (paid)</span>
              <span>LEFT = Left / Resigned</span>
              <span>FILD = Field Visit</span>
              <span>FLEX = Flexi Duty</span>
              <span>LOP = Loss of Pay</span>
              <span>TPD = Total Present Days</span>
              <span>SE = Short Leave</span>
              <span>LAT CUT = Late-cut Days</span>
              <span>OT = Overtime (staff with OT)</span>
              <span>TOT = Total Paid Days</span>
              <span>MTD = Month-to-Date</span>
            </div>
          )}
        </div>
      </section>

      {/* ================= MONTH COMPARISON CARD (HIDDEN BY DEFAULT) ================= */}
      {isMomExpanded && (
        <section id="exec-mom-trend" className="shrink-0 px-3 md:px-6 pt-1 transition-all duration-300">
          <div className="rounded-xl bg-gradient-to-r from-indigo-50/80 via-white to-emerald-50/60 dark:from-indigo-950/20 dark:via-slate-900 dark:to-emerald-950/20 ring-1 ring-slate-200/80 dark:ring-white/10 p-3 shadow-2xs">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-2 select-none">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white flex items-center justify-center text-[10px]">
                  <i className="fa-solid fa-chart-line"></i>
                </span>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  Month comparison
                </h3>
                <span className="text-[10px] font-mono text-slate-500 font-bold px-2 py-0.5 rounded bg-white/70 dark:bg-white/10 ring-1 ring-slate-200/60">
                  {curMonth.name} vs {prevMonth.name}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowMomMatrix(prev => !prev)}
                  className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-white/80 dark:bg-white/10 text-slate-700 dark:text-slate-200 ring-1 ring-slate-200/80 dark:ring-white/10 hover:ring-indigo-400 transition flex items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <i className="fa-solid fa-layer-group text-[9px] text-indigo-500"></i>
                  <span>Facility Velocity Matrix</span>
                </button>
                <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-mono">
                  Rolling Comparison
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-3 rounded-xl bg-white/80 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Present Rate</span>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-lg font-black font-mono text-emerald-600">86.1%</span>
                  <span className="text-[10.5px] font-bold text-emerald-600">+2.4%</span>
                </div>
                <span className="text-[10px] text-slate-400">vs {prevMonth.short} (83.7%)</span>
              </div>
              <div className="p-3 rounded-xl bg-white/80 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Punctuality</span>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-lg font-black font-mono text-indigo-600">67.5%</span>
                  <span className="text-[10.5px] font-bold text-rose-600">-1.2%</span>
                </div>
                <span className="text-[10px] text-slate-400">vs {prevMonth.short} (68.7%)</span>
              </div>
              <div className="p-3 rounded-xl bg-white/80 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Absence Rate</span>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-lg font-black font-mono text-rose-600">5.4%</span>
                  <span className="text-[10.5px] font-bold text-emerald-600">-0.8%</span>
                </div>
                <span className="text-[10px] text-slate-400">vs {prevMonth.short} (6.2%)</span>
              </div>
              <div className="p-3 rounded-xl bg-white/80 dark:bg-white/5 border border-slate-200/70 dark:border-white/10">
                <span className="text-[10px] font-bold text-slate-400 uppercase">Missing Punches</span>
                <div className="flex items-baseline gap-1.5 mt-0.5">
                  <span className="text-lg font-black font-mono text-indigo-600">0.0%</span>
                  <span className="text-[10.5px] font-bold text-emerald-600">0.0%</span>
                </div>
                <span className="text-[10px] text-slate-400">vs {prevMonth.short} (0.0%)</span>
              </div>
            </div>

            {showMomMatrix && (
              <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-white/10 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100/70 dark:bg-black/20 text-[10px] uppercase font-bold text-slate-400">
                    <tr>
                      <th className="p-2">Facility / Branch</th>
                      <th className="p-2 text-center">Active Roster</th>
                      <th className="p-2 text-center">Present % ({curMonth.short})</th>
                      <th className="p-2 text-center">Present % ({prevMonth.short})</th>
                      <th className="p-2 text-center">Delta Velocity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                    {facilities.map(fac => (
                      <tr key={fac.code}>
                        <td className="p-2 font-bold text-slate-800 dark:text-slate-200">{fac.name}</td>
                        <td className="p-2 text-center font-mono">{fac.staff}</td>
                        <td className="p-2 text-center font-mono font-bold text-emerald-600">88.4%</td>
                        <td className="p-2 text-center font-mono text-slate-500">86.1%</td>
                        <td className="p-2 text-center font-mono font-bold text-emerald-600">+2.3%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* ================= TOP MOVERS · MTD (HIDDEN BY DEFAULT) ================= */}
      {isTopMoversExpanded && (
        <section id="exec-top-movers" className="shrink-0 px-3 md:px-6 pt-1 transition-all duration-300">
          <div className="rounded-xl bg-white/70 dark:bg-white/[0.04] ring-1 ring-slate-200/80 dark:ring-white/10 p-3">
            <div className="flex items-center gap-2 mb-2 select-none">
              <span className="w-2 h-2 rounded-full bg-rose-500 live-dot"></span>
              <h2 className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-700 dark:text-slate-200">
                Top Movers &middot; Month-to-Date
              </h2>
              <button
                type="button"
                onClick={toggleTopMovers}
                className="text-slate-400 hover:text-slate-700 ml-auto cursor-pointer"
                title="Hide Top Movers"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-800/30">
                <span className="text-[11px] font-extrabold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5 mb-1.5">
                  <i className="fa-solid fa-award text-emerald-600"></i>
                  Most Punctual (0 Lates)
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">Top ranked staff with zero lates</span>
              </div>
              <div className="p-3 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/30">
                <span className="text-[11px] font-extrabold text-amber-800 dark:text-amber-300 flex items-center gap-1.5 mb-1.5">
                  <i className="fa-solid fa-clock text-amber-600"></i>
                  Late Arrivals (Ranked)
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">Staff with repeated late arrivals</span>
              </div>
              <div className="p-3 rounded-xl bg-rose-50/50 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-800/30">
                <span className="text-[11px] font-extrabold text-rose-800 dark:text-rose-300 flex items-center gap-1.5 mb-1.5">
                  <i className="fa-solid fa-circle-xmark text-rose-600"></i>
                  Highest Absents
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">Staff with highest unplanned absence</span>
              </div>
              <div className="p-3 rounded-xl bg-orange-50/50 dark:bg-orange-950/20 border border-orange-200/70 dark:border-orange-800/30">
                <span className="text-[11px] font-extrabold text-orange-800 dark:text-orange-300 flex items-center gap-1.5 mb-1.5">
                  <i className="fa-solid fa-person-walking-arrow-right text-orange-600"></i>
                  Early Goers
                </span>
                <span className="text-xs text-slate-600 dark:text-slate-300">Staff departing before shift end</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ================= SUB-VIEW 3B: SCROLLABLE ALL LOCATIONS CONSECUTIVE ================= */}
      <main id="view-exec-opt2" className="flex-1 p-3 md:px-6 flex flex-col gap-3.5 max-w-[100vw] pb-20">
        {/* 1. MASTER ENTERPRISE CONSOLIDATED SECTION */}
        <section className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-white/10 shadow-xs flex flex-col shrink-0 overflow-hidden">
          <div className="sticky top-0 z-20 px-4 py-1.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-gradient-to-r from-indigo-50/95 via-white/95 to-white/95 dark:from-[#181D2E]/95 dark:to-slate-900/95 backdrop-blur-md rounded-t-xl">
            <div className="flex items-center space-x-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 ring-2 ring-indigo-500/20"></span>
              <h2 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                MASTER ENTERPRISE CONSOLIDATED
              </h2>
              <span
                id="l-master-sum"
                className="text-[10px] px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold font-mono"
              >
                {facilities.length} {facilities.length === 1 ? 'FACILITY' : 'FACILITIES'} &bull; {totalStaff} STAFF
              </span>
            </div>
          </div>

          {renderMusterTable(allRosterEmployees, 'Master Enterprise Consolidated', 'ALL', 0, true)}
        </section>

        {/* 2. CONSECUTIVE FACILITY SECTIONS */}
        {facilities.map((fac, idx) => (
          <section
            key={fac.code}
            id={`section-exec-l${fac.slot}`}
            className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/90 dark:border-white/10 shadow-xs flex flex-col shrink-0 overflow-hidden"
          >
            <div className="sticky top-0 z-20 px-4 py-1.5 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50/95 dark:bg-[#151D2A]/95 backdrop-blur-md rounded-t-xl">
              <div className="flex items-center space-x-2.5">
                <h2 className="text-xs font-bold text-slate-900 dark:text-white">
                  {fac.name}
                </h2>
                <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 font-bold">
                  {fac.badge}
                </span>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Staff: {fac.staff}
              </span>
            </div>

            {renderMusterTable(fac.employees, fac.name, fac.code, idx + 1, false)}
          </section>
        ))}
      </main>
    </div>
  );
}
