// Full 31-Day Department Sheet Matrix matching dashboard-v1.html lines 2524-2710 and 11907-12290

import React, { useState, useMemo, useRef } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useModal } from '../context/ModalContext';
import { useAuth } from '../context/AuthContext';
import { MONTHS, CURRENT_YEAR, ACTIVE_MONTH_IDX } from '../utils/constants';
import { getCalendarDaysInfo, isCellLockedForEdit, getEmployeeKey } from '../utils/dateHelpers';
import { exportDepartmentMatrixToExcel } from '../utils/excelService';

export default function MusterMatrixPage() {
  const {
    activeDepartments,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey,
    currentOrgConfig,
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
  const [hidePStatus, setHidePStatus] = useState(false);
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [editingCell, setEditingCell] = useState(null); // { empKey, day, empName }
  const [editValue, setEditValue] = useState('');

  const tableContainerRef = useRef(null);

  const yearToUse = Number(selectedYear || CURRENT_YEAR);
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

        const isException = (emp.late > 0 || emp.ab > 0 || emp.se > 0 || emp.missing > 0);
        if (isException) exceptionStaffCount++;

        // Day specific status
        const dCode = (emp.days && emp.days[String(currentActiveDay)]) || '';
        const c = dCode.toUpperCase().trim();
        if (c === 'P' || c.startsWith('LT') || c.startsWith('EG') || c === 'NJ' || c === 'FLEX') present++;
        if (c.startsWith('LT')) late++;
        if (c === 'A' || c === 'LOP') absent++;
        if (c === 'MP') missing++;
        if (c.startsWith('EG')) early++;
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
          const hasEx = (e.late > 0 || e.ab > 0 || e.se > 0 || e.missing > 0);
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
  }, [activeDepartments, searchTerm, selectedDeptFilter, exceptionsOnly]);

  const handleCellClick = (emp, dayNum) => {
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
    const currentVal = (emp.days && emp.days[String(dayNum)]) || '';
    const dayDetail = (emp.dayDetails && (emp.dayDetails[String(dayNum)] || emp.dayDetails[dayNum])) || null;
    setEditingCell({ empKey, day: dayNum, empName: emp.name, dayDetail });
    setEditValue(currentVal);
  };

  const handleSaveCell = () => {
    if (editingCell) {
      updateCellPunch(editingCell.empKey, editingCell.day, editValue.trim().toUpperCase());
      toast(`Updated Day ${editingCell.day} to "${editValue.trim().toUpperCase()}"`, 'success');
      setEditingCell(null);
    }
  };

  const jumpToToday = () => {
    if (selectedMonthIdx !== ACTIVE_MONTH_IDX || (selectedYear && Number(selectedYear) !== Number(CURRENT_YEAR))) {
      switchMonth(ACTIVE_MONTH_IDX, CURRENT_YEAR);
    }
    if (tableContainerRef.current) {
      const colWidth = 36;
      const scrollPos = Math.max(0, (currentActiveDay - 3) * colWidth);
      tableContainerRef.current.scrollTo({ left: scrollPos, behavior: 'smooth' });
      toast(`Jumped to Day ${currentActiveDay} (${(MONTHS[ACTIVE_MONTH_IDX] && MONTHS[ACTIVE_MONTH_IDX].short) || 'Nov'})`, 'info');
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

  const getStatusBg = (code, isSun) => {
    const c = String(code || '').toUpperCase().trim();
    if (!c || c === '-') return isSun ? 'bg-indigo-50/40 dark:bg-indigo-950/20 text-indigo-400' : 'text-slate-300 dark:text-slate-700';
    if (c === 'P') {
      if (hidePStatus) return 'text-transparent';
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 font-black';
    }
    if (c.startsWith('LT')) return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold';
    if (c.startsWith('EG')) return 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300 font-bold';
    if (c === 'HD' || c === 'SE') return 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 font-bold';
    if (c === 'WO' || c === 'SWO') return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 font-black';
    if (c === 'H') return 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 font-black';
    if (c === 'A' || c === 'LOP') return 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 font-black';
    if (c === 'MP') return 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300 font-bold';
    return 'bg-slate-100 text-slate-800 dark:bg-white/10 dark:text-slate-300';
  };

  return (
    <div id="module-operational" className="flex-1 min-h-0 w-full flex flex-col overflow-hidden relative z-10">
      {/* ================= STAGE TIER 1: VIEW TITLE & REAL-TIME KPI CAPSULES ================= */}
      <div className="px-4 md:px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-white/10 shrink-0 flex flex-col md:flex-row md:items-center md:justify-between gap-3 shadow-2xs">
        {/* Left: Title & Editorial Subtitle */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200/80 dark:border-purple-800/40 text-purple-600 dark:text-purple-400 flex items-center justify-center shadow-2xs shrink-0">
            <i className="fa-solid fa-table-list text-base"></i>
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
                Department-Wise Sheet Matrix
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200/70 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/40 text-[10px] font-bold font-mono uppercase tracking-wider">
                Muster Matrix
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5">
              Department muster matrix
            </p>
          </div>
        </div>

        {/* Right: Clickable Real-Time KPI Telemetry Pills */}
        <div className="flex items-center gap-2 flex-wrap overflow-x-auto">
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
      <div className="px-4 md:px-6 py-2.5 bg-slate-50/90 dark:bg-white/[0.02] border-b border-slate-200/80 dark:border-white/10 shrink-0 flex flex-wrap items-center justify-between gap-3 text-xs">
        {/* Left: Search & Department Controls */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Search input */}
          <div className="relative w-64 sm:w-72">
            <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"></i>
            <input
              type="text"
              placeholder="Search staff, punch, role..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-12 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-lg text-xs font-medium text-slate-800 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 shadow-2xs transition"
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

          <button
            type="button"
            onClick={() => toggleAllDepts(true)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            title="Expand All Departments"
          >
            <i className="fa-solid fa-square-plus text-slate-400 text-xs"></i>
            <span>Expand All</span>
          </button>
          <button
            type="button"
            onClick={() => toggleAllDepts(false)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            title="Collapse All Departments"
          >
            <i className="fa-solid fa-square-minus text-slate-400 text-xs"></i>
            <span>Collapse All</span>
          </button>

          {/* Show / Hide "P" Status Toggle Button */}
          <button
            id="toggle-hide-p-btn"
            type="button"
            onClick={() => setHidePStatus(prev => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer ${hidePStatus
              ? 'border-amber-400 bg-amber-100 text-amber-900 ring-1 ring-amber-400/40'
              : 'border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            title="Toggle showing / hiding 'P' (Present) status to highlight exceptions"
          >
            <i className={`fa-solid ${hidePStatus ? 'fa-eye-slash text-amber-700' : 'fa-eye text-slate-400'} text-xs`}></i>
            <span>{hidePStatus ? 'Show "P" (Hidden)' : 'Hide "P"'}</span>
          </button>

          {/* Exceptions Only Filter Toggle */}
          <button
            id="toggle-exceptions-only-btn"
            type="button"
            onClick={() => setExceptionsOnly(prev => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 shadow-2xs transition cursor-pointer ${exceptionsOnly
              ? 'border-rose-300 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 ring-1 ring-rose-400/40'
              : 'border-slate-200 dark:border-white/10 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            title="Show only employees with attendance exceptions (Lates, Absents, Early, or Missing Punch)"
          >
            <i className="fa-solid fa-filter-circle-exclamation text-amber-500 text-xs"></i>
            <span>Exceptions Only</span>
            <span
              id="exceptions-count-badge"
              className="px-1.5 py-0.2 rounded font-mono text-[9.5px] bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-bold"
            >
              {stats.exceptionStaffCount}
            </span>
          </button>
        </div>

        {/* Right: Action Buttons & Attendance Rules */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Change Requests & Approvals Queue Trigger Button */}
          <button
            id="btnChangeRequests"
            type="button"
            onClick={() => openModal('approvalModal')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-200 text-xs font-bold border border-amber-300/80 dark:border-amber-700/80 shadow-2xs transition cursor-pointer ring-1 ring-amber-400/30"
            title="View pending attendance change requests &amp; 2-month archive"
          >
            <i className="fa-solid fa-clipboard-check text-amber-600 text-xs"></i>
            <span>Approvals</span>
            <span
              id="badge-pending-requests-count"
              className="px-1.5 py-0.2 rounded-full font-mono text-[9px] bg-amber-500 text-slate-950 font-black"
            >
              1
            </span>
          </button>

          <button
            id="btnFindEmployee"
            type="button"
            onClick={() => openModal('cmdPalette')}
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
            id="btnJumpToday"
            type="button"
            onClick={jumpToToday}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 text-xs font-bold border border-purple-200/90 dark:border-purple-800/40 shadow-2xs transition cursor-pointer"
            title="Jump to today's cell (Shortcut: T)"
          >
            <i className="fa-regular fa-calendar-check text-[10px]"></i>
            <span id="label-jump-today">
              Today ({currentActiveDay} {(MONTHS[ACTIVE_MONTH_IDX] && MONTHS[ACTIVE_MONTH_IDX].short) || 'Nov'})
            </span>
            <kbd className="px-1 py-0.2 bg-white dark:bg-black/30 rounded border border-purple-200 text-[8.5px] font-mono text-purple-600">
              T
            </kbd>
          </button>

          <button
            id="btnStartTour"
            type="button"
            onClick={() => openModal('interactiveTutorial')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-xs font-bold border border-indigo-200/90 dark:border-indigo-800/40 shadow-2xs transition cursor-pointer"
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

          <div className="hidden xl:flex items-center gap-1.5 text-[11px] text-slate-500 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-white/10 shadow-2xs">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
            <span>
              Rule: <strong className="text-rose-600 font-bold">3 Lates = 0.5 Day Cut</strong> &bull;{' '}
              <strong className="text-rose-600 font-bold">6+ = 1.0 Day</strong>
            </span>
          </div>
        </div>
      </div>

      {/* ================= MAIN MUSTER TABLE CONTAINER ================= */}
      <div
        id="containerOpt2"
        ref={tableContainerRef}
        className="flex-1 bg-white dark:bg-slate-900 overflow-auto custom-scrollbar relative select-none"
      >
        <table className="w-full border-collapse text-left text-xs min-w-[1550px]">
          {/* Table Header */}
          <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-md border-b border-slate-200 dark:border-white/10 font-mono text-[10.5px]">
            <tr>
              <th className="sticky left-0 z-30 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-center w-12 border-r border-slate-200 dark:border-white/10">
                #
              </th>
              <th className="sticky left-12 z-30 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-center w-16 border-r border-slate-200 dark:border-white/10">
                Punch
              </th>
              <th className="sticky left-28 z-30 bg-slate-100 dark:bg-slate-800 px-3 py-2 w-48 border-r border-slate-200 dark:border-white/10 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.05)]">
                Employee Name
              </th>
              <th className="px-3 py-2 text-center w-28">Desig</th>
              <th className="px-3 py-2 text-center w-14">Loc</th>

              {/* Day Headers 1 to 31 */}
              {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                const dow = daysOfWeek[(day - 1) % 7];
                const isSun = sundays.includes(day);
                const isToday = day === currentActiveDay && selectedMonthIdx === ACTIVE_MONTH_IDX && Number(curMonth.year) === Number(CURRENT_YEAR);

                return (
                  <th
                    key={day}
                    className={`px-1 py-1 text-center w-9 border-r border-slate-200/60 dark:border-white/5 transition-colors ${isToday
                      ? 'bg-rose-500 text-white font-black'
                      : isSun
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-bold'
                        : 'text-slate-600 dark:text-slate-400'
                      }`}
                  >
                    <div className="text-[11px] leading-tight font-black">{day}</div>
                    <div className="text-[8.5px] uppercase font-bold opacity-80">{dow}</div>
                  </th>
                );
              })}

              {/* Summary Stats Headers */}
              <th className="px-2 py-2 text-center w-12 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 font-bold border-l border-slate-200 dark:border-white/10">
                LATE
              </th>
              <th className="px-2 py-2 text-center w-14 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-300 font-bold border-r border-slate-200 dark:border-white/10">
                LAT CUT
              </th>
              <th className="px-2 py-2 text-center w-12 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-300 font-bold">
                SE
              </th>
              <th className="px-2 py-2 text-center w-12 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-300 font-bold">
                AB
              </th>
              <th className="px-2 py-2 text-center w-14 bg-sky-50 dark:bg-sky-950/30 text-sky-900 dark:text-sky-300 font-bold">
                OT (h)
              </th>
              <th className="px-2 py-2 text-center w-16 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 font-black">
                TOTAL PAID
              </th>
            </tr>
          </thead>

          {/* Table Body Groups */}
          <tbody>
            {filteredDepartments.length === 0 ? (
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
            ) : (
              filteredDepartments.map(dept => {
              const isCollapsed = Boolean(dept.collapsed);
              return (
                <React.Fragment key={dept.id}>
                  {/* Department Banner Header */}
                  <tr
                    onClick={() => toggleDepartment(dept.id)}
                    className="bg-slate-100/90 hover:bg-slate-200/90 dark:bg-slate-800/80 dark:hover:bg-slate-700/80 cursor-pointer border-y border-slate-200 dark:border-white/10 transition"
                  >
                    <td
                      colSpan={totalDays + 11}
                      className="px-4 py-2 font-bold text-slate-800 dark:text-slate-100 text-xs select-none"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <i className={`fa-solid ${isCollapsed ? 'fa-chevron-right' : 'fa-chevron-down'} text-xs text-slate-400`}></i>
                          <span className={`w-2.5 h-2.5 rounded-full ${dept.badgeColor || 'bg-indigo-600'}`}></span>
                          <span className="font-extrabold uppercase tracking-wide">{dept.name}</span>
                          <span className="text-[10px] font-mono font-bold text-slate-400 dark:text-slate-500">
                            ({(dept.employees || []).length} staff)
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 font-medium">Click to toggle</span>
                      </div>
                    </td>
                  </tr>

                  {/* Employees in Department */}
                  {!isCollapsed && (dept.employees || []).map((emp, empIdx) => {
                    return (
                      <tr
                        key={emp.punc || empIdx}
                        className="hover:bg-indigo-50/20 dark:hover:bg-white/[0.02] border-b border-slate-100 dark:border-white/5 transition group"
                      >
                        <td className="sticky left-0 z-10 bg-white group-hover:bg-indigo-50/20 dark:bg-slate-900 px-3 py-1.5 text-center font-mono text-[11px] text-slate-400 border-r border-slate-200/60 dark:border-white/5">
                          {emp.sl || empIdx + 1}
                        </td>
                        <td className="sticky left-12 z-10 bg-white group-hover:bg-indigo-50/20 dark:bg-slate-900 px-3 py-1.5 text-center font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 border-r border-slate-200/60 dark:border-white/5">
                          {emp.punc || '—'}
                        </td>
                        <td className="sticky left-28 z-10 bg-white group-hover:bg-indigo-50/20 dark:bg-slate-900 px-3 py-1.5 font-bold text-slate-900 dark:text-white border-r border-slate-200/60 dark:border-white/5 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.05)] truncate max-w-[200px]">
                          <div className="flex items-center gap-1.5">
                            <span>{emp.name}</span>
                            {emp.newJoiner && (
                              <span className="px-1.5 py-0.2 rounded text-[8px] font-mono font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                                NEW
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-center text-slate-500 dark:text-slate-400 text-[10.5px] truncate max-w-[120px]">
                          {emp.desig || 'Staff'}
                        </td>
                        <td className="px-2 py-1.5 text-center text-slate-500 dark:text-slate-400 font-mono text-[10.5px]">
                          {emp.loc || 'HQ'}
                        </td>

                        {/* Days 1 to 31 */}
                        {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                          const isSun = sundays.includes(day);
                          const isToday = day === currentActiveDay && selectedMonthIdx === ACTIVE_MONTH_IDX && Number(curMonth.year) === Number(CURRENT_YEAR);
                          const punchCode = (emp.days && emp.days[String(day)]) || '';
                          const isLocked = isCellLockedForEdit(emp, curMonth.year, selectedMonthIdx, day);
                          const dayDetail = (emp.dayDetails && (emp.dayDetails[String(day)] || emp.dayDetails[day])) || null;
                          const effectiveStatus = punchCode || (isSun ? 'WO' : 'P');

                          let cellTitle = `${emp.name} • Day ${day} (${curMonth.short}): ${effectiveStatus}`;
                          if (dayDetail && (dayDetail.inTime || dayDetail.outTime)) {
                            const parts = [];
                            if (dayDetail.inTime) parts.push(`IN: ${dayDetail.inTime}`);
                            if (dayDetail.outTime) parts.push(`OUT: ${dayDetail.outTime}`);
                            if (dayDetail.duration) parts.push(`Dur: ${dayDetail.duration}`);
                            cellTitle += ` [${parts.join(' | ')}]`;
                          }
                          if (isLocked) cellTitle += ' (Protected by 14-day lock)';
                          else if (!canInlineEdit) cellTitle += ' (Read-only)';
                          else cellTitle += ' (Click to edit)';

                          return (
                            <td
                              key={day}
                              onClick={() => handleCellClick(emp, day)}
                              title={cellTitle}
                              className={`p-0.5 text-center border-r border-slate-100 dark:border-white/5 transition-all relative ${isLocked || !canInlineEdit ? 'opacity-85' : 'cursor-pointer hover:ring-2 hover:ring-indigo-400/50 hover:z-10'
                                } ${isToday ? 'bg-rose-50/40 dark:bg-rose-950/20' : ''}`}
                            >
                              <div
                                className={`w-full py-0.5 px-0.5 rounded text-[10.5px] font-mono uppercase flex flex-col items-center justify-center min-h-[26px] ${getStatusBg(
                                  punchCode,
                                  isSun
                                )}`}
                              >
                                <span className="leading-tight">{effectiveStatus}</span>
                                {dayDetail && dayDetail.inTime && (
                                  <span className="text-[7.5px] opacity-75 font-normal tracking-tight -mt-0.5 leading-none">
                                    {dayDetail.inTime}
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        })}

                        {/* Summary Columns */}
                        <td className="px-2 py-1.5 text-center font-mono font-bold text-amber-600 dark:text-amber-400 bg-amber-50/40 dark:bg-amber-950/20 border-l border-slate-200 dark:border-white/10">
                          {emp.late || 0}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono font-bold text-rose-600 dark:text-rose-400 bg-rose-50/40 dark:bg-rose-950/20 border-r border-slate-200 dark:border-white/10">
                          {emp.latCut || 0}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono text-slate-600 dark:text-slate-400">
                          {emp.se || 0}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono font-bold text-rose-600 dark:text-rose-400">
                          {emp.ab || 0}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono text-sky-600 dark:text-sky-400">
                          {emp.ot || 0}
                        </td>
                        <td className="px-2 py-1.5 text-center font-mono font-black text-emerald-600 dark:text-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs">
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

      {/* ================= INLINE CELL EDIT POPOVER ================= */}
      {editingCell && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-xs">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl p-5 max-w-sm w-full space-y-4 animate-popover">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-2.5">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  Edit Attendance Punch
                </h4>
                <p className="text-[11px] text-slate-400">
                  {editingCell.empName} &bull; Day {editingCell.day} ({curMonth.short})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="w-7 h-7 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center text-slate-400 cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {/* Recorded Biometric Punch Details */}
            {editingCell.dayDetail && (editingCell.dayDetail.inTime || editingCell.dayDetail.outTime || editingCell.dayDetail.duration) && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200/70 dark:border-white/10 space-y-1.5 text-xs font-mono">
                <div className="text-[10px] uppercase font-bold text-slate-400 flex items-center justify-between">
                  <span>Biometric Punch Record:</span>
                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 font-bold">PostgreSQL</span>
                </div>
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-slate-500">First Punch (IN):</span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">{editingCell.dayDetail.inTime || '—'}</span>
                </div>
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-slate-500">Last Punch (OUT):</span>
                  <span className="font-bold text-sky-600 dark:text-sky-400">{editingCell.dayDetail.outTime || '— (Missing)'}</span>
                </div>
                {editingCell.dayDetail.duration && (
                  <div className="flex justify-between items-center text-[11px] border-t border-slate-200/50 dark:border-white/5 pt-1">
                    <span className="text-slate-500">Worked Duration:</span>
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{editingCell.dayDetail.duration}</span>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                Attendance Code
              </label>
              <input
                type="text"
                value={editValue}
                onChange={(e) => setEditValue(e.target.value.toUpperCase())}
                placeholder="P, A, HD, WO, LT 09:45, EG 18:30..."
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono font-bold text-xs text-slate-900 dark:text-white uppercase focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
              />
            </div>

            {/* Quick Presets */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {['P', 'A', 'HD', 'WO', 'LT 09:45', 'EG 18:30', 'H', 'MP'].map(code => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setEditValue(code)}
                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 font-mono text-[10px] font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  {code}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-white/10">
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-white/10 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCell}
                className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition shadow-xs cursor-pointer"
              >
                Save Code
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
