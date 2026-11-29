// Full 31-Day Department Sheet Matrix matching dashboard-v1.html lines 2524-2710 and 11907-12290

import React, { useState, useMemo, useRef } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useModal } from '../context/ModalContext';
import { useAuth } from '../context/AuthContext';
import { MONTHS, CURRENT_YEAR, ACTIVE_MONTH_IDX, YASH_DEPT_MATRIX_REQUESTS_KEY } from '../utils/constants';
import {
  getCalendarDaysInfo,
  isCellLockedForEdit,
  getEmployeeKey,
  getIstCurrentDate,
  isFutureDate,
  isPreJoiningDate,
  resolveCellAttendanceStatus
} from '../utils/dateHelpers';
import { exportDepartmentMatrixToExcel } from '../utils/excelService';

export default function MusterMatrixPage() {
  const {
    activeDepartments,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey,
    currentOrgConfig,
    regularizations,
    updateCellPunch,
    toggleDepartment,
    switchMonth
  } = useOrgStore();

  const { openModal, toast } = useModal();
  const { currentUser, hasRbacPermission } = useAuth();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);
  const canInlineEdit = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'monthMatrix_inlineEdit') : false);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDeptFilter, setSelectedDeptFilter] = useState('ALL');
  const [hidePStatus, setHidePStatus] = useState(true);
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [editingCell, setEditingCell] = useState(null); // { empKey, day, empName, dayDetail, currentVal }
  const [customLateMins, setCustomLateMins] = useState('');
  const [highlightedEmpId, setHighlightedEmpId] = useState(null);

  // Compute live pending governance requests count from PostgreSQL regularizations
  const pendingRequestsCount = useMemo(() => {
    return (Array.isArray(regularizations) ? regularizations : [])
      .filter(r => String(r.status || '').toLowerCase() === 'pending')
      .length;
  }, [regularizations]);

  const tableContainerRef = useRef(null);

  // Listen for Find Employee -> Jump to Employee / Today events
  React.useEffect(() => {
    const handleJump = (e) => {
      const { empKey, punc, jumpToToday } = e.detail || {};
      const targetId = String(punc || empKey || '').trim();
      if (!targetId) return;

      // Ensure department containing employee is expanded & filters don't hide them
      const ownerDept = activeDepartments.find((d) =>
        (d.employees || []).some(
          (emp) => String(emp.punc || '') === targetId || String(emp.empKey || emp.id || '') === targetId
        )
      );
      if (ownerDept && ownerDept.collapsed) {
        toggleDepartment(ownerDept.id);
      }
      if (selectedDeptFilter !== 'ALL' && ownerDept && selectedDeptFilter !== ownerDept.id && selectedDeptFilter !== ownerDept.name) {
        setSelectedDeptFilter('ALL');
      }
      if (exceptionsOnly) {
        setExceptionsOnly(false);
      }
      if (searchTerm) {
        setSearchTerm('');
      }

      setHighlightedEmpId(targetId);
      setTimeout(() => {
        const rowEl = document.querySelector(`[data-emp-row="${CSS.escape(targetId)}"]`);
        if (rowEl && typeof rowEl.scrollIntoView === 'function') {
          rowEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (jumpToToday && tableContainerRef.current) {
          const todayTh = document.getElementById('muster-today-col-header');
          if (todayTh) {
            const container = tableContainerRef.current;
            const stickyOffset = window.innerWidth >= 768 ? 525 : 120;
            const targetLeft = Math.max(0, todayTh.offsetLeft - stickyOffset);
            container.scrollTo({ left: targetLeft, behavior: 'smooth' });
          }
        }
      }, 80);

      setTimeout(() => {
        setHighlightedEmpId((prev) => (prev === targetId ? null : prev));
      }, 2800);
    };

    window.addEventListener('yash:jump-to-employee', handleJump);
    return () => window.removeEventListener('yash:jump-to-employee', handleJump);
  }, [activeDepartments, toggleDepartment, selectedDeptFilter, exceptionsOnly, searchTerm]);

  const istToday = useMemo(() => getIstCurrentDate(), []);

  const yearToUse = Number(selectedYear || istToday.year || CURRENT_YEAR);
  const isLeap = (yearToUse % 4 === 0 && (yearToUse % 100 !== 0 || yearToUse % 400 === 0));
  const monthObj = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', days: 30 };
  const totalDays = (selectedMonthIdx === 1) ? (isLeap ? 29 : 28) : (monthObj.days || 31);
  const curMonth = { ...monthObj, year: yearToUse, days: totalDays };

  const { daysOfWeek, sundays } = useMemo(
    () => getCalendarDaysInfo(selectedMonthIdx, yearToUse),
    [selectedMonthIdx, yearToUse]
  );

  // Compute live telemetry stats across roster
  const stats = useMemo(() => {
    let total = 0;
    let present = 0;
    let late = 0;
    let absent = 0;
    let missing = 0;
    let early = 0;
    let newly = 0;
    let ot = 0;
    let terminated = 0;
    let exceptionStaffCount = 0;

    activeDepartments.forEach(dept => {
      (dept.employees || []).forEach(emp => {
        total++;
        if (emp.newJoiner) newly++;
        if (emp.ot && emp.ot > 0) ot++;
        if (emp.terminated) terminated++;

        // Day specific status
        const dCode = (emp.days && emp.days[String(currentActiveDay)]) || '';
        const c = dCode.toUpperCase().trim();
        if (c === 'P' || c.startsWith('LT') || c.startsWith('EG') || c === 'NJ' || c === 'FLEX') present++;
        if (c.startsWith('LT')) late++;
        if (c === 'A' || c === 'LOP') absent++;
        if (c === 'MP') missing++;
        if (c.startsWith('EG')) early++;

        const isDayException = c.startsWith('LT') || c === 'A' || c === 'LOP' || c === 'MP' || c.startsWith('EG') || c === 'HD';
        if (isDayException) exceptionStaffCount++;
      });
    });

    return { total, present, late, absent, missing, early, newly, ot, terminated, exceptionStaffCount };
  }, [activeDepartments, currentActiveDay]);

  // Filter departments based on search, dept dropdown, and exceptions-only
  const filteredDepartments = useMemo(() => {
    return activeDepartments.map(dept => {
      if (selectedDeptFilter !== 'ALL' && dept.id !== selectedDeptFilter && dept.name !== selectedDeptFilter) {
        return null;
      }
      const employees = (dept.employees || []).filter(e => {
        if (exceptionsOnly) {
          const dCode = (e.days && e.days[String(currentActiveDay)]) || '';
          const c = dCode.toUpperCase().trim();
          const hasEx = c.startsWith('LT') || c === 'A' || c === 'LOP' || c === 'MP' || c.startsWith('EG') || c === 'HD';
          if (!hasEx) return false;
        }
        if (!searchTerm) return true;
        const term = searchTerm.toLowerCase();
        return (
          (e.name && e.name.toLowerCase().includes(term)) ||
          (e.punc && String(e.punc).includes(term)) ||
          (e.desig && e.desig.toLowerCase().includes(term)) ||
          (e.loc && e.loc.toLowerCase().includes(term))
        );
      });
      return { ...dept, employees };
    }).filter(Boolean);
  }, [activeDepartments, searchTerm, selectedDeptFilter, exceptionsOnly, currentActiveDay]);

  const totalFilteredEmployees = useMemo(
    () => filteredDepartments.reduce((sum, d) => sum + (d.employees || []).length, 0),
    [filteredDepartments]
  );

  const handleCellClick = (emp, dayNum) => {
    if (isFutureDate(yearToUse, selectedMonthIdx, dayNum)) {
      toast('Cannot edit attendance for future dates.', 'info');
      return;
    }

    if (!canInlineEdit) {
      toast('Read-Only: Your role does not have permission for direct muster editing.', 'info');
      return;
    }

    const isLocked = isCellLockedForEdit(emp, curMonth.year, selectedMonthIdx, dayNum);
    if (isLocked) {
      toast('14-Day Lock: Historical attendance cells older than 14 days are protected.', 'info');
      return;
    }

    const empKey = getEmployeeKey(emp);
    const rawVal = (emp.days && emp.days[String(dayNum)]) != null ? String(emp.days[String(dayNum)]).trim() : '';
    const currentVal = rawVal || 'P';
    const dayDetail = (emp.dayDetails && (emp.dayDetails[String(dayNum)] || emp.dayDetails[dayNum])) || null;

    // Detect if existing punch is late minutes like LT-15, LT 20
    let existingLate = '';
    const lateMatch = currentVal.match(/LT[-:\s]?(\d+)/i);
    if (lateMatch) {
      existingLate = lateMatch[1];
    }

    setEditingCell({ empKey, day: dayNum, empName: emp.name, dayDetail, currentVal, rawVal });
    setCustomLateMins(existingLate || '');
  };

  const applyStatusCode = (code) => {
    if (!editingCell) return;
    updateCellPunch(editingCell.empKey, editingCell.day, code);
    toast(`Updated Day ${editingCell.day} to "${code}" for ${editingCell.empName}`, 'success');
    setEditingCell(null);
  };

  const handleSetLate = (minsToUse) => {
    if (!editingCell) return;
    const mins = minsToUse !== undefined ? minsToUse : (customLateMins || '15');
    const cleanMins = String(mins).replace(/[^0-9]/g, '');
    const finalCode = cleanMins ? `LT-${cleanMins}` : 'LT';
    applyStatusCode(finalCode);
  };

  const handleClearStatus = () => {
    if (!editingCell) return;
    updateCellPunch(editingCell.empKey, editingCell.day, '');
    toast(`Cleared attendance status for Day ${editingCell.day}`, 'info');
    setEditingCell(null);
  };

  const jumpToToday = () => {
    if (selectedMonthIdx !== istToday.monthIdx || (selectedYear && Number(selectedYear) !== istToday.year)) {
      switchMonth(istToday.monthIdx, istToday.year);
    }
    if (tableContainerRef.current) {
      const colWidth = 54;
      const scrollPos = Math.max(0, (istToday.day - 2) * colWidth);
      tableContainerRef.current.scrollTo({ left: scrollPos, behavior: 'smooth' });
      toast(`Jumped to Day ${istToday.day} (${(MONTHS[istToday.monthIdx] && MONTHS[istToday.monthIdx].short) || 'Nov'})`, 'info');
    }
  };

  const toggleAllDepts = (expand) => {
    activeDepartments.forEach(d => {
      if (d.collapsed === expand) {
        toggleDepartment(d.id);
      }
    });
    toast(expand ? 'Expanded all departments' : 'Collapsed all departments', 'info');
  };

  const getStatusBg = (code) => {
    const c = String(code || '').toUpperCase().trim();
    if (!c || c === '-') return 'text-slate-300 dark:text-slate-700 bg-white dark:bg-slate-900 border-transparent';
    if (c === 'P') {
      return 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 font-bold border-transparent';
    }
    if (c.startsWith('LT')) return 'bg-[#fef9e7] dark:bg-amber-950/40 text-[#b45309] dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/40 font-bold';
    if (c.startsWith('EG')) return 'bg-[#fff7ed] dark:bg-orange-950/40 text-[#c2410c] dark:text-orange-300 border border-orange-200/70 dark:border-orange-800/40 font-bold';
    if (c === 'HD' || c === 'SE') return 'bg-[#eff6ff] dark:bg-blue-950/40 text-[#1d4ed8] dark:text-blue-300 border border-blue-200/60 font-bold';
    if (c === 'H') return 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 border border-teal-200/70 dark:border-teal-800/40 font-bold';
    if (c === 'WO' || c === 'SWO') return 'bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800/40 font-bold';
    if (c === 'A' || c === 'LOP') return 'bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/40 font-black';
    if (c === 'MP') return 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/40 font-bold';
    if (c === 'PL' || c === 'CL' || c === 'SL' || c === 'EL' || c === 'L' || c === 'LEAVE') {
      return 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200/70 dark:border-purple-800/40 font-bold';
    }
    if (c === 'HDL') {
      return 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border border-violet-200/70 dark:border-violet-800/40 font-bold';
    }
    return 'bg-slate-100 dark:bg-white/10 text-slate-800 dark:text-slate-200 border border-slate-200/60 dark:border-white/10 font-bold';
  };

  const formatCellHoverTitle = ({ emp, day, isPreDoj, isFuture, isCellBlank, rawPunch, displayStatus, dayDetail, isLocked }) => {
    if (isPreDoj) {
      return `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}) (Pre-Joining Date — Joined ${emp.doj})`;
    }
    if (isFuture) {
      return `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}): Future Date`;
    }
    const statusText = isCellBlank
      ? (hidePStatus && rawPunch.toUpperCase() === 'P' ? 'Present (P hidden)' : 'No attendance marked')
      : displayStatus;
    let title = `${emp.name} • Day ${day} (${day} ${curMonth.short} ${yearToUse}) • Status: ${statusText}`;
    if (dayDetail && (dayDetail.inTime || dayDetail.outTime || dayDetail.duration || dayDetail.totDuration)) {
      const inVal = dayDetail.inTime || '--';
      const outVal = dayDetail.outTime || '--';
      const durVal = dayDetail.duration || dayDetail.totDuration || '';
      title += ` | In: ${inVal} | Out: ${outVal}`;
      if (durVal) title += ` | Duration: ${durVal}`;
      if (dayDetail.shiftInfo?.name) title += ` | Shift: ${dayDetail.shiftInfo.name}`;
    }
    if (isLocked) title += ' (Protected by 14-day lock)';
    else if (!canInlineEdit) title += ' (Read-only)';
    else title += isCellBlank ? ' (Click to mark)' : ' (Click to edit)';
    return title;
  };

  return (
    <div id="module-operational" className="flex-1 min-h-0 w-full flex flex-col overflow-hidden relative z-10">
      {/* ================= STAGE TIER 1: VIEW TITLE & REAL-TIME KPI CAPSULES ================= */}
      <div className="px-4 md:px-6 py-3 bg-white dark:bg-slate-900 border-b border-red-200/80 dark:border-white/10 shrink-0 flex flex-col md:flex-row md:items-center md:justify-between gap-3 shadow-2xs">
        {/* Left: Title & Editorial Subtitle */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200/90 dark:border-red-800/40 text-red-600 dark:text-red-400 flex items-center justify-center shadow-2xs shrink-0">
            <i className="fa-solid fa-table-list text-base"></i>
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                Department-Wise Sheet Matrix
              </h1>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              Department muster matrix
            </p>
          </div>
        </div>

        {/* Right: Clickable Real-Time KPI Telemetry Pills */}
        <div className="flex items-center gap-1.5 sm:gap-2 flex-nowrap md:flex-wrap overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'ALL', label: 'Total Roster' })}
            className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200/90 dark:border-white/10 text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-slate-400"></span>
            <span>Roster</span>
            <strong id="kpi-total" className="font-extrabold font-mono text-slate-900 dark:text-white">
              {stats.total}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'PRESENT', label: 'Present' })}
            className="px-3 py-1.5 rounded-xl bg-emerald-50/80 hover:bg-emerald-100 dark:bg-emerald-950/30 dark:hover:bg-emerald-900/40 border border-emerald-200 dark:border-emerald-800/40 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            <span>Present</span>
            <strong id="kpi-present" className="font-extrabold font-mono text-emerald-700 dark:text-emerald-300">
              {stats.present}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'LATE', label: 'Lates' })}
            className="px-3 py-1.5 rounded-xl bg-amber-50/80 hover:bg-amber-100 dark:bg-amber-950/30 dark:hover:bg-amber-900/40 border border-amber-200 dark:border-amber-800/40 text-xs font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-amber-500"></span>
            <span>Late</span>
            <strong id="kpi-late" className="font-extrabold font-mono text-amber-700 dark:text-amber-300">
              {stats.late}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'ABSENT', label: 'Absents' })}
            className="px-3 py-1.5 rounded-xl bg-rose-50/80 hover:bg-rose-100 dark:bg-rose-950/30 dark:hover:bg-rose-900/40 border border-rose-200 dark:border-rose-800/40 text-xs font-semibold text-rose-800 dark:text-rose-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-rose-500"></span>
            <span>Absent</span>
            <strong id="kpi-absent" className="font-extrabold font-mono text-rose-700 dark:text-rose-300">
              {stats.absent}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'MISSING', label: 'Missing Punch' })}
            className="px-3 py-1.5 rounded-xl bg-indigo-50/80 hover:bg-indigo-100 dark:bg-indigo-950/30 dark:hover:bg-indigo-900/40 border border-indigo-200 dark:border-indigo-800/40 text-xs font-semibold text-indigo-800 dark:text-indigo-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
            <span>Missing</span>
            <strong id="kpi-missing" className="font-extrabold font-mono text-indigo-700 dark:text-indigo-300">
              {stats.missing}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'EARLY', label: 'Early Goers' })}
            className="px-3 py-1.5 rounded-xl bg-orange-50/80 hover:bg-orange-100 dark:bg-orange-950/30 dark:hover:bg-orange-900/40 border border-orange-200 dark:border-orange-800/40 text-xs font-semibold text-orange-800 dark:text-orange-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-orange-500"></span>
            <span>Early</span>
            <strong id="kpi-early" className="font-extrabold font-mono text-orange-700 dark:text-orange-300">
              {stats.early}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'NEWLY', label: 'Newly Joined' })}
            className="px-3 py-1.5 rounded-xl bg-cyan-50/80 hover:bg-cyan-100 dark:bg-cyan-950/30 dark:hover:bg-cyan-900/40 border border-cyan-200 dark:border-cyan-800/40 text-xs font-semibold text-cyan-800 dark:text-cyan-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-cyan-500"></span>
            <span>New</span>
            <strong id="kpi-newly" className="font-extrabold font-mono text-cyan-700 dark:text-cyan-300">
              {stats.newly}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'OT', label: 'Overtime' })}
            className="px-3 py-1.5 rounded-xl bg-sky-50/80 hover:bg-sky-100 dark:bg-sky-950/30 dark:hover:bg-sky-900/40 border border-sky-200 dark:border-sky-800/40 text-xs font-semibold text-sky-800 dark:text-sky-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-sky-500"></span>
            <span>OT</span>
            <strong id="kpi-ot" className="font-extrabold font-mono text-sky-700 dark:text-sky-300">
              {stats.ot}
            </strong>
          </button>
          <button
            type="button"
            onClick={() => openModal('drilldownModal', { status: 'TERMINATED', label: 'Left / Terminated' })}
            className="px-3 py-1.5 rounded-xl bg-red-50/80 hover:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-900/40 border border-red-200 dark:border-red-800/40 text-xs font-semibold text-red-800 dark:text-red-300 flex items-center gap-2 transition cursor-pointer shadow-2xs"
          >
            <span className="w-2 h-2 rounded-full bg-red-600"></span>
            <span>Terminated</span>
            <strong id="kpi-terminated" className="font-extrabold font-mono text-red-700 dark:text-red-300">
              {stats.terminated}
            </strong>
          </button>
        </div>
      </div>

      {/* ================= STAGE TIER 2: DEDICATED CONTROL & ACTION TOOLBAR ================= */}
      <div className="px-4 md:px-6 py-2.5 bg-red-50/35 dark:bg-white/[0.02] border-b border-red-200/70 dark:border-white/10 shrink-0 flex flex-wrap items-center justify-between gap-3 text-xs">
        {/* Left: Search & Department Controls */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Search input */}
          <div className="relative w-64 sm:w-72">
            <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-red-400 text-xs pointer-events-none"></i>
            <input
              type="text"
              placeholder="Search staff, punch, role..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-12 py-1.5 bg-white dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-lg text-xs font-medium text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-400 shadow-2xs transition"
              title="Search employees &amp; actions (Ctrl / ⌘ + K)"
            />
            <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/10 text-[9px] font-mono text-slate-400 font-semibold">
              ⌘K
            </kbd>
          </div>

          {/* Department filter */}
          <div className="relative">
            <select
              id="dept-filter"
              value={selectedDeptFilter}
              onChange={(e) => setSelectedDeptFilter(e.target.value)}
              className="appearance-none bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-200 dark:border-white/10 rounded-lg pl-3 pr-8 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none shadow-2xs transition"
            >
              <option value="ALL">All Departments</option>
              {activeDepartments.map(d => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <i className="fa-solid fa-chevron-down absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-[8px] pointer-events-none"></i>
          </div>

          {/* Show / Hide "P" Status Toggle Button */}
          <button
            id="toggle-hide-p-btn"
            type="button"
            onClick={() => setHidePStatus(prev => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer ${
              hidePStatus
                ? 'border-amber-300 dark:border-amber-600/50 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 ring-1 ring-amber-400/30 shadow-xs'
                : 'border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5'
            }`}
            title={hidePStatus ? 'Click to show "P" (Present) attendance marks' : 'Click to hide "P" (Present) marks and highlight exceptions'}
          >
            <i className={`fa-solid ${hidePStatus ? 'fa-eye text-amber-700 dark:text-amber-400' : 'fa-eye-slash text-slate-400'} text-xs`}></i>
            <span>{hidePStatus ? 'Show "P" (Hidden)' : 'Hide "P"'}</span>
          </button>

          {/* Exceptions Only Filter Toggle */}
          <button
            id="toggle-exceptions-only-btn"
            type="button"
            onClick={() => setExceptionsOnly(prev => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer ${exceptionsOnly
              ? 'border-red-300 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 ring-1 ring-red-400/40'
              : 'border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            title="Show only employees with attendance exceptions (Lates, Absents, Early, or Missing Punch)"
          >
            <i className="fa-solid fa-filter-circle-exclamation text-red-500 text-xs"></i>
            <span>Exceptions Only</span>
            {stats.exceptionStaffCount > 0 && (
              <span
                id="exceptions-count-badge"
                className="px-1.5 py-0.2 rounded font-mono text-[9.5px] bg-red-100 dark:bg-red-950 text-red-800 dark:text-red-300 font-bold"
              >
                {stats.exceptionStaffCount}
              </span>
            )}
          </button>
        </div>

        {/* Right: Action Buttons & Attendance Rules */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Change Requests & Approvals Queue Trigger Button (Red & White Theme) */}
          <button
            id="btnChangeRequests"
            type="button"
            onClick={() => openModal('approvalModal')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100/80 dark:bg-red-950/40 dark:hover:bg-red-900/40 text-red-800 dark:text-red-200 text-xs font-bold border border-red-200 dark:border-red-800/60 shadow-2xs transition cursor-pointer"
            title="View pending attendance change requests &amp; 2-month archive"
          >
            <i className="fa-solid fa-clipboard-check text-red-600 dark:text-red-400 text-xs"></i>
            <span>Approvals</span>
            {pendingRequestsCount > 0 && (
              <span
                id="badge-pending-requests-count"
                className="px-1.5 py-0.2 rounded-full font-mono text-[9px] bg-red-600 text-white font-black"
              >
                {pendingRequestsCount}
              </span>
            )}
          </button>

          <button
            id="btnFindEmployee"
            type="button"
            onClick={() => openModal('cmdPalette', { mode: 'employee' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-white/10 text-slate-700 dark:text-slate-200 text-xs font-bold border border-slate-200 dark:border-white/10 shadow-2xs transition cursor-pointer"
            title="Quick find employee (Shortcut: / or F)"
          >
            <i className="fa-solid fa-magnifying-glass text-[10px] text-slate-400"></i>
            <span>Find</span>
            <kbd className="px-1 py-0.2 bg-slate-100 dark:bg-black/30 rounded border border-slate-200 dark:border-white/10 text-[8.5px] font-mono text-slate-500">
              / or F
            </kbd>
          </button>

          <button
            id="btnStartTour"
            type="button"
            onClick={() => openModal('interactiveTutorial')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs font-bold border border-red-200/90 dark:border-red-800/40 shadow-2xs transition cursor-pointer"
            title="Interactive guide tour"
          >
            <i className="fa-solid fa-wand-magic-sparkles text-[10px]"></i>
            <span>Tour Guide</span>
          </button>

          <button
            id="btnExportDeptMatrix"
            type="button"
            onClick={async () => {
              try {
                toast('Generating formatted studio Excel report…', 'info');
                const res = await exportDepartmentMatrixToExcel({
                  activeDepartments,
                  selectedMonthIdx,
                  currentOrgKey,
                  orgLabel: currentOrgConfig?.label || 'Yash Honda'
                });
                toast(`Exported Department Muster (${res.count} staff) to Excel`, 'success');
              } catch (err) {
                console.error(err);
                toast('Excel export failed: ' + err.message, 'error');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-200/90 dark:border-emerald-800/40 shadow-2xs transition cursor-pointer"
            title="Export Department Sheet Matrix to Excel (.xlsx)"
          >
            <i className="fa-solid fa-file-excel text-emerald-600 text-xs"></i>
            <span>Export Sheet</span>
          </button>
        </div>
      </div>

      {/* ================= MAIN MUSTER TABLE CONTAINER ================= */}
      <div
        id="containerOpt2"
        ref={tableContainerRef}
        className="flex-1 min-h-0 w-full bg-white dark:bg-slate-900 overflow-auto custom-scrollbar relative select-none border border-slate-200 border-t-2 border-t-red-600 dark:border-white/10 rounded-2xl shadow-xs"
      >
        <table
          style={{
            tableLayout: 'fixed',
            width: `${40 + 60 + 185 + 160 + 80 + totalDays * 95 + 62 + 72 + 72 + 64 + 66 + 84}px`
          }}
          className="border-collapse text-left text-xs box-border"
        >
          <colgroup>
            <col style={{ width: '40px' }} />
            <col style={{ width: '60px' }} />
            <col style={{ width: '185px' }} />
            <col style={{ width: '160px' }} />
            <col style={{ width: '80px' }} />
            {Array.from({ length: totalDays }, (_, i) => (
              <col key={i + 1} style={{ width: '95px' }} />
            ))}
            <col style={{ width: '62px' }} />
            <col style={{ width: '72px' }} />
            <col style={{ width: '72px' }} />
            <col style={{ width: '64px' }} />
            <col style={{ width: '66px' }} />
            <col style={{ width: '84px' }} />
          </colgroup>
          {/* Table Header */}
          <thead className="sticky top-0 z-30 bg-slate-100 dark:bg-slate-800 border-b-2 border-slate-300 dark:border-white/10 font-mono text-[11px]">
            <tr className="h-[50px]">
              <th style={{ width: '40px', left: '0px' }} className="sticky z-40 bg-slate-50 dark:bg-slate-800 px-1 py-2 text-center border-r border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200 box-border">
                NO.
              </th>
              <th style={{ width: '60px', left: '40px' }} className="sticky z-40 bg-slate-50 dark:bg-slate-800 px-1 py-2 text-center border-r border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200 box-border leading-tight">
                EMP ID
              </th>
              <th style={{ width: '185px', left: '100px' }} className="sticky z-40 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-left border-r border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 box-border">
                EMPLOYEE NAME
              </th>
              <th style={{ width: '160px', left: '285px' }} className="sticky z-40 bg-slate-50 dark:bg-slate-800 px-2.5 py-2 text-left border-r border-slate-200 dark:border-white/10 font-bold text-slate-700 dark:text-slate-200 box-border">
                DESIGNATION
              </th>
              <th style={{ width: '80px', left: '445px' }} className="sticky z-40 bg-slate-50 dark:bg-slate-800 px-1.5 py-2 text-center border-r-2 border-slate-300 dark:border-white/10 shadow-[4px_0_10px_-2px_rgba(15,23,42,0.08)] font-bold text-slate-700 dark:text-slate-200 box-border">
                BRANCH
              </th>

              {/* Day Headers 1 to 31 */}
              {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                const dow = daysOfWeek[(day - 1) % 7];
                const isSun = sundays.includes(day);
                const isToday = day === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                const isFuture = isFutureDate(yearToUse, selectedMonthIdx, day);
                const dayLabel = isSun ? 'S(U)' : (dow ? dow.charAt(0) : '');

                return (
                  <th
                    key={day}
                    id={isToday ? 'muster-today-col-header' : undefined}
                    style={{
                      width: '95px',
                      backgroundColor: isToday ? '#DC2626' : '#F1F5F9',
                      color: isToday ? '#FFFFFF' : '#0F172A',
                      borderBottom: isToday ? '2px solid #B91C1C' : '2px solid #CBD5E1'
                    }}
                    className="px-1 py-1.5 text-center border-r border-slate-300/80 dark:border-white/10 transition-colors select-none box-border"
                  >
                    <div className="flex flex-col items-center justify-center leading-tight gap-0.5">
                      <span
                        style={{
                          fontSize: '14px',
                          fontWeight: 800,
                          lineHeight: 1.1,
                          color: isToday ? '#FFFFFF' : '#0F172A'
                        }}
                      >
                        {day}
                      </span>
                      <span
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 700,
                          letterSpacing: '0.04em',
                          color: isToday ? 'rgba(255, 255, 255, 0.95)' : '#475569'
                        }}
                        className="uppercase"
                      >
                        {dayLabel}
                      </span>
                    </div>
                  </th>
                );
              })}

              {/* Summary Stats Headers */}
              <th style={{ width: '62px' }} className="px-1.5 py-2 text-center bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 font-bold border-l-2 border-slate-200 dark:border-white/10 text-[10.5px] box-border">
                LATES
              </th>
              <th style={{ width: '72px' }} className="px-1.5 py-2 text-center bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-300 font-bold border-r border-slate-200 dark:border-white/10 text-[10.5px] box-border">
                LATE DED.
              </th>
              <th style={{ width: '72px' }} className="px-1 py-2 text-center bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 font-bold text-[10.5px] box-border">
                HALF DAYS
              </th>
              <th style={{ width: '64px' }} className="px-1 py-2 text-center bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-300 font-bold text-[10.5px] box-border">
                ABSENT
              </th>
              <th style={{ width: '66px' }} className="px-1.5 py-2 text-center bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-300 font-bold text-[10.5px] box-border">
                OT HRS
              </th>
              <th style={{ width: '84px' }} className="px-2 py-2 text-center bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 font-black text-[10.5px] box-border">
                PAID DAYS
              </th>
            </tr>
          </thead>

          {/* Table Body Groups */}
          <tbody className="divide-y divide-slate-100 dark:divide-white/[0.04]">
            {totalFilteredEmployees === 0 ? (
              <tr>
                <td colSpan={totalDays + 11} className="px-4 py-16 text-center text-slate-400">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <i className="fa-solid fa-calendar-xmark text-2xl text-slate-300 dark:text-slate-600"></i>
                    <p className="text-sm font-bold text-slate-700 dark:text-slate-300">No attendance records found</p>
                    <p className="text-xs text-slate-400 max-w-sm">
                      No staff members are registered for this period. Add an employee in Employee Master to generate the attendance grid.
                    </p>
                  </div>
                </td>
              </tr>
            ) : selectedDeptFilter === 'ALL' ? (
              filteredDepartments.flatMap(dept => dept.employees || []).map((emp, empIdx) => {
                const rowId = String(emp.punc || emp.empKey || emp.id || empIdx);
                const isHighlighted = highlightedEmpId && rowId === highlightedEmpId;
                return (
                  <tr
                    key={emp.empKey || emp.punc || empIdx}
                    data-emp-row={rowId}
                    style={{ height: '36px' }}
                    className={`border-b border-slate-200/80 dark:border-white/5 transition group h-[36px] ${
                      isHighlighted
                        ? 'bg-indigo-50/90 dark:bg-indigo-950/50 ring-2 ring-inset ring-indigo-500'
                        : 'hover:bg-slate-50/70 dark:hover:bg-white/[0.02]'
                    }`}
                  >
                    <td style={{ left: '0px', width: '40px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1 py-0 text-center font-mono text-[11px] text-slate-400 dark:text-slate-500 border-r border-slate-200 dark:border-white/5 box-border align-middle">
                      {empIdx + 1}
                    </td>
                    <td style={{ left: '40px', width: '60px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1 py-0 text-center font-mono text-[11px] font-semibold text-slate-700 dark:text-red-400 border-r border-slate-200 dark:border-white/5 box-border align-middle truncate">
                      {emp.punc || '—'}
                    </td>
                    <td style={{ left: '100px', width: '185px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-3 py-0 font-bold text-slate-900 dark:text-white border-r border-slate-200 dark:border-white/5 box-border align-middle">
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="truncate">{emp.name}</span>
                        {emp.newJoiner && (
                          <span className="px-1.5 py-0.2 rounded text-[8px] font-mono font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 shrink-0">
                            NEW
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={{ left: '285px', width: '160px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-2.5 py-0 text-left text-slate-500 dark:text-slate-400 text-xs truncate border-r border-slate-200 dark:border-white/5 box-border align-middle">
                      {emp.desig || 'Staff'}
                    </td>
                    <td style={{ left: '445px', width: '80px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1.5 py-0 text-center text-slate-700 dark:text-slate-300 font-mono text-xs border-r-2 border-slate-300 dark:border-white/10 shadow-[4px_0_10px_-2px_rgba(15,23,42,0.06)] box-border align-middle truncate">
                      {emp.loc || 'HQ'}
                    </td>

                    {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                      const isToday = day === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                      const isFuture = isFutureDate(yearToUse, selectedMonthIdx, day);
                      const isPreDoj = isPreJoiningDate(emp.doj, yearToUse, selectedMonthIdx, day);
                      const rawPunch = (emp.days && emp.days[String(day)]) != null ? String(emp.days[String(day)]).trim() : '';
                      const dayDetail = (emp.dayDetails && (emp.dayDetails[String(day)] || emp.dayDetails[day])) || null;
                      const isLocked = !isFuture && !isPreDoj && isCellLockedForEdit(emp, curMonth.year, selectedMonthIdx, day);

                      let displayStatus = '';
                      let isCellBlank = false;
                      if (isFuture || isPreDoj) {
                        displayStatus = '';
                        isCellBlank = true;
                      } else if (!rawPunch) {
                        displayStatus = '';
                        isCellBlank = true;
                      } else {
                        const isExactP = rawPunch.toUpperCase() === 'P';
                        if (hidePStatus && isExactP) {
                          displayStatus = '';
                          isCellBlank = true;
                        } else {
                          displayStatus = rawPunch;
                          isCellBlank = false;
                        }
                      }

                      const cellTitle = formatCellHoverTitle({ emp, day, isPreDoj, isFuture, isCellBlank, rawPunch, displayStatus, dayDetail, isLocked });

                      return (
                        <td
                          key={day}
                          onClick={() => { if (!isPreDoj && !isFuture) handleCellClick(emp, day); }}
                          title={cellTitle}
                          style={{ width: '95px', height: '36px' }}
                          className={`p-0 text-center border-r border-slate-200/80 dark:border-white/5 transition-colors relative box-border align-middle overflow-hidden ${
                            isFuture || isPreDoj
                              ? 'bg-slate-50/30 dark:bg-white/[0.01] cursor-not-allowed select-none'
                              : isLocked || !canInlineEdit
                              ? 'opacity-90'
                              : 'cursor-pointer hover:ring-2 hover:ring-inset hover:ring-red-400/70 hover:z-10'
                          } ${
                            isCellBlank
                              ? (isToday ? 'bg-red-50/35 dark:bg-rose-950/20' : 'bg-white dark:bg-slate-900')
                              : getStatusBg(displayStatus)
                          }`}
                        >
                          {!isCellBlank && (
                            <div className="w-full h-[35px] px-1 flex items-center justify-center truncate">
                              <span className="text-[11px] font-bold leading-none font-mono whitespace-nowrap truncate">
                                {displayStatus}
                              </span>
                            </div>
                          )}
                        </td>
                      );
                    })}

                    <td className="px-2 py-2 text-center font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-950/20 border-l-2 border-slate-200/90 dark:border-white/10">
                      {emp.late || 0}
                    </td>
                    <td className="px-2 py-2 text-center font-mono font-bold text-rose-700 dark:text-rose-300 bg-rose-50/40 dark:bg-rose-950/20 border-r border-slate-200/90 dark:border-white/10">
                      {emp.latCut || 0}
                    </td>
                    <td className="px-2 py-2 text-center font-mono text-slate-600 dark:text-slate-400">
                      {emp.se || 0}
                    </td>
                    <td className="px-2 py-2 text-center font-mono font-bold text-rose-700 dark:text-rose-300">
                      {emp.ab || 0}
                    </td>
                    <td className="px-2 py-2 text-center font-mono text-sky-700 dark:text-sky-300">
                      {emp.ot || 0}
                    </td>
                    <td className="px-3 py-2 text-center font-mono font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs">
                      {emp.tot || emp.tpd || 0}
                    </td>
                  </tr>
                );
              })
            ) : (
              filteredDepartments.map(dept => {
                const isCollapsed = Boolean(dept.collapsed);
                return (
                  <React.Fragment key={dept.id}>
                    {/* Department Banner Header */}
                    <tr
                      onClick={() => toggleDepartment(dept.id)}
                      className="bg-red-50/85 hover:bg-red-100/75 dark:bg-slate-800/90 dark:hover:bg-slate-700/90 cursor-pointer border-y border-red-200/80 dark:border-white/10 transition group"
                    >
                      <td
                        colSpan={totalDays + 11}
                        className="px-4 py-2.5 font-bold text-red-950 dark:text-slate-100 text-xs select-none"
                      >
                        <div className="sticky left-4 inline-flex items-center gap-3">
                          <i className={`fa-solid ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'} text-xs text-red-500 group-hover:text-red-700 dark:group-hover:text-white transition`}></i>
                          <span className={`w-2.5 h-2.5 rounded-full ${dept.badgeColor || 'bg-red-600'}`}></span>
                          <span className="font-extrabold uppercase tracking-wide text-xs sm:text-sm">{dept.name}</span>
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white dark:bg-white/10 text-red-700 dark:text-slate-300 border border-red-200/80 dark:border-white/10">
                            {(dept.employees || []).length} staff
                          </span>
                        </div>
                      </td>
                    </tr>

                    {/* Employees in Department */}
                    {!isCollapsed && (dept.employees || []).map((emp, empIdx) => {
                      const rowId = String(emp.punc || emp.empKey || emp.id || empIdx);
                      const isHighlighted = highlightedEmpId && rowId === highlightedEmpId;
                      return (
                        <tr
                          key={emp.punc || empIdx}
                          data-emp-row={rowId}
                          style={{ height: '36px' }}
                          className={`border-b border-slate-200/80 dark:border-white/5 transition group h-[36px] ${
                            isHighlighted
                              ? 'bg-indigo-50/90 dark:bg-indigo-950/50 ring-2 ring-inset ring-indigo-500'
                              : 'hover:bg-slate-50/70 dark:hover:bg-white/[0.02]'
                          }`}
                        >
                          <td style={{ left: '0px', width: '40px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1 py-0 text-center font-mono text-[11px] text-slate-400 dark:text-slate-500 border-r border-slate-200 dark:border-white/5 box-border align-middle">
                            {emp.sl || empIdx + 1}
                          </td>
                          <td style={{ left: '40px', width: '60px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1 py-0 text-center font-mono text-[11px] font-semibold text-slate-700 dark:text-red-400 border-r border-slate-200 dark:border-white/5 box-border align-middle truncate">
                            {emp.punc || '—'}
                          </td>
                          <td style={{ left: '100px', width: '185px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-3 py-0 font-bold text-slate-900 dark:text-white border-r border-slate-200 dark:border-white/5 box-border align-middle">
                            <div className="flex items-center gap-1.5 truncate">
                              <span className="truncate">{emp.name}</span>
                              {emp.newJoiner && (
                                <span className="px-1.5 py-0.2 rounded text-[8px] font-mono font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 shrink-0">
                                  NEW
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ left: '285px', width: '160px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-2.5 py-0 text-left text-slate-500 dark:text-slate-400 text-xs truncate border-r border-slate-200 dark:border-white/5 box-border align-middle">
                            {emp.desig || 'Staff'}
                          </td>
                          <td style={{ left: '445px', width: '80px' }} className="sticky z-20 bg-white group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800/60 px-1.5 py-0 text-center text-slate-700 dark:text-slate-300 font-mono text-xs border-r-2 border-slate-300 dark:border-white/10 shadow-[4px_0_10px_-2px_rgba(15,23,42,0.06)] box-border align-middle truncate">
                            {emp.loc || 'HQ'}
                          </td>

                          {/* Days 1 to 31 */}
                          {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                            const isSun = sundays.includes(day);
                            const isToday = day === istToday.day && selectedMonthIdx === istToday.monthIdx && yearToUse === istToday.year;
                            const isFuture = isFutureDate(yearToUse, selectedMonthIdx, day);
                            const isPreDoj = isPreJoiningDate(emp.doj, yearToUse, selectedMonthIdx, day);

                            const rawPunch = (emp.days && emp.days[String(day)]) != null ? String(emp.days[String(day)]).trim() : '';
                            const dayDetail = (emp.dayDetails && (emp.dayDetails[String(day)] || emp.dayDetails[day])) || null;
                            const isLocked = !isFuture && !isPreDoj && isCellLockedForEdit(emp, curMonth.year, selectedMonthIdx, day);

                            // Future dates, pre-joining dates, and unmarked dates remain strictly blank (no auto P).
                            let displayStatus = '';
                            let isCellBlank = false;

                            if (isFuture || isPreDoj) {
                              displayStatus = '';
                              isCellBlank = true;
                            } else if (!rawPunch) {
                              displayStatus = '';
                              isCellBlank = true;
                            } else {
                              const isExactP = rawPunch.toUpperCase() === 'P';

                              if (hidePStatus && isExactP) {
                                displayStatus = '';
                                isCellBlank = true;
                              } else {
                                displayStatus = rawPunch;
                                isCellBlank = false;
                              }
                            }

                            const cellTitle = formatCellHoverTitle({ emp, day, isPreDoj, isFuture, isCellBlank, rawPunch, displayStatus, dayDetail, isLocked });

                            return (
                              <td
                                key={day}
                                onClick={() => { if (!isPreDoj && !isFuture) handleCellClick(emp, day); }}
                                title={cellTitle}
                                style={{ width: '95px', height: '36px' }}
                                className={`p-0 text-center border-r border-slate-200/80 dark:border-white/5 transition-colors relative box-border align-middle overflow-hidden ${
                                  isFuture || isPreDoj
                                    ? 'bg-slate-50/30 dark:bg-white/[0.01] cursor-not-allowed select-none'
                                    : isLocked || !canInlineEdit
                                    ? 'opacity-90'
                                    : 'cursor-pointer hover:ring-2 hover:ring-inset hover:ring-red-400/70 hover:z-10'
                                } ${
                                  isCellBlank
                                    ? (isToday ? 'bg-red-50/35 dark:bg-rose-950/20' : 'bg-white dark:bg-slate-900')
                                    : getStatusBg(displayStatus)
                                }`}
                              >
                                {!isCellBlank && (
                                  <div className="w-full h-[35px] px-1 flex items-center justify-center truncate">
                                    <span className="text-[11px] font-bold leading-none font-mono whitespace-nowrap truncate">
                                      {displayStatus}
                                    </span>
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          {/* Summary Columns */}
                          <td className="px-2 py-2 text-center font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-950/20 border-l-2 border-slate-200/90 dark:border-white/10 w-14 min-w-[56px]">
                            {emp.late || 0}
                          </td>
                          <td className="px-2 py-2 text-center font-mono font-bold text-rose-700 dark:text-rose-300 bg-rose-50/40 dark:bg-rose-950/20 border-r border-slate-200/90 dark:border-white/10 w-16 min-w-[64px]">
                            {emp.latCut || 0}
                          </td>
                          <td className="px-2 py-2 text-center font-mono text-slate-600 dark:text-slate-400 w-12 min-w-[48px]">
                            {emp.se || 0}
                          </td>
                          <td className="px-2 py-2 text-center font-mono font-bold text-rose-700 dark:text-rose-300 w-12 min-w-[48px]">
                            {emp.ab || 0}
                          </td>
                          <td className="px-2 py-2 text-center font-mono text-sky-700 dark:text-sky-300 w-14 min-w-[56px]">
                            {emp.ot || 0}
                          </td>
                          <td className="px-3 py-2 text-center font-mono font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs w-20 min-w-[80px]">
                            {emp.tot || emp.tpd || 0}
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              }))}
          </tbody>
        </table>
      </div>

      {/* ================= ATTENDANCE STATUS CARD (RED & WHITE SQUARE REFERENCE UI) ================= */}
      {editingCell && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/40 backdrop-blur-xs select-none"
          onClick={() => setEditingCell(null)}
        >
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 dark:border-red-900/50 shadow-2xl p-3 w-[340px] max-w-[92vw] space-y-1.5 animate-popover max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-red-100 dark:border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200/80 dark:border-red-800/40 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                  <i className="fa-regular fa-calendar-check text-xs"></i>
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                    {editingCell.empName}
                  </h3>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 font-medium leading-tight truncate">
                    Day {editingCell.day} ({curMonth.short || curMonth.name} {curMonth.year || yearToUse}) &bull; Yash Honda Muster
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="w-6 h-6 rounded-lg hover:bg-red-50 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-red-600 dark:hover:text-slate-200 transition cursor-pointer shrink-0"
                title="Close"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {/* Biometric Punch Summary Bar (when day_details has punch data) */}
            {editingCell.dayDetail && (editingCell.dayDetail.inTime || editingCell.dayDetail.outTime || editingCell.dayDetail.duration || editingCell.dayDetail.totDuration || (Array.isArray(editingCell.dayDetail.punchLocations) && editingCell.dayDetail.punchLocations.length > 0)) && (
              <div className="px-2.5 py-1.5 rounded-xl bg-red-50/70 dark:bg-red-950/25 border border-red-200/80 dark:border-red-800/40 space-y-1">
                <div className="grid grid-cols-3 gap-1 text-center">
                  <div className="bg-white dark:bg-slate-900/80 rounded-lg py-1 px-1 border border-red-100 dark:border-white/5">
                    <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Punch In</div>
                    <div className="text-[11px] font-black font-mono text-slate-800 dark:text-slate-100">{editingCell.dayDetail.inTime || '--'}</div>
                  </div>
                  <div className="bg-white dark:bg-slate-900/80 rounded-lg py-1 px-1 border border-red-100 dark:border-white/5">
                    <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Punch Out</div>
                    <div className="text-[11px] font-black font-mono text-slate-800 dark:text-slate-100">{editingCell.dayDetail.outTime || '--'}</div>
                  </div>
                  <div className="bg-white dark:bg-slate-900/80 rounded-lg py-1 px-1 border border-red-100 dark:border-white/5">
                    <div className="text-[8px] font-bold uppercase tracking-wider text-slate-400">Duration</div>
                    <div className="text-[11px] font-black font-mono text-red-700 dark:text-red-300">{editingCell.dayDetail.duration || editingCell.dayDetail.totDuration || '--'}</div>
                  </div>
                </div>
                {((Array.isArray(editingCell.dayDetail.punchLocations) && editingCell.dayDetail.punchLocations.length > 0) || editingCell.dayDetail.inLocation || editingCell.dayDetail.outLocation || editingCell.dayDetail.lateMin > 0 || editingCell.dayDetail.earlyMin > 0) && (
                  <div className="flex items-center justify-between gap-2 text-[9.5px] text-slate-600 dark:text-slate-300 px-0.5">
                    <span className="truncate">
                      <i className="fa-solid fa-location-dot text-red-500 mr-1"></i>
                      {(Array.isArray(editingCell.dayDetail.punchLocations) && editingCell.dayDetail.punchLocations.length > 0)
                        ? editingCell.dayDetail.punchLocations.join(', ')
                        : (editingCell.dayDetail.inLocation || editingCell.dayDetail.outLocation || 'Biometric')}
                    </span>
                    <span className="shrink-0 font-mono font-bold text-red-600 dark:text-red-400">
                      {editingCell.dayDetail.lateMin > 0 ? `L:${editingCell.dayDetail.lateMin}m` : ''}
                      {editingCell.dayDetail.lateMin > 0 && editingCell.dayDetail.earlyMin > 0 ? ' ' : ''}
                      {editingCell.dayDetail.earlyMin > 0 ? `E:${editingCell.dayDetail.earlyMin}m` : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Current MP (Missing Punch) Notice when tapped cell is MP */}
            {/^(MP|MISS)/i.test(editingCell.rawVal || '') && (
              <div className="px-2 py-1 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/60 flex items-center gap-1.5 text-[10px] text-red-800 dark:text-red-200 leading-tight">
                <i className="fa-solid fa-triangle-exclamation text-red-600 shrink-0"></i>
                <span className="truncate">
                  <strong className="font-extrabold">MP = Missing Punch</strong> (1 punch recorded)
                  {(editingCell.dayDetail?.inTime || editingCell.dayDetail?.outTime) && (
                    <span className="ml-1 font-mono font-bold">
                      ({editingCell.dayDetail?.inTime ? `IN ${editingCell.dayDetail.inTime}` : `OUT ${editingCell.dayDetail.outTime}`})
                    </span>
                  )}
                </span>
              </div>
            )}

            {/* SECTION 1: ATTENDANCE STATUS */}
            <div>
              <h4 className="text-[9px] font-extrabold tracking-wider text-slate-400 dark:text-slate-500 uppercase mb-1">
                ATTENDANCE STATUS
              </h4>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyStatusCode('P')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'P'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-check text-[10px]"></i>
                  <span>Present (P)</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSetLate(customLateMins || '15')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    (editingCell.rawVal || '').startsWith('LT')
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-clock text-[10px]"></i>
                  <span>Late (LT)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('HD')}
                  title="HD stands for Half Day (H = Holiday)"
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'HD'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-hourglass-half text-[10px]"></i>
                  <span>Half Day (HD)</span>
                </button>
              </div>
            </div>

            {/* SECTION 2: LATE MINUTES */}
            <div className="p-2 rounded-xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800/40 space-y-1.5">
              <div className="flex items-center gap-1 text-[9px] font-black text-red-700 dark:text-red-400 uppercase tracking-wider">
                <i className="fa-solid fa-clock text-[10px]"></i>
                <span>LATE MINUTES</span>
              </div>

              <div className="grid grid-cols-5 gap-1">
                {[15, 20, 30, 45, 60].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      setCustomLateMins(String(mins));
                      handleSetLate(mins);
                    }}
                    className={`py-1 rounded-md border text-[10.5px] font-bold transition active:scale-95 text-center cursor-pointer ${
                      String(customLateMins) === String(mins)
                        ? 'yh-active-pill border-red-600'
                        : 'bg-white dark:bg-slate-900 border-red-200 dark:border-red-800/50 text-slate-700 dark:text-slate-200 hover:bg-red-50 hover:border-red-300 hover:text-red-700'
                    }`}
                  >
                    {mins}m
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="number"
                    min="1"
                    max="360"
                    value={customLateMins}
                    onChange={(e) => setCustomLateMins(e.target.value)}
                    placeholder="Custom (e.g. 20)"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSetLate();
                    }}
                    className="w-full py-1 px-2 pr-9 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800/50 rounded-md text-[11px] font-semibold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-red-500 font-mono"
                  />
                  <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[9px] font-bold text-slate-400 pointer-events-none">
                    mins
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => handleSetLate()}
                  className="yh-btn-primary px-3 py-1 active:scale-95 font-extrabold text-[10.5px] rounded-md transition cursor-pointer shrink-0"
                >
                  Set Late
                </button>
              </div>
            </div>

            {/* SECTION 3: ABSENCE & LEAVE CODES */}
            <div>
              <h4 className="text-[9px] font-extrabold tracking-wider text-slate-400 dark:text-slate-500 uppercase mb-1">
                ABSENCE & LEAVE CODES
              </h4>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyStatusCode('A')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'A'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-xmark text-[10px]"></i>
                  <span>Absent (A)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('L')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'L' || editingCell.rawVal === 'CL' || editingCell.rawVal === 'SL' || editingCell.rawVal === 'PL'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-calendar-days text-[10px]"></i>
                  <span>Leave (L)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('SWO')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'SWO' || editingCell.rawVal === 'WO'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-bed text-[10px]"></i>
                  <span>Sunday (SWO)</span>
                </button>
              </div>
            </div>

            {/* SECTION 4: FIELD, FLEX & MEDICAL */}
            <div>
              <h4 className="text-[9px] font-extrabold tracking-wider text-slate-400 dark:text-slate-500 uppercase mb-1">
                FIELD, FLEX & MEDICAL
              </h4>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => applyStatusCode('FIL')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'FIL' || editingCell.rawVal === 'FILD'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-location-dot text-[10px]"></i>
                  <span>Field (FILD)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('FLEX')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'FLEX'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-shuffle text-[10px]"></i>
                  <span>Flexi (FLEX)</span>
                </button>

                <button
                  type="button"
                  onClick={() => applyStatusCode('HOSP')}
                  className={`py-1.5 px-1 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition active:scale-98 shadow-2xs cursor-pointer ${
                    editingCell.rawVal === 'HOSP'
                      ? 'yh-active-pill border-red-600'
                      : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700'
                  }`}
                >
                  <i className="fa-solid fa-hospital text-[10px]"></i>
                  <span>Hospital (HOSP)</span>
                </button>
              </div>
            </div>

            {/* SECTION 5: MISSING PUNCH & SHORTCUT KEY */}
            <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800/40">
              <div className="text-[9.5px] text-slate-600 dark:text-slate-300 leading-tight">
                <strong className="text-red-600 dark:text-red-400">HD</strong> = Half Day &bull;{' '}
                <strong className="text-red-600 dark:text-red-400">H</strong> = Holiday &bull;{' '}
                <strong className="text-red-600 dark:text-red-400">MP</strong> = Missing Punch
              </div>
              <button
                type="button"
                onClick={() => applyStatusCode('MP')}
                className={`py-1 px-2 rounded-md border text-[10px] font-bold flex items-center gap-1 whitespace-nowrap transition active:scale-95 shrink-0 cursor-pointer ${
                  editingCell.rawVal === 'MP'
                    ? 'yh-active-pill border-red-600'
                    : 'bg-white dark:bg-slate-800 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800/50 hover:bg-red-50'
                }`}
              >
                <i className="fa-solid fa-fingerprint text-[10px]"></i>
                <span>Miss Punch (MP)</span>
              </button>
            </div>

            {/* FOOTER: CLEAR STATUS & AUTO-RECALCULATED */}
            <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-white/5">
              <button
                type="button"
                onClick={handleClearStatus}
                className="text-[11px] font-semibold text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 transition flex items-center gap-1 cursor-pointer"
              >
                <i className="fa-regular fa-trash-can text-[10px]"></i>
                <span>Clear Status</span>
              </button>

              <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
                <i className="fa-solid fa-bolt text-red-500 text-[10px]"></i>
                <span>Auto-recalculated</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}