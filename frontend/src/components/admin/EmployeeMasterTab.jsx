// Sub-tab 1: Master Employee Biometric Database
// Exact UI & interaction replication matching dashboard-v1.html lines 284886-294636 and 634258-636500

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { MONTHS, CURRENT_YEAR, ACTIVE_MONTH_IDX } from '../../utils/constants';
import {
  formatMasterDate,
  isEmployeeNewJoiner,
  getEmployeeKey,
  getEmployeeDayBiometric,
  formatMinToHHMM,
  isEmployeeInactive,
  normalizeLeftDateIso
} from '../../utils/dateHelpers';
import { exportMasterBiometricToExcel, canExportData } from '../../utils/excelService';
import { getEmployeeShiftMeta } from '../../utils/shiftHelpers';
import SpecialShiftTag from '../common/SpecialShiftTag';

export default function EmployeeMasterTab() {
  const {
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentActiveDay,
    currentOrgKey,
    currentOrgConfig,
    shifts,
    switchAdminTab
  } = useOrgStore();

  const { rules } = useRules();
  const { currentUser, hasRbacPermission } = useAuth();
  const { openModal, toast } = useModal();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['Admin', 'Owner', 'CEO'].includes(userRole);
  const canAddEmployee = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_addEmployee') : false);
  const canEditStaff = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'masterBio_editStaff') : false);

  // Local filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedBranch, setSelectedBranch] = useState('ALL');
  const [newJoinerOnly, setNewJoinerOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ACTIVE'); // 'ACTIVE' | 'INACTIVE' | 'ALL'
  const viewMode = '9row'; // Default and fixed 8-Row Detail view
  const [exporting, setExporting] = useState(false);

  const searchInputRef = useRef(null);

  // Keyboard shortcut ⌘K / Ctrl+K to focus search
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (searchInputRef.current) {
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Compute month properties
  const yearToUse = Number(selectedYear || CURRENT_YEAR);
  const isLeap = (yearToUse % 4 === 0 && (yearToUse % 100 !== 0 || yearToUse % 400 === 0));
  const monthObj = MONTHS[selectedMonthIdx] || { name: 'November', days: 30 };
  const daysInMonth = (selectedMonthIdx === 1) ? (isLeap ? 29 : 28) : (monthObj.days || 31);
  const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Unique departments and branches from roster
  const departments = useMemo(() => {
    const depts = new Set();
    allRosterEmployees.forEach(e => {
      const d = e._deptName || e.dept;
      if (d) depts.add(d);
    });
    return Array.from(depts).sort();
  }, [allRosterEmployees]);

  const branches = useMemo(() => {
    const locs = new Set();
    allRosterEmployees.forEach(e => {
      const l = e.loc;
      if (l) locs.add(l);
    });
    return Array.from(locs).sort();
  }, [allRosterEmployees]);

  const { activeCount, inactiveCount } = useMemo(() => {
    let act = 0;
    let inact = 0;
    allRosterEmployees.forEach(e => {
      if (isEmployeeInactive(e)) inact++;
      else act++;
    });
    return { activeCount: act, inactiveCount: inact };
  }, [allRosterEmployees]);

  // Filtered employees
  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allRosterEmployees.filter(emp => {
      const inactive = isEmployeeInactive(emp);
      if (statusFilter === 'ACTIVE' && inactive) return false;
      if (statusFilter === 'INACTIVE' && !inactive) return false;
      if (newJoinerOnly && !isEmployeeNewJoiner(emp, selectedMonthIdx, rules)) {
        return false;
      }
      if (selectedDept !== 'ALL') {
        const d = emp._deptName || emp.dept;
        if (d !== selectedDept) return false;
      }
      if (selectedBranch !== 'ALL') {
        const l = emp.loc || 'HQ';
        if (l !== selectedBranch) return false;
      }
      if (q) {
        const hay = `${emp.name || ''} ${emp.punc || ''} ${emp.desig || ''} ${emp._deptName || emp.dept || ''} ${emp.loc || ''} ${emp.phone || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRosterEmployees, searchQuery, selectedDept, selectedBranch, newJoinerOnly, statusFilter, selectedMonthIdx, rules]);

  // Real-time telemetry metrics
  const totalNewJoiners = useMemo(() => {
    return allRosterEmployees.filter(e => isEmployeeNewJoiner(e, selectedMonthIdx, rules)).length;
  }, [allRosterEmployees, selectedMonthIdx, rules]);

  const { totalLateEvents, totalOtMinutes, totalActiveOverrides } = useMemo(() => {
    let lateCount = 0;
    let otMins = 0;
    let overridesCount = 0;

    allRosterEmployees.forEach(emp => {
      if (typeof emp.late === 'number') lateCount += emp.late;
      if (typeof emp.ot === 'number') otMins += Math.round(emp.ot * 60);
      if (emp.masterOverrides && Object.keys(emp.masterOverrides).length > 0) {
        overridesCount++;
      }
    });

    return {
      totalLateEvents: lateCount,
      totalOtMinutes: otMins,
      totalActiveOverrides: overridesCount
    };
  }, [allRosterEmployees]);

  const handleExport = async () => {
    try {
      setExporting(true);
      toast('Generating formatted Employee Master report…', 'info');
      await exportMasterBiometricToExcel({
        allEmps: filteredEmployees.length ? filteredEmployees : allRosterEmployees,
        selectedMonthIdx,
        selectedYear: yearToUse,
        currentOrgKey,
        orgLabel: currentOrgConfig?.label || 'Yash Honda',
        rules
      });
      toast('Export completed successfully!', 'success');
    } catch (err) {
      toast('Export error: ' + err.message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const maxNjDays = (rules && rules.newJoinerDays) ? Number(rules.newJoinerDays) : 60;
  const monthName = monthObj.name || 'November';

  return (
    <div id="admin-pane-master" className="flex-1 flex flex-col overflow-hidden relative rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm">
      <div id="module-master-biometric" className="flex-1 flex flex-col overflow-hidden relative">
        {/* ================= STAGE TIER 1: VIEW TITLE & REAL-TIME TELEMETRY DECK ================= */}
        <div
          className="px-3 md:px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-white/10 shrink-0 flex flex-col md:flex-row md:items-center md:justify-between gap-3 shadow-2xs"
        >
          {/* Left: Title & Subtitle */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shadow-2xs shrink-0">
              <i className="fa-solid fa-fingerprint text-base"></i>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1
                  className="font-extrabold text-slate-900 dark:text-white tracking-tight"
                  style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
                >
                  Employee Master
                </h1>
              </div>
            </div>
          </div>
        </div>

        {/* ================= STAGE TIER 2: DEDICATED CONTROL & FILTER TOOLBAR ================= */}
        <div className="px-3 md:px-6 py-2.5 bg-slate-50/90 dark:bg-slate-800/80 border-b border-slate-200/80 dark:border-white/10 shrink-0 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          {/* Left: Search & Filter Controls */}
          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
            {/* Search input */}
            <div className="relative w-full sm:w-72">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"></i>
              <input
                ref={searchInputRef}
                id="master-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by name, punch #, role…"
                className="w-full pl-8 pr-12 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-lg text-xs font-medium text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500/60 shadow-2xs transition"
              />
              <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-800 text-[9px] font-mono text-slate-400 font-semibold">
                ⌘K
              </kbd>
            </div>

            {/* Department filter */}
            <div className="relative flex-1 sm:flex-none min-w-0">
              <select
                id="master-dept-filter"
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
                className="w-full appearance-none bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-lg pl-3 pr-8 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none focus:border-indigo-500/50 shadow-2xs transition"
              >
                <option value="ALL">All Departments ({departments.length})</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <i className="fa-solid fa-chevron-down absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-[8px] pointer-events-none"></i>
            </div>

            {/* Branch filter */}
            <div className="relative flex-1 sm:flex-none min-w-0">
              <select
                id="master-branch-filter"
                value={selectedBranch}
                onChange={(e) => setSelectedBranch(e.target.value)}
                className="w-full appearance-none bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/10 rounded-lg pl-3 pr-8 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none focus:border-indigo-500/50 shadow-2xs transition"
              >
                <option value="ALL">All Branches ({branches.length})</option>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
              <i className="fa-solid fa-chevron-down absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-[8px] pointer-events-none"></i>
            </div>

            {/* New Joiner Filter Toggle */}
            <button
              id="master-btn-newjoiners"
              type="button"
              onClick={() => setNewJoinerOnly(!newJoinerOnly)}
              style={{
                backgroundColor: newJoinerOnly ? '#FEF2F2' : '#FFFFFF',
                color: '#DC2626',
                border: '1.5px solid #DC2626'
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold shadow-2xs transition cursor-pointer hover:bg-red-50/70"
              title={`Filter New Joiners joined within ≤${maxNjDays} days`}
            >
              <i style={{ color: '#DC2626' }} className="fa-solid fa-sparkles text-[10px]"></i>
              <span>New Joiners</span>
              <span
                id="master-newjoiner-count-pill"
                style={{
                  backgroundColor: newJoinerOnly ? '#DC2626' : '#FEF2F2',
                  color: newJoinerOnly ? '#FFFFFF' : '#DC2626',
                  border: '1px solid #FECACA'
                }}
                className="ml-0.5 px-1.5 py-0.2 rounded font-mono text-[9.5px] font-bold"
              >
                {totalNewJoiners}
              </span>
            </button>

            {/* Active / Inactive / All Staff Toggle */}
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 p-0.5 shadow-2xs">
              {[
                { key: 'ACTIVE', label: `Active (${activeCount})`, activeCls: 'bg-emerald-600 text-white' },
                { key: 'INACTIVE', label: `Inactive (${inactiveCount})`, activeCls: 'bg-rose-600 text-white' },
                { key: 'ALL', label: `All (${allRosterEmployees.length})`, activeCls: 'bg-slate-800 text-white dark:bg-white dark:text-slate-900' }
              ].map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                    statusFilter === tab.key
                      ? tab.activeCls
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Right: Primary Actions */}
          <div className="flex items-center gap-2.5 ml-auto shrink-0">
            {canExportData(userRole) && (
              <button
                type="button"
                disabled={exporting}
                onClick={handleExport}
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#B91C1C',
                  border: '1px solid #FECACA',
                  height: '34px'
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold hover:bg-red-50 shadow-2xs transition cursor-pointer whitespace-nowrap disabled:opacity-50"
                title="Export Employee Master Biometric Register to Excel (.xlsx)"
              >
                <i className={`fa-solid ${exporting ? 'fa-spinner fa-spin' : 'fa-file-excel'} text-[11px]`}></i>
                <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
              </button>
            )}
            {/* + Add Employee button */}
            {canAddEmployee && (
              <button
                type="button"
                onClick={() => openModal('addEmployeeModal')}
                style={{
                  backgroundColor: '#DC2626',
                  color: '#FFFFFF',
                  height: '34px'
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-bold hover:opacity-95 shadow-2xs transition cursor-pointer whitespace-nowrap"
                title="Add New Employee to Roster"
              >
                <i className="fa-solid fa-user-plus text-[10px]"></i>
                <span>Add Employee</span>
              </button>
            )}
          </div>
        </div>

        {/* ================= STAGE TIER 3: MAIN TABLE VIEWPORT ================= */}
        <div
          id="master-table-container"
          className="flex-1 overflow-auto custom-scrollbar relative bg-white dark:bg-honda-surfaceDark min-h-[500px]"
        >
          {filteredEmployees.length === 0 ? (
            <div className="p-16 text-center text-slate-400 dark:text-slate-500">
              <i className="fa-solid fa-fingerprint text-4xl mb-3 opacity-30"></i>
              <p className="font-semibold text-sm text-slate-600 dark:text-slate-300">
                No employees match current filters.
              </p>
              <p className="text-xs mt-1 text-slate-400 dark:text-slate-500">
                Try resetting the search query, department, or New Joiner filter.
              </p>
              {(searchQuery || selectedDept !== 'ALL' || selectedBranch !== 'ALL' || newJoinerOnly || statusFilter !== 'ACTIVE') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedDept('ALL');
                    setSelectedBranch('ALL');
                    setNewJoinerOnly(false);
                    setStatusFilter('ALL');
                  }}
                  className="mt-4 px-4 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800/50 text-xs font-bold hover:bg-indigo-100 transition cursor-pointer"
                >
                  Show All Employees
                </button>
              )}
            </div>
          ) : (
            <table className="mb-table w-max min-w-full text-slate-700 dark:text-slate-200 bg-white dark:bg-honda-cardDark">
              {/* THEAD */}
              <thead>
                <tr className="mb-th-sticky">
                  <th
                    className="mb-th-sticky mb-freeze-sl py-2.5 px-2 text-center font-semibold text-slate-500 uppercase tracking-wider"
                    style={{ left: 0, minWidth: 40, width: 40, maxWidth: 40 }}
                  >
                    Sr
                  </th>
                  <th
                    className={`mb-th-sticky mb-freeze-name ${viewMode === 'compact' ? 'mb-compact-name-freeze' : ''} py-2.5 px-3 text-left font-semibold text-slate-700 dark:text-slate-200 uppercase tracking-wider`}
                    style={{ left: 40, minWidth: 280, width: 280, maxWidth: 280 }}
                  >
                    <div className="flex items-center justify-between">
                      <span>Particulars / Employee Master</span>
                      <span className="text-[8.5px] font-mono font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-50/90 dark:bg-indigo-950/60 px-1.5 py-0.5 rounded border border-indigo-200/50 tracking-wider">
                        DOJ &bull; DOB &bull; SHIFT
                      </span>
                    </div>
                  </th>
                  {viewMode === '9row' && (
                    <th
                      className="mb-th-sticky mb-freeze-metric py-2.5 px-2 text-center font-semibold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider whitespace-nowrap"
                      style={{ left: 320, minWidth: 115, width: 115, maxWidth: 115 }}
                    >
                      Metric
                    </th>
                  )}

                  {/* Day Columns (1..daysInMonth) */}
                  {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                    const dt = new Date(yearToUse, selectedMonthIdx, d);
                    const dow = DOW_NAMES[dt.getDay()];
                    const isSun = dt.getDay() === 0;
                    const isToday = selectedMonthIdx === ACTIVE_MONTH_IDX && d === currentActiveDay;
                    const thBg = isToday
                      ? 'bg-indigo-100 dark:bg-indigo-950/60 ring-1 ring-indigo-500/40'
                      : isSun
                        ? 'bg-rose-50/70 dark:bg-rose-950/30'
                        : '';
                    return (
                      <th
                        key={d}
                        className={`mb-th-sticky py-1.5 px-1 text-center min-w-[58px] ${thBg}`}
                      >
                        <div
                          className={`font-bold text-[11px] ${isToday ? 'text-indigo-700 dark:text-indigo-300 font-extrabold' : ''
                            }`}
                        >
                          {d}
                        </div>
                        <div
                          className={`text-[9px] font-semibold uppercase ${isSun ? 'text-rose-500 font-bold' : 'text-slate-400'
                            }`}
                        >
                          {dow}
                        </div>
                      </th>
                    );
                  })}

                  {/* Totals Columns */}
                  <th
                    className="mb-th-sticky py-2.5 px-2 text-center font-semibold text-emerald-700 dark:text-emerald-300 uppercase tracking-wider w-[42px]"
                    title="Present Days"
                  >
                    P
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2 text-center font-semibold text-slate-500 uppercase tracking-wider w-[42px]"
                    title="Weekly Off"
                  >
                    WO
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2 text-center font-semibold text-rose-600 uppercase tracking-wider w-[42px]"
                    title="Absent Days"
                  >
                    A
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2 text-center font-semibold text-amber-600 uppercase tracking-wider w-[42px]"
                    title="Half Days"
                  >
                    HD
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2.5 text-center font-semibold text-amber-600 uppercase tracking-wider w-[80px]"
                    title="Late Days & Minutes"
                  >
                    Late
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2.5 text-center font-semibold text-orange-600 uppercase tracking-wider w-[80px]"
                    title="Early Leave Days & Minutes"
                  >
                    Early
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2.5 text-center font-semibold text-purple-600 uppercase tracking-wider w-[65px]"
                    title="Overtime Hours"
                  >
                    OT
                  </th>
                  <th
                    className="mb-th-sticky py-2.5 px-2.5 text-center font-semibold text-cyan-600 uppercase tracking-wider w-[75px]"
                    title="Total Working Hours"
                  >
                    Tot Dur
                  </th>
                </tr>
              </thead>

              {/* TBODY */}
              <tbody>
                {filteredEmployees.map((emp, empIdx) => {
                  const isNj = isEmployeeNewJoiner(emp, selectedMonthIdx, rules);
                  const rowBg =
                    empIdx % 2 === 0
                      ? 'bg-white dark:bg-honda-cardDark'
                      : 'bg-slate-50/50 dark:bg-white/[0.015]';

                  // Precompute daily punches and totals
                  const punches = {};
                  let pDays = 0,
                    woDays = 0,
                    aDays = 0,
                    hdDays = 0;
                  let lateDays = 0,
                    lateMins = 0,
                    earlyDays = 0,
                    earlyMins = 0;
                  let otMins = 0,
                    totWorkMins = 0;

                  for (let d = 1; d <= daysInMonth; d++) {
                    const p = getEmployeeDayBiometric(emp, d, rules);
                    punches[d] = p;
                    const st = String(p.status || '').toUpperCase();
                    if (/\b(P|PRESENT|LT|EG|NJ|FLEX|FILD)\b/i.test(st)) pDays++;
                    if (/\b(WO|SWO|SUN|OFF)\b/i.test(st)) woDays++;
                    if (/\b(A|ABSENT|LOP|DA)\b/i.test(st)) aDays++;
                    if (/\b(HD|HALF|H\b|SE)\b/i.test(st)) hdDays++;
                    if (p.lateMin > 0) {
                      lateDays++;
                      lateMins += p.lateMin;
                    }
                    if (p.earlyMin > 0) {
                      earlyDays++;
                      earlyMins += p.earlyMin;
                    }
                    if (p.otMin > 0) {
                      otMins += p.otMin;
                    }
                    if (p.duration && p.duration.includes(':')) {
                      const parts = p.duration.split(':');
                      totWorkMins += (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
                    } else if (pDays > 0 && /\b(P|PRESENT|LT|EG|NJ|FLEX)\b/i.test(st)) {
                      totWorkMins += 480; // 8 hours default
                    }
                  }

                  const lateDisplay =
                    lateDays > 0 ? (
                      <div>
                        <span className="font-bold text-amber-600">{lateDays}d</span>
                        <div className="text-[9px] text-slate-400 font-mono">{lateMins}m</div>
                      </div>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">-</span>
                    );

                  const earlyDisplay =
                    earlyDays > 0 ? (
                      <div>
                        <span className="font-bold text-rose-600">{earlyDays}d</span>
                        <div className="text-[9px] text-slate-400 font-mono">{earlyMins}m</div>
                      </div>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">-</span>
                    );

                  const otDisplay =
                    otMins > 0 || (emp.ot || 0) > 0 ? (
                      <span className="font-bold text-purple-600">
                        {otMins > 0 ? formatMinToHHMM(otMins) : `${emp.ot}h`}
                      </span>
                    ) : (
                      <span className="text-slate-300 dark:text-slate-700">-</span>
                    );

                  const totDurDisplay = (
                    <span className="font-bold text-cyan-600 font-mono">
                      {Math.floor(totWorkMins / 60)}h
                    </span>
                  );

                  if (viewMode === '9row') {
                    // 8 ROWS PER EMPLOYEE (Detail Biometric View)
                    const metricRows = [
                      {
                        key: 'inTime',
                        label: 'In Time',
                        badge: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/20'
                      },
                      {
                        key: 'outTime',
                        label: 'Out Time',
                        badge: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/20'
                      },
                      {
                        key: 'status',
                        label: 'Status',
                        badge: 'bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-200'
                      },
                      {
                        key: 'duration',
                        label: 'Duration',
                        badge: 'text-indigo-600 dark:text-indigo-400 font-mono font-bold'
                      },
                      {
                        key: 'lateHour',
                        label: 'Late Hour',
                        badge: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500/20'
                      },
                      {
                        key: 'earlyHour',
                        label: 'Early Hour',
                        badge: 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 ring-1 ring-rose-500/20'
                      },
                      {
                        key: 'otDuration',
                        label: 'OT Duration',
                        badge: 'bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 ring-1 ring-purple-500/20'
                      },
                      {
                        key: 'totDuration',
                        label: 'Tot Duration',
                        badge: 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 ring-1 ring-cyan-500/20 font-mono font-bold'
                      }
                    ];

                    return metricRows.map((m, rIdx) => {
                      const isFirst = rIdx === 0;
                      const isLast = rIdx === metricRows.length - 1;
                      const rowClass = `${isLast ? 'mb-row-group-end ' : ''}${rowBg}`;

                      return (
                        <tr key={`${getEmployeeKey(emp)}-${m.key}`} className={rowClass}>
                          {isFirst && (
                            <td
                              rowSpan={8}
                              className="mb-freeze-sl py-2 px-2 text-center font-mono text-slate-400 font-semibold align-middle"
                              style={{ left: 0, minWidth: 40, width: 40, maxWidth: 40 }}
                            >
                              {emp.sl || empIdx + 1}
                            </td>
                          )}

                          {isFirst && (
                            <td
                              rowSpan={8}
                              className="mb-freeze-name py-2 px-3 align-middle"
                              style={{ left: 40, minWidth: 280, width: 280, maxWidth: 280 }}
                            >
                              <div
                                onClick={() => openModal('staffOverrideEditModal', { employee: emp })}
                                className="font-bold text-[12px] text-slate-900 dark:text-white leading-tight truncate cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline flex items-center gap-1"
                                title="Click to view & edit employee details"
                              >
                                <span>{emp.name}</span>
                                <i className="fa-solid fa-arrow-up-right-from-square text-[8px] text-slate-400"></i>
                              </div>

                              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                                <span className="px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                                  #{emp.punc || '—'}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 ring-1 ring-rose-200/60 dark:ring-rose-800/40">
                                  {emp.loc || 'HQ'}
                                </span>
                                {isNj && (
                                  <span
                                    className="inline-flex items-center gap-0.5 text-[8.5px] font-semibold uppercase tracking-wider px-1.5 py-[1px] rounded-full bg-cyan-600 text-white shadow-sm align-middle"
                                    title="Newly joined staff"
                                  >
                                    NEW
                                  </span>
                                )}
                                {isEmployeeInactive(emp) && (() => {
                                  const lIso = normalizeLeftDateIso(emp);
                                  return (
                                    <span
                                      className="inline-flex items-center gap-0.5 text-[8.5px] font-bold uppercase tracking-wider px-1.5 py-[1px] rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 ring-1 ring-rose-300/60 align-middle"
                                      title={`Account deactivated${lIso ? ` • Last Working Day: ${lIso}` : ''}`}
                                    >
                                      Inactive{lIso ? ` • ${formatMasterDate(lIso)}` : ''}
                                    </span>
                                  );
                                })()}
                                <span
                                  className="text-[9.5px] text-slate-500 dark:text-slate-400 font-medium truncate max-w-[140px]"
                                  title={`${emp.desig || ''} • ${emp._deptName || emp.dept || ''}`}
                                >
                                  {emp.desig || 'Staff'} &bull; {emp._deptName || emp.dept || 'General'}
                                </span>
                              </div>

                              {/* Master Fields Row 1: DOJ & DOB */}
                              <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                                <span
                                  className="inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[9px] font-medium bg-blue-50/80 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/20"
                                  title={`Date of Joining: ${emp.doj || '—'}`}
                                >
                                  <i className="fa-regular fa-calendar-check text-[8px] mr-1 text-blue-500"></i>
                                  DOJ:{' '}
                                  <span className="ml-0.5 font-semibold text-blue-800 dark:text-blue-200">
                                    {formatMasterDate(emp.doj)}
                                  </span>
                                </span>
                                <span
                                  className="inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[9px] font-medium bg-purple-50/80 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 ring-1 ring-purple-500/20"
                                  title={`Date of Birth: ${emp.dob || '—'}`}
                                >
                                  <i className="fa-solid fa-cake-candles text-[8px] mr-1 text-purple-500"></i>
                                  DOB:{' '}
                                  <span className="ml-0.5 font-semibold text-purple-800 dark:text-purple-200">
                                    {formatMasterDate(emp.dob)}
                                  </span>
                                </span>
                              </div>

                              {/* Master Fields Row 2: Shift Timing, Duration & Dynamic Shift Status */}
                              {(() => {
                                const shiftMeta = getEmployeeShiftMeta(emp, shifts);
                                return (
                              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                                <span
                                  className="inline-flex items-center px-2 py-0.5 rounded font-mono text-[9.5px] font-semibold bg-amber-50/90 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/25"
                                  title={`Assigned Shift: ${emp.shift || '09:30 - 18:30'} (${shiftMeta.hoursLabel} Required Duration${shiftMeta.isSpecial ? ' • Special Shift' : ''})`}
                                >
                                  <i className="fa-solid fa-clock text-[8.5px] mr-1 text-amber-600 dark:text-amber-400"></i>
                                  Shift:{' '}
                                  <span className="ml-0.5 font-medium uppercase tracking-tight">
                                    {emp.shift || '09:30 - 18:30'}
                                  </span>
                                  {Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 1 && (
                                    <span
                                      className="ml-1 px-1 py-0.2 rounded bg-amber-200/70 dark:bg-amber-800/60 text-amber-900 dark:text-amber-100 text-[8.5px] font-bold"
                                      title={emp.assignedShifts.map(a => {
                                        const s = (shifts || []).find(x => x.shift_id === a.shiftId);
                                        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                                        const daysStr = Array.isArray(a.applicableDays) && a.applicableDays.length < 7
                                          ? ` (${a.applicableDays.map(d => dayNames[d]).join(',')})`
                                          : '';
                                        return `${s ? `${s.name} ${s.start_time}-${s.end_time}` : a.shiftId}${daysStr}`;
                                      }).join(' | ')}
                                    >
                                      +{emp.assignedShifts.length - 1}
                                    </span>
                                  )}
                                  <span className="ml-1 text-[8.5px] text-amber-600 dark:text-amber-400 font-bold">&bull; {shiftMeta.hoursLabel}</span>
                                </span>

                                {shiftMeta.isSpecial && <SpecialShiftTag size="xs" />}

                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[8.5px] font-bold ${emp.isDynamicShift
                                    ? 'bg-purple-100 dark:bg-purple-950/80 text-purple-800 dark:text-purple-300 ring-1 ring-purple-500/30'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                    }`}
                                  title={emp.isDynamicShift ? 'Assigned to individual dynamic shift' : 'Follows organization default shift policy'}
                                >
                                  {emp.isDynamicShift ? 'Dynamic: YES' : 'Dynamic: NO (Default)'}
                                </span>

                                {emp.source && (
                                  <span
                                    className="inline-flex items-center px-1.5 py-0.5 rounded text-[8.5px] font-medium bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-400"
                                    title={`Recruitment Source: ${emp.source}`}
                                  >
                                    <i className="fa-solid fa-user-tag text-[7.5px] mr-1 opacity-70"></i>
                                    {emp.source}
                                  </span>
                                )}
                              </div>
                                );
                              })()}

                              {/* Master Fields Row 3: Phone & Emergency Contact */}
                              {(emp.phone || emp.emeContact) && (
                                <div className="flex items-center gap-2 mt-1 text-[8.5px] text-slate-500 dark:text-slate-400 font-mono flex-wrap">
                                  {emp.phone && (
                                    <a
                                      href={`tel:${emp.phone}`}
                                      className="inline-flex items-center gap-1 hover:text-emerald-600 dark:hover:text-emerald-400 font-semibold"
                                      title={`Phone: ${emp.phone}`}
                                    >
                                      <i className="fa-solid fa-phone text-[7.5px] text-emerald-500"></i>
                                      {emp.phone}
                                    </a>
                                  )}
                                  {emp.emeContact && (
                                    <span
                                      className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-medium"
                                      title={`Emergency Contact: ${emp.emePerson || 'Emergency'} (${emp.emeContact})`}
                                    >
                                      <i className="fa-solid fa-heart-pulse text-[7.5px]"></i>
                                      {emp.emePerson ? `${emp.emePerson}: ` : ''}
                                      {emp.emeContact}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          )}

                          {/* Metric Column */}
                          <td
                            className={`mb-freeze-metric py-1 px-2 text-center align-middle whitespace-nowrap ${rowBg} ${isLast ? 'mb-row-group-end' : ''
                              }`}
                            style={{ left: 320, minWidth: 115, width: 115, maxWidth: 115 }}
                          >
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap ${m.badge}`}
                            >
                              {m.label}
                            </span>
                          </td>

                          {/* Day Cells (1..daysInMonth) */}
                          {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                            const dt = new Date(yearToUse, selectedMonthIdx, d);
                            const isSun = dt.getDay() === 0;
                            const isToday = selectedMonthIdx === ACTIVE_MONTH_IDX && d === currentActiveDay;
                            const dayBg = isToday
                              ? 'bg-indigo-50/50 dark:bg-indigo-950/20'
                              : isSun
                                ? 'bg-slate-50/60 dark:bg-white/[0.01]'
                                : '';
                            const p = punches[d] || {};
                            const val = p[m.key] || '';

                            let content = <span className="text-slate-300 dark:text-slate-700">-</span>;

                            if (val && val !== '-') {
                              if (m.key === 'status') {
                                const sUpper = String(val).toUpperCase();
                                let pillCls = 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300';
                                if (/\b(P|PRESENT|NJ)\b/i.test(sUpper)) {
                                  pillCls = 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold';
                                } else if (/\b(WO|SWO|SUN)\b/i.test(sUpper)) {
                                  pillCls = 'bg-slate-100 dark:bg-white/5 text-slate-400';
                                } else if (/\b(A|ABSENT|LOP|DA)\b/i.test(sUpper)) {
                                  pillCls = 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-semibold';
                                } else if (/\bLT/i.test(sUpper)) {
                                  pillCls = 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold';
                                } else if (/\bEG/i.test(sUpper)) {
                                  pillCls = 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300 font-semibold';
                                } else if (sUpper === 'LEFT') {
                                  pillCls = 'bg-slate-200/90 dark:bg-white/10 text-slate-600 dark:text-slate-300 font-bold';
                                } else if (/\b(HD|H\b|SE)\b/i.test(sUpper)) {
                                  pillCls = 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-semibold';
                                }
                                content = (
                                  <span className={`px-1 py-0.2 rounded text-[9px] ${pillCls}`}>
                                    {val}
                                  </span>
                                );
                              } else if (m.key === 'lateHour' && val) {
                                content = (
                                  <span className="text-amber-600 dark:text-amber-400 font-bold">
                                    {val}
                                  </span>
                                );
                              } else if (m.key === 'earlyHour' && val) {
                                content = (
                                  <span className="text-rose-600 dark:text-rose-400 font-bold">
                                    {val}
                                  </span>
                                );
                              } else if (m.key === 'otDuration' && val) {
                                content = (
                                  <span className="text-purple-600 dark:text-purple-400 font-bold">
                                    {val}
                                  </span>
                                );
                              } else {
                                content = (
                                  <span className="text-slate-700 dark:text-slate-200">{val}</span>
                                );
                              }
                            }

                            return (
                              <td
                                key={d}
                                className={`py-1 px-1 text-center font-mono text-[10px] align-middle ${dayBg} ${isLast ? 'mb-row-group-end' : ''
                                  }`}
                              >
                                {content}
                              </td>
                            );
                          })}

                          {/* Totals Summary (rowspan 8 on first row) */}
                          {isFirst && (
                            <>
                              <td
                                rowSpan={8}
                                className={`py-2 px-1 text-center font-bold text-emerald-600 align-middle ${rowBg}`}
                              >
                                {pDays}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-1 text-center font-semibold text-slate-500 align-middle ${rowBg}`}
                              >
                                {woDays}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-1 text-center font-bold text-rose-600 align-middle ${rowBg}`}
                              >
                                {aDays || <span className="text-slate-300 dark:text-slate-700">-</span>}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-1 text-center font-semibold text-amber-600 align-middle ${rowBg}`}
                              >
                                {hdDays || <span className="text-slate-300 dark:text-slate-700">-</span>}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-2 text-center align-middle ${rowBg}`}
                              >
                                {lateDisplay}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-2 text-center align-middle ${rowBg}`}
                              >
                                {earlyDisplay}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-2 text-center align-middle ${rowBg}`}
                              >
                                {otDisplay}
                              </td>
                              <td
                                rowSpan={8}
                                className={`py-2 px-2 text-center align-middle ${rowBg}`}
                              >
                                {totDurDisplay}
                              </td>
                            </>
                          )}
                        </tr>
                      );
                    });
                  } else {
                    // COMPACT VIEW: 1 ROW PER EMPLOYEE
                    return (
                      <tr
                        key={getEmployeeKey(emp)}
                        className={`${rowBg} hover:bg-slate-100/70 dark:hover:bg-white/[0.04] transition border-b border-slate-100 dark:border-white/5`}
                      >
                        <td
                          className="mb-freeze-sl py-2.5 px-2 text-center font-mono text-slate-400 font-semibold"
                          style={{ left: 0, minWidth: 40, width: 40, maxWidth: 40 }}
                        >
                          {emp.sl || empIdx + 1}
                        </td>
                        <td
                          className="mb-freeze-name mb-compact-name-freeze py-2 px-3 align-middle"
                          style={{ left: 40, minWidth: 280, width: 280, maxWidth: 280 }}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div
                              onClick={() => openModal('staffOverrideEditModal', { employee: emp })}
                              className="font-bold text-[11.5px] text-slate-900 dark:text-white truncate cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline flex items-center gap-1"
                              title={emp.name}
                            >
                              <span>{emp.name}</span>
                              <i className="fa-solid fa-arrow-up-right-from-square text-[7.5px] text-slate-400"></i>
                            </div>
                            <span className="px-1.5 py-0.2 rounded font-mono text-[8.5px] font-medium bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300 shrink-0">
                              #{emp.punc || '—'}
                            </span>
                          </div>
                          <div className="text-[9.5px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5">
                            {emp.desig || 'Staff'} &bull; {emp._deptName || emp.dept || 'General'} &bull;{' '}
                            <span className="font-bold text-rose-600 dark:text-rose-400 font-mono">
                              {emp.loc || 'HQ'}
                            </span>
                            {isNj && (
                              <span className="ml-1 inline-flex items-center gap-0.5 text-[8px] font-semibold uppercase tracking-wider px-1 py-[0.5px] rounded bg-cyan-600 text-white">
                                NEW
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[8.5px] font-mono">
                            <span
                              className="px-1 py-0.2 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/20"
                              title="DOJ"
                            >
                              <i className="fa-regular fa-calendar-check text-[7.5px] mr-0.5"></i>
                              DOJ: {formatMasterDate(emp.doj)}
                            </span>
                            <span
                              className="px-1 py-0.2 rounded bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 ring-1 ring-purple-500/20"
                              title="DOB"
                            >
                              <i className="fa-solid fa-cake-candles text-[7.5px] mr-0.5"></i>
                              DOB: {formatMasterDate(emp.dob)}
                            </span>
                            {(() => {
                              const compactShiftMeta = getEmployeeShiftMeta(emp, shifts);
                              return (
                                <>
                                  <span
                                    className="px-1.5 py-0.2 rounded font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 ring-1 ring-amber-500/20"
                                    title={`Shift: ${emp.shift || '09:30 - 18:30'} (${compactShiftMeta.hoursLabel}${compactShiftMeta.isSpecial ? ' • Special Shift' : ''})`}
                                  >
                                    <i className="fa-solid fa-clock text-[7.5px] mr-0.5"></i>
                                    {emp.shift || '09:30 - 18:30'}
                                    {Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 1 && (
                                      <span
                                        className="ml-1 px-1 rounded bg-amber-200/70 dark:bg-amber-800/60 text-[7px] font-bold"
                                        title={emp.assignedShifts.map(a => {
                                          const s = (shifts || []).find(x => x.shift_id === a.shiftId);
                                          const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
                                          const daysStr = Array.isArray(a.applicableDays) && a.applicableDays.length < 7
                                            ? ` (${a.applicableDays.map(d => dayNames[d]).join(',')})`
                                            : '';
                                          return `${s ? `${s.name} ${s.start_time}-${s.end_time}` : a.shiftId}${daysStr}`;
                                        }).join(' | ')}
                                      >
                                        +{emp.assignedShifts.length - 1}
                                      </span>
                                    )}
                                    {emp.isDynamicShift && (
                                      <span className="ml-1 text-[7px] font-bold text-purple-600 dark:text-purple-400 uppercase">Dyn</span>
                                    )}
                                  </span>
                                  {compactShiftMeta.isSpecial && <SpecialShiftTag size="xs" compact />}
                                </>
                              );
                            })()}
                            {emp.phone && (
                              <span className="text-slate-500 dark:text-slate-400 font-semibold">
                                <i className="fa-solid fa-phone text-[7.5px] text-emerald-500 mr-0.5"></i>
                                {emp.phone}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Day Pills */}
                        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                          const dt = new Date(yearToUse, selectedMonthIdx, d);
                          const isSun = dt.getDay() === 0;
                          const isToday = selectedMonthIdx === ACTIVE_MONTH_IDX && d === currentActiveDay;
                          const dayBg = isToday
                            ? 'bg-indigo-50/60 dark:bg-indigo-950/30'
                            : isSun
                              ? 'bg-slate-50/70 dark:bg-white/[0.01]'
                              : '';
                          const p = punches[d] || {};
                          const st = p.status || '-';
                          const sUpper = String(st).toUpperCase();

                          let pillCls = 'bg-slate-100 dark:bg-white/5 text-slate-400';
                          if (/\b(P|PRESENT|NJ)\b/i.test(sUpper)) {
                            pillCls = 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-semibold';
                          } else if (/\b(WO|SWO|SUN)\b/i.test(sUpper)) {
                            pillCls = 'bg-slate-100 dark:bg-white/5 text-slate-400';
                          } else if (/\b(A|ABSENT|LOP|DA)\b/i.test(sUpper)) {
                            pillCls = 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 font-semibold';
                          } else if (/\bLT/i.test(sUpper)) {
                            pillCls = 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-semibold';
                          } else if (/\bEG/i.test(sUpper)) {
                            pillCls = 'bg-orange-100 dark:bg-orange-950/70 text-orange-800 dark:text-orange-300 font-semibold';
                          } else if (/\b(HD|H\b|SE)\b/i.test(sUpper)) {
                            pillCls = 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold';
                          }

                          const tipTitle = `Day ${d}: ${st}${p.inTime ? ` | In: ${p.inTime}` : ''}${p.outTime ? ` | Out: ${p.outTime}` : ''
                            }${p.duration ? ` | Dur: ${p.duration}` : ''}`;

                          return (
                            <td
                              key={d}
                              className={`py-2 px-1 text-center font-mono text-[10px] align-middle ${dayBg}`}
                              title={tipTitle}
                            >
                              <span className={`px-1.5 py-0.5 rounded text-[9px] ${pillCls}`}>
                                {st}
                              </span>
                            </td>
                          );
                        })}

                        {/* Summary Columns */}
                        <td className="py-2 px-1 text-center font-bold text-emerald-600 align-middle">
                          {pDays}
                        </td>
                        <td className="py-2 px-1 text-center font-semibold text-slate-500 align-middle">
                          {woDays}
                        </td>
                        <td className="py-2 px-1 text-center font-bold text-rose-600 align-middle">
                          {aDays || <span className="text-slate-300 dark:text-slate-700">-</span>}
                        </td>
                        <td className="py-2 px-1 text-center font-semibold text-amber-600 align-middle">
                          {hdDays || <span className="text-slate-300 dark:text-slate-700">-</span>}
                        </td>
                        <td className="py-2 px-2 text-center align-middle">{lateDisplay}</td>
                        <td className="py-2 px-2 text-center align-middle">{earlyDisplay}</td>
                        <td className="py-2 px-2 text-center align-middle">{otDisplay}</td>
                        <td className="py-2 px-2 text-center align-middle">{totDurDisplay}</td>
                      </tr>
                    );
                  }
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
