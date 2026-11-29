// Drilldown Inspection Modal for Day-wise & MTD Employee Count Drill-down
// Clean Red & White theme, sticky header/footer, category-aware table columns, and body scroll lock.

import React, { useState, useMemo, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

function getStatusBadgeClass(code) {
  const c = String(code || '').toUpperCase().trim();
  if (!c || c === '-') return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  if (c === 'P') return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/50';
  if (c.startsWith('LT')) return 'bg-yellow-100 text-yellow-800 border-yellow-300 dark:bg-yellow-950/50 dark:text-yellow-300 dark:border-yellow-700/50';
  if (c.startsWith('EG')) return 'bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-700/50';
  if (c === 'HD' || c === 'SE') return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/50';
  if (c === 'A' || c === 'LOP') return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/50';
  if (c === 'MP') return 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/50';
  if (/^(PL|CL|SL|EL|L|LEAVE|HDL)\b/.test(c)) return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/50';
  if (c === 'H') return 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800/50';
  return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

export default function DrilldownModal() {
  const { activeModal, closeModal, openModal } = useModal();
  const { allRosterEmployees, currentActiveDay, currentOrgKey } = useOrgStore();
  const [filterText, setFilterText] = useState('');

  const isOpen = activeModal?.id === 'drilldownModal';
  const payload = activeModal?.payload || {};
  const {
    title = 'Staff Drilldown',
    subtitle,
    status,
    label,
    orgName,
    branchName,
    categoryKey,
    categoryLabel,
    dayNum,
    dateLabel,
    weekday,
    isMtd
  } = payload;

  const activeCategory = String(categoryKey || status || 'ALL').toUpperCase();
  const targetDay = dayNum != null ? String(dayNum) : (isMtd ? null : String(currentActiveDay));

  // Lock background scroll while modal is open & reset search on open
  useEffect(() => {
    if (!isOpen) return;
    setFilterText('');
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, activeModal?.payload]);

  // Use exact passed employees from the clicked count, or fall back to OrgStore filter by status
  const employees = useMemo(() => {
    if (!isOpen) return [];
    if (Array.isArray(payload.employees)) {
      return payload.employees;
    }

    if (!status || status === 'ALL') {
      return allRosterEmployees;
    }

    const d = String(currentActiveDay);
    return allRosterEmployees.filter((emp) => {
      const code = emp.days && emp.days[d] ? String(emp.days[d]).toUpperCase().trim() : '';
      switch (status) {
        case 'PRESENT':
          return code === 'P' || code.startsWith('LT') || code.startsWith('EG') || code === 'NJ' || code === 'FLEX' || code === 'HD';
        case 'LATE':
          return code.startsWith('LT') || (emp.late && emp.late > 0);
        case 'ABSENT':
          return code === 'A' || code === 'LOP' || (emp.ab && emp.ab > 0);
        case 'MISSING':
          return code === 'MP' || (emp.missing && emp.missing > 0);
        case 'EARLY':
          return code.startsWith('EG') || (emp.se && emp.se > 0);
        case 'HALF_DAY':
          return code === 'HD' || code === 'SE' || code === 'HDL';
        case 'LEAVE':
          return /^(PL|CL|SL|EL|L|LEAVE|HDL)\b/.test(code);
        case 'NEWLY':
          return Boolean(emp.newJoiner);
        case 'OT':
          return (emp.ot && emp.ot > 0) || (emp.otMin && emp.otMin > 0);
        case 'TERMINATED':
          return Boolean(emp.terminated);
        default:
          return true;
      }
    });
  }, [isOpen, payload.employees, status, allRosterEmployees, currentActiveDay]);

  const filtered = useMemo(() => {
    const t = filterText.trim().toLowerCase();
    if (!t) return employees;
    return employees.filter((e) => (
      (e.name && e.name.toLowerCase().includes(t)) ||
      (e.punc && String(e.punc).toLowerCase().includes(t)) ||
      (e.enroll && String(e.enroll).toLowerCase().includes(t)) ||
      (e.desig && e.desig.toLowerCase().includes(t)) ||
      (e.loc && e.loc.toLowerCase().includes(t)) ||
      ((e._deptName || e.dept || e.department || '').toLowerCase().includes(t))
    ));
  }, [employees, filterText]);

  if (!isOpen) return null;

  const resolvedOrg = orgName || (currentOrgKey === 'yashhonda' ? 'Yash Honda' : currentOrgKey || 'Yash Honda');
  const resolvedBranch = branchName || 'All Branches';
  const resolvedCategory = categoryLabel || label || title;
  const resolvedDate = dateLabel
    ? (weekday ? `${dateLabel} (${weekday})` : dateLabel)
    : (targetDay ? `Day ${targetDay}` : 'Month-to-Date');

  // Show only columns relevant to the selected category & day
  const isDayScoped = Boolean(targetDay);
  const showPunchCols = isDayScoped && !['ABSENT', 'LEAVE', 'TERMINATED'].includes(activeCategory);
  const showLateCol = isDayScoped && activeCategory === 'LATE';
  const showEarlyCol = isDayScoped && activeCategory === 'EARLY';
  const showMtdCountCol = employees.some((e) => e._incidentCount !== undefined);

  return (
    <div
      id="drilldown-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-3 sm:p-4 select-none"
      onClick={closeModal}
    >
      <div
        className="relative w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-red-200 dark:border-red-900/50 overflow-hidden flex flex-col max-h-[88vh] animate-popover"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-white dark:bg-slate-900 border-b border-red-100 dark:border-white/10 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
              <i className="fa-solid fa-users-viewfinder text-sm"></i>
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                  {resolvedCategory}
                </h3>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-extrabold font-mono bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800/60">
                  {employees.length} {employees.length === 1 ? 'Employee' : 'Employees'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-1">
                <span><strong className="text-slate-700 dark:text-slate-200">{resolvedOrg}</strong> &bull; {resolvedBranch}</span>
                <span>&bull;</span>
                <span className="font-mono font-semibold text-red-700 dark:text-red-400">{resolvedDate}</span>
                {subtitle && !dateLabel && (
                  <>
                    <span>&bull;</span>
                    <span>{subtitle}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={closeModal}
            className="w-8 h-8 rounded-xl hover:bg-red-50 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-white transition cursor-pointer shrink-0"
            title="Close"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Sticky Search Bar */}
        <div className="px-4 sm:px-5 py-2.5 bg-red-50/40 dark:bg-white/[0.02] border-b border-red-100/80 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="relative flex-1 min-w-[200px]">
            <i className="fa-solid fa-magnifying-glass text-[11px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="text"
              placeholder="Search by name, enroll ID, department, designation, branch..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-red-500 focus:border-red-400"
            />
          </div>
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText('')}
              className="text-[11px] font-semibold text-red-600 hover:text-red-700 px-2 py-1 rounded-lg hover:bg-red-50 cursor-pointer"
            >
              Clear Filter
            </button>
          )}
        </div>

        {/* Vertically Scrollable Compact Employee Table */}
        <div className="flex-1 overflow-y-auto overflow-x-auto custom-scrollbar">
          {filtered.length === 0 ? (
            <div className="py-12 px-4 text-center">
              <div className="w-10 h-10 rounded-full bg-red-50 text-red-500 flex items-center justify-center mx-auto mb-2">
                <i className="fa-solid fa-user-slash text-sm"></i>
              </div>
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                {employees.length === 0 ? `No employees found for ${resolvedCategory} on ${resolvedDate}.` : 'No matching employees for your search.'}
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-white/10 text-[10px] uppercase tracking-wider font-extrabold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 pl-4 pr-2 w-12">#</th>
                  <th className="py-2.5 px-2">Employee</th>
                  <th className="py-2.5 px-2">Enroll ID</th>
                  <th className="py-2.5 px-2 hidden sm:table-cell">Department</th>
                  <th className="py-2.5 px-2 hidden md:table-cell">Branch</th>
                  {isDayScoped && <th className="py-2.5 px-2 text-center">Status</th>}
                  {showPunchCols && (
                    <>
                      <th className="py-2.5 px-2 text-center font-mono">Punch In</th>
                      <th className="py-2.5 px-2 text-center font-mono">Punch Out</th>
                      <th className="py-2.5 px-2 text-center font-mono">Hours</th>
                    </>
                  )}
                  {showLateCol && <th className="py-2.5 px-2 text-center font-mono">Late</th>}
                  {showEarlyCol && <th className="py-2.5 px-2 text-center font-mono">Early</th>}
                  {showMtdCountCol && <th className="py-2.5 pr-4 pl-2 text-right font-mono">MTD Hits</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {filtered.map((emp, idx) => {
                  const enrollId = emp.punc || emp.enroll || emp.sl || idx + 1;
                  const deptName = emp._deptName || emp.deptName || emp.dept || emp.department || 'Staff';
                  const branch = emp.loc || emp.location || 'HQ';
                  const dayCode = targetDay && emp.days ? (emp.days[targetDay] || emp.days[Number(targetDay)] || '') : '';
                  const detail = targetDay && emp.dayDetails ? (emp.dayDetails[targetDay] || emp.dayDetails[Number(targetDay)] || null) : null;
                  const inTime = detail?.inTime || '--';
                  const outTime = detail?.outTime || '--';
                  const workHours = detail?.duration || detail?.totDuration || '--';
                  const lateMin = detail?.lateMin ?? (String(dayCode).match(/LT[^\d]*(\d+)/i)?.[1] || null);
                  const earlyMin = detail?.earlyMin ?? (String(dayCode).match(/EG[^\d]*(\d+)/i)?.[1] || null);

                  return (
                    <tr
                      key={emp.empKey || emp.id || `${enrollId}-${idx}`}
                      onClick={() => {
                        closeModal();
                        openModal('staffOverrideEditModal', { employee: emp });
                      }}
                      className="hover:bg-red-50/50 dark:hover:bg-red-950/20 transition cursor-pointer"
                    >
                      <td className="py-2 pl-4 pr-2 font-mono text-[11px] text-slate-400">{idx + 1}</td>
                      <td className="py-2 px-2">
                        <div className="font-bold text-slate-900 dark:text-white leading-tight">{emp.name}</div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                          {emp.desig || 'Staff'}
                          <span className="sm:hidden"> &bull; {deptName} &bull; {branch}</span>
                        </div>
                      </td>
                      <td className="py-2 px-2 font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        #{enrollId}
                      </td>
                      <td className="py-2 px-2 hidden sm:table-cell text-slate-700 dark:text-slate-300">
                        {deptName}
                      </td>
                      <td className="py-2 px-2 hidden md:table-cell text-slate-600 dark:text-slate-400">
                        {branch}
                      </td>
                      {isDayScoped && (
                        <td className="py-2 px-2 text-center">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10.5px] font-extrabold font-mono ${getStatusBadgeClass(dayCode)}`}>
                            {dayCode || '--'}
                          </span>
                        </td>
                      )}
                      {showPunchCols && (
                        <>
                          <td className="py-2 px-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-200">
                            {inTime}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-[11px] text-slate-700 dark:text-slate-200">
                            {outTime}
                          </td>
                          <td className="py-2 px-2 text-center font-mono text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                            {workHours}
                          </td>
                        </>
                      )}
                      {showLateCol && (
                        <td className="py-2 px-2 text-center font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
                          {lateMin ? `${lateMin}m` : '--'}
                        </td>
                      )}
                      {showEarlyCol && (
                        <td className="py-2 px-2 text-center font-mono text-[11px] font-bold text-orange-700 dark:text-orange-300">
                          {earlyMin ? `${earlyMin}m` : '--'}
                        </td>
                      )}
                      {showMtdCountCol && (
                        <td className="py-2 pr-4 pl-2 text-right font-mono font-bold text-red-700 dark:text-red-300">
                          {emp._incidentCount} MTD
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-white/10 flex items-center justify-between gap-2 shrink-0 text-[11px]">
          <div className="text-slate-600 dark:text-slate-300 font-medium">
            Showing <strong className="font-mono text-slate-900 dark:text-white">{filtered.length}</strong> of{' '}
            <strong className="font-mono text-red-700 dark:text-red-400">{employees.length}</strong> {resolvedCategory} records
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="yh-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
