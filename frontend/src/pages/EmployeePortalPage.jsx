// Employee Self-Service (ESS) PWA Portal matching dashboard-v1.html lines 3195-3385 & 1069720-1070500

import React, { useState, useMemo } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { useRules } from '../context/RulesContext';
import { useModal } from '../context/ModalContext';
import { MONTHS, CURRENT_YEAR } from '../utils/constants';
import { getEmployeeDayBiometric } from '../utils/attendanceCalculations';

export default function EmployeePortalPage() {
  const { allRosterEmployees, selectedMonthIdx, switchMonth, switchView, currentActiveDay } = useOrgStore();
  const { currentUser } = useAuth();
  const { rules } = useRules();
  const { openModal } = useModal();

  const [activeEssScreen, setActiveEssScreen] = useState('today'); // 'today' | 'report'
  const [essDisplayMode, setEssDisplayMode] = useState('calendar'); // 'calendar' | 'table'
  const [selectedEmpKey, setSelectedEmpKey] = useState(null);
  const [isSwitchModalOpen, setIsSwitchModalOpen] = useState(false);
  const [staffSearchQuery, setStaffSearchQuery] = useState('');

  // Determine active employee record (supports demo accounts, Priya Verma, and roster lookup)
  const currentEmp = useMemo(() => {
    if (!allRosterEmployees || allRosterEmployees.length === 0) return null;
    if (selectedEmpKey) {
      const match = allRosterEmployees.find(e =>
        String(e.punc) === String(selectedEmpKey) ||
        String(e.sl) === String(selectedEmpKey) ||
        (e.name && e.name.toLowerCase() === selectedEmpKey.toLowerCase())
      );
      if (match) return match;
    }
    const matchUser = allRosterEmployees.find(e =>
      (currentUser?.punch && String(e.punc) === String(currentUser.punch)) ||
      (e.name && currentUser?.name && e.name.toLowerCase() === currentUser.name.toLowerCase())
    );
    const base = matchUser || allRosterEmployees[0];

    // Harmonize with authenticated session info (e.g. Priya Verma demo account)
    if (base && (currentUser?.role === 'Employee' || (currentUser?.punch && String(currentUser.punch) === String(base.punc)))) {
      return {
        ...base,
        name: currentUser.name || base.name,
        loc: currentUser.location || base.loc || 'Main Branch',
        desig: currentUser.desig || base.desig || 'Staff',
        dept: currentUser.dept || base.dept || 'Operations'
      };
    }
    return base;
  }, [allRosterEmployees, currentUser, selectedEmpKey]);

  const curMonth = MONTHS[selectedMonthIdx] || { name: 'November', short: 'Nov', year: CURRENT_YEAR, days: 30 };
  const daysInMonth = curMonth.days || 30;
  const targetYear = curMonth.year || CURRENT_YEAR;

  // Accurate calendar weekdays and Sunday detection for the selected month
  const firstDayDate = useMemo(() => new Date(targetYear, selectedMonthIdx, 1), [targetYear, selectedMonthIdx]);
  const leadingBlanks = useMemo(() => firstDayDate.getDay(), [firstDayDate]); // 0=Sun, 1=Mon...

  const sundays = useMemo(() => {
    const sunList = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dayDate = new Date(targetYear, selectedMonthIdx, d);
      if (dayDate.getDay() === 0) sunList.push(d);
    }
    return sunList;
  }, [targetYear, selectedMonthIdx, daysInMonth]);

  // Today biometric details
  const todayDayNum = currentActiveDay || 25;
  const isTodaySun = sundays.includes(todayDayNum);
  const todayBio = useMemo(() => {
    return getEmployeeDayBiometric(currentEmp, todayDayNum, rules, isTodaySun);
  }, [currentEmp, todayDayNum, rules, isTodaySun]);

  const todayRaw = String((currentEmp?.days || {})[String(todayDayNum)] || (currentEmp?.days || {})[todayDayNum] || todayBio.status || '').trim();
  const todayStatus = (todayBio.status || todayRaw || (todayBio.inTime ? 'Present' : '-')).toUpperCase();

  // Dynamic status-based background and theme colors matching reference UI
  const todayTheme = useMemo(() => {
    if (/LT|LATE/.test(todayStatus) || (todayBio.lateMin > 0)) {
      return {
        style: {
          background: 'radial-gradient(ellipse at 30% 20%, #f59e0b 0%, #eab308 45%, #a16207 100%)'
        },
        badgeColor: 'bg-white text-amber-800 border-white/60',
        statusText: 'LATE',
        subtitleText: `Clock-in logged with ${todayBio.lateMin || 5}m grace variance.`
      };
    } else if (/^HD|HALF/.test(todayStatus)) {
      return {
        style: {
          background: 'radial-gradient(ellipse at 30% 20%, #f59e0b 0%, #d97706 45%, #b45309 100%)'
        },
        badgeColor: 'bg-white text-amber-800 border-white/60',
        statusText: 'HALF DAY',
        subtitleText: 'Recorded half-day working duration.'
      };
    } else if (/^A\b|ABSENT|LOP/.test(todayStatus) || (!todayBio.inTime && !todayBio.outTime && !/WO|SWO|H\b/.test(todayStatus))) {
      return {
        style: {
          background: 'radial-gradient(ellipse at 30% 20%, #f43f5e 0%, #e11d48 45%, #9f1239 100%)'
        },
        badgeColor: 'bg-white text-[#be123c] border-white/60',
        statusText: 'ABSENT',
        subtitleText: 'No punch-in recorded yet for today.'
      };
    } else if (/^WO\b|SWO/.test(todayStatus)) {
      return {
        style: {
          background: 'radial-gradient(ellipse at 30% 20%, #6366f1 0%, #4f46e5 45%, #312e81 100%)'
        },
        badgeColor: 'bg-white text-[#4338ca] border-white/60',
        statusText: 'WEEKLY OFF',
        subtitleText: 'Scheduled rest day / weekly holiday.'
      };
    } else if (/^H\b|HOLIDAY/.test(todayStatus)) {
      return {
        style: {
          background: 'radial-gradient(ellipse at 30% 20%, #a855f7 0%, #7e22ce 45%, #581c87 100%)'
        },
        badgeColor: 'bg-white text-[#7e22ce] border-white/60',
        statusText: 'PUBLIC HOLIDAY',
        subtitleText: 'Official dealership recognized holiday.'
      };
    }
    return {
      style: {
        background: 'radial-gradient(ellipse at 30% 20%, #10b981 0%, #059669 45%, #047857 100%)'
      },
      badgeColor: 'bg-white text-[#047857] border-white/60',
      statusText: 'PRESENT',
      subtitleText: 'Your attendance is marked on schedule today.'
    };
  }, [todayStatus, todayBio]);

  // Monthly breakdown counts and daily ledger rows
  const { monthStats, ledgerRows } = useMemo(() => {
    let p = 0, a = 0, hd = 0, wo = 0, lt = 0;
    const rows = [];
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (let d = 1; d <= daysInMonth; d++) {
      const dayDate = new Date(targetYear, selectedMonthIdx, d);
      const dayOfWeekIdx = dayDate.getDay();
      const dayName = dayNames[dayOfWeekIdx];
      const isSun = (dayOfWeekIdx === 0);

      const rawCode = String((currentEmp?.days || {})[String(d)] || (currentEmp?.days || {})[d] || '').trim();
      const bio = getEmployeeDayBiometric(currentEmp, d, rules, isSun);
      const displayStatus = bio.status || rawCode || (bio.inTime || bio.outTime ? 'P' : '-');
      const uSt = displayStatus.toUpperCase();

      if (/\b(P|PRESENT)\b/i.test(uSt)) p++;
      else if (/\b(HD|HALF)\b/i.test(uSt)) hd++;
      else if (/\b(WO|SWO)\b/i.test(uSt)) wo++;
      else if (/\b(A|ABSENT|LOP)\b/i.test(uSt) || (!bio.inTime && !bio.outTime)) a++;

      if (bio.lateMin > 0 || /LT|LATE/.test(uSt)) lt++;

      rows.push({
        day: d,
        padDay: String(d).padStart(2, '0'),
        dayName,
        dayOfWeekIdx,
        isSun,
        inTime: bio.inTime,
        outTime: bio.outTime,
        duration: bio.duration,
        lateMin: bio.lateMin,
        earlyMin: bio.earlyMin,
        status: displayStatus
      });
    }

    return {
      monthStats: { p, a, hd, wo, lt },
      ledgerRows: rows
    };
  }, [currentEmp, daysInMonth, targetYear, selectedMonthIdx, rules]);

  // Initials for avatar
  const initials = useMemo(() => {
    if (!currentEmp?.name) return 'EP';
    const parts = currentEmp.name.trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (parts[0] ? parts[0].slice(0, 2) : 'EP').toUpperCase();
  }, [currentEmp]);

  // Filtered staff list for Switch modal
  const filteredStaff = useMemo(() => {
    if (!staffSearchQuery.trim()) return allRosterEmployees || [];
    const q = staffSearchQuery.toLowerCase();
    return (allRosterEmployees || []).filter(e =>
      (e.name && e.name.toLowerCase().includes(q)) ||
      (e.punc && String(e.punc).toLowerCase().includes(q)) ||
      (e.sl && String(e.sl).toLowerCase().includes(q)) ||
      (e.desig && e.desig.toLowerCase().includes(q))
    );
  }, [allRosterEmployees, staffSearchQuery]);

  if (!currentEmp) {
    return (
      <div className="flex-1 flex items-center justify-center p-6 text-slate-400">
        No employee roster available.
      </div>
    );
  }

  return (
    <div
      id="module-employee-portal"
      style={activeEssScreen === 'today' ? todayTheme.style : undefined}
      className={`flex-1 min-h-0 flex flex-col overflow-y-auto custom-scrollbar relative z-10 w-full transition-all duration-500 ${activeEssScreen === 'today' ? 'text-white' : 'bg-slate-50 dark:bg-[#0B0F19]'
        }`}
    >
      {/* Subtle Grid Pattern Overlay */}
      {activeEssScreen === 'today' && (
        <div className="absolute inset-0 architectural-grid opacity-15 pointer-events-none" />
      )}

      {/* SCREEN 1: MINIMALIST DYNAMIC TODAY STATUS SCREEN */}
      {activeEssScreen === 'today' && (
        <div id="ess-view-today" className="flex-1 flex flex-col justify-between p-5 md:p-8 min-h-[560px] relative z-10 max-w-4xl mx-auto w-full">
          {/* Top Action Bar */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div
                id="ess-hdr-avatar"
                className="w-12 h-12 rounded-full bg-white/10 backdrop-blur-md border border-white/30 text-white font-black text-sm flex items-center justify-center shadow-inner shrink-0"
              >
                {initials}
              </div>
              <div className="min-w-0">
                <h1 id="ess-hdr-name" className="text-base font-extrabold text-white tracking-tight leading-tight truncate">
                  {currentEmp.name || 'Employee Name'}
                </h1>
                <div className="flex items-center gap-2 text-xs text-white/80 font-mono mt-0.5 truncate">
                  <span id="ess-hdr-punch">#{currentEmp.punc || currentEmp.sl || '36'}</span>
                  <span>&bull;</span>
                  <span id="ess-hdr-branch" className="truncate">{currentEmp.loc || currentEmp._deptName || 'Redwing'}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Switch Staff Button */}
              <button
                type="button"
                onClick={() => setIsSwitchModalOpen(true)}
                className="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 backdrop-blur-md border border-white/20 text-white text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                title="Switch Employee Account"
              >
                <i className="fa-solid fa-users text-[11px]"></i>
                <span>Switch</span>
              </button>

              {/* Exit to Management Button */}
              <button
                type="button"
                onClick={() => switchView('executive-muster')}
                className="px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 backdrop-blur-md border border-white/20 text-white text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                title="Return to Management View"
              >
                <i className="fa-solid fa-arrow-right-from-bracket text-[11px]"></i>
                <span>Exit</span>
              </button>
            </div>
          </div>

          {/* Center Hero: Today Status & Punch Times */}
          <div className="my-auto py-6 text-center max-w-md mx-auto w-full space-y-4">
            {/* Date Banner */}
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white text-xs font-mono font-bold shadow-xs">
              <i className="fa-regular fa-calendar text-[11px]"></i>
              <span id="ess-today-date-text">
                Today &bull; {todayDayNum} {curMonth.short || curMonth.name.slice(0, 3)} {curMonth.year}
              </span>
            </div>

            {/* Big Status Badge */}
            <div className="space-y-2">
              <div
                id="ess-today-status-badge"
                className={`inline-block px-8 py-2 rounded-2xl text-2xl md:text-3xl font-black font-mono tracking-wider shadow-2xl ${todayTheme.badgeColor}`}
              >
                {todayTheme.statusText}
              </div>
              <p id="ess-today-status-subtitle" className="text-xs md:text-sm font-medium text-white/90">
                {todayTheme.subtitleText}
              </p>
            </div>

            {/* Punch Timestamps Bento */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 text-white shadow-xs text-center">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-white/70 block mb-1">
                  PUNCH IN
                </span>
                <strong id="ess-today-in-time" className="text-2xl md:text-3xl font-mono font-black block my-1">
                  {todayBio.inTime || '--:--'}
                </strong>
                <span id="ess-today-in-sub" className="text-[11px] text-white/80 font-mono block">
                  Shift: {rules.shiftStartTime || '09:30'}
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 text-white shadow-xs text-center">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-white/70 block mb-1">
                  PUNCH OUT
                </span>
                <strong id="ess-today-out-time" className="text-2xl md:text-3xl font-mono font-black block my-1">
                  {todayBio.outTime || '--:--'}
                </strong>
                <span id="ess-today-out-sub" className="text-[11px] text-white/80 font-mono block">
                  Shift: {rules.shiftEndTime || '18:30'}
                </span>
              </div>
            </div>

            {/* Shift & Duration Info Row */}
            <div className="flex items-center justify-between text-xs text-white/90 font-mono px-1 pt-1">
              <span id="ess-hdr-shift" className="flex items-center gap-1.5">
                <i className="fa-regular fa-clock text-xs"></i>
                Shift: {rules.shiftStartTime || '09:30'} - {rules.shiftEndTime || '18:30'}
              </span>
              <span id="ess-today-duration">
                Duration: {todayBio.duration || (todayBio.inTime ? 'In Progress' : '0h 0m')}
              </span>
            </div>
          </div>

          {/* Bottom Prominent Action Stack */}
          <div className="pt-4 max-w-md mx-auto w-full space-y-2.5">
            <button
              type="button"
              onClick={() => openModal('regularizationModal', { employee: currentEmp })}
              id="ess-btn-req-reg"
              className="w-full py-3.5 rounded-2xl bg-[#ffb703] hover:bg-[#fb8500] active:scale-98 text-slate-950 font-extrabold text-sm tracking-wide shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer border border-amber-300"
            >
              <i className="fa-solid fa-clock-rotate-left text-sm text-slate-950"></i>
              <span>Request Regularization</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveEssScreen('report')}
              className="w-full py-3.5 rounded-2xl bg-white hover:bg-slate-100 active:scale-98 text-slate-900 font-extrabold text-xs tracking-wide shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <i className="fa-solid fa-chart-simple text-sm text-emerald-600"></i>
              <span>See Attendance Report</span>
              <i className="fa-solid fa-arrow-right text-xs opacity-60 ml-0.5"></i>
            </button>

            <button
              type="button"
              id="ess-btn-view-payslip"
              onClick={() => openModal('payslipModal', { employee: currentEmp, monthIdx: selectedMonthIdx })}
              className="w-full py-3 rounded-2xl bg-white/20 hover:bg-white/30 active:scale-98 text-white font-extrabold text-xs tracking-wide border border-white/30 backdrop-blur-md transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
            >
              <i className="fa-solid fa-file-invoice-dollar text-sm"></i>
              <span>View Bank Grade Payslip</span>
            </button>
          </div>
        </div>
      )}

      {/* SCREEN 2: MONTHLY ATTENDANCE REPORT VIEW (CALENDAR & TABLE) */}
      {activeEssScreen === 'report' && (
        <div id="ess-view-report" className="flex-1 flex flex-col p-4 md:p-6 space-y-4 max-w-5xl mx-auto w-full">
          {/* Report Header with Back Button, Month Dropdown, and View Switcher */}
          <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveEssScreen('today')}
                className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 text-slate-700 dark:text-slate-200 flex items-center justify-center transition cursor-pointer"
                title="Back to Today Status"
              >
                <i className="fa-solid fa-arrow-left text-xs"></i>
              </button>
              <div>
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Monthly Attendance Report
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Detailed punch register and day-wise attendance status
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 flex-wrap">
              {/* Month Dropdown Selector */}
              <div className="relative">
                <select
                  id="ess-month-select"
                  value={selectedMonthIdx}
                  onChange={(e) => switchMonth(Number(e.target.value))}
                  className="appearance-none bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-xs py-1.5 pl-3 pr-8 rounded-xl border border-slate-200 dark:border-white/10 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 cursor-pointer"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={idx} value={idx}>{m.name} {m.year}</option>
                  ))}
                </select>
                <i className="fa-solid fa-chevron-down absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none"></i>
              </div>

              {/* Top View Toggle: Calendar View vs Table View */}
              <div className="inline-flex items-center bg-slate-100 dark:bg-white/10 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setEssDisplayMode('calendar')}
                  id="ess-toggle-calendar-btn"
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${essDisplayMode === 'calendar'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                >
                  <i className="fa-solid fa-calendar-days text-[11px]"></i>
                  <span>Calendar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEssDisplayMode('table')}
                  id="ess-toggle-table-btn"
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${essDisplayMode === 'table'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                >
                  <i className="fa-solid fa-table-list text-[11px]"></i>
                  <span>Table</span>
                </button>
              </div>

              {/* View Payslip Button in Report Header */}
              <button
                type="button"
                id="ess-report-view-payslip-btn"
                onClick={() => openModal('payslipModal', { employee: currentEmp, monthIdx: selectedMonthIdx })}
                className="px-3.5 py-1.5 rounded-xl bg-slate-950 dark:bg-white text-white dark:text-slate-950 font-bold text-xs shadow-xs hover:opacity-90 transition flex items-center gap-1.5 cursor-pointer"
                title="View Bank Grade Salary Payslip"
              >
                <i className="fa-solid fa-receipt text-[11px] text-emerald-400"></i>
                <span>Payslip</span>
              </button>
            </div>
          </div>

          {/* Monthly Summary KPI Bento */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5" id="ess-kpi-grid">
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10">
              <span className="text-[10px] font-mono uppercase font-bold text-slate-400 block">Present (P)</span>
              <div className="text-xl font-mono font-black text-emerald-600 dark:text-emerald-400 mt-1">{monthStats.p}</div>
              <span className="text-[9.5px] text-slate-400">Days attended</span>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10">
              <span className="text-[10px] font-mono uppercase font-bold text-slate-400 block">Absent (A)</span>
              <div className="text-xl font-mono font-black text-rose-600 dark:text-rose-400 mt-1">{monthStats.a}</div>
              <span className="text-[9.5px] text-slate-400">Days absent</span>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10">
              <span className="text-[10px] font-mono uppercase font-bold text-slate-400 block">Half Day (HD)</span>
              <div className="text-xl font-mono font-black text-amber-600 dark:text-amber-400 mt-1">{monthStats.hd}</div>
              <span className="text-[9.5px] text-slate-400">Half day marks</span>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10">
              <span className="text-[10px] font-mono uppercase font-bold text-slate-400 block">Weekly Off (WO)</span>
              <div className="text-xl font-mono font-black text-indigo-600 dark:text-indigo-400 mt-1">{monthStats.wo}</div>
              <span className="text-[9.5px] text-slate-400">Rest days</span>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/10 col-span-2 sm:col-span-1">
              <span className="text-[10px] font-mono uppercase font-bold text-slate-400 block">Late Marks</span>
              <div className="text-xl font-mono font-black text-amber-500 mt-1">{monthStats.lt}</div>
              <span className="text-[9.5px] text-slate-400">Grace exceeded</span>
            </div>
          </div>

          {/* VIEW A: CALENDAR VIEW */}
          {essDisplayMode === 'calendar' && (
            <div id="ess-container-calendar" className="p-4 md:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-3">
              {/* Weekday Headers */}
              <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-mono font-bold uppercase text-slate-400 pb-1 border-b border-slate-100 dark:border-white/5">
                <span>Sun</span>
                <span>Mon</span>
                <span>Tue</span>
                <span>Wed</span>
                <span>Thu</span>
                <span>Fri</span>
                <span>Sat</span>
              </div>

              {/* 7-Column Calendar Grid with Leading Blanks Offset */}
              <div className="grid grid-cols-7 gap-1.5 md:gap-2" id="ess-calendar-days-grid">
                {/* Leading blank slots for first day of month */}
                {Array.from({ length: leadingBlanks }).map((_, bIdx) => (
                  <div
                    key={`blank-${bIdx}`}
                    className="p-2 rounded-xl bg-slate-100/40 dark:bg-white/[0.01] border border-transparent min-h-[60px] md:min-h-[75px] opacity-20"
                  ></div>
                ))}

                {/* Day Cards */}
                {ledgerRows.map(r => {
                  let cellBg = 'bg-slate-50 dark:bg-white/[0.03] border-slate-200/80 dark:border-white/10 text-slate-800 dark:text-slate-200';
                  let stColor = 'bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300';
                  const uCode = String(r.status).toUpperCase();

                  if (/LT|LATE/.test(uCode) || r.lateMin > 0) {
                    cellBg = 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300/80 dark:border-amber-800/40';
                    stColor = 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200';
                  } else if (/^HD|HALF/.test(uCode)) {
                    cellBg = 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-300/80 dark:border-amber-800/40';
                    stColor = 'bg-amber-200 text-amber-900 dark:bg-amber-900/80 dark:text-amber-100';
                  } else if (/^A\b|LOP/.test(uCode)) {
                    cellBg = 'bg-rose-50/60 dark:bg-rose-950/20 border-rose-300/80 dark:border-rose-800/40';
                    stColor = 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200';
                  } else if (/^P\b|PRESENT/i.test(uCode)) {
                    cellBg = 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-300/80 dark:border-emerald-800/40';
                    stColor = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200';
                  } else if (/^WO\b|SWO/.test(uCode)) {
                    cellBg = 'bg-indigo-50/50 dark:bg-indigo-950/20 border-indigo-200/60 dark:border-indigo-800/30';
                    stColor = 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300';
                  } else if (/^H\b|HOLIDAY/.test(uCode)) {
                    cellBg = 'bg-purple-50/50 dark:bg-purple-950/20 border-purple-200/60 dark:border-purple-800/30';
                    stColor = 'bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300';
                  }

                  const isTodayDate = (r.day === todayDayNum && selectedMonthIdx === new Date().getMonth());

                  return (
                    <div
                      key={r.day}
                      className={`p-1.5 md:p-2 rounded-xl border ${cellBg} min-h-[60px] md:min-h-[75px] flex flex-col justify-between transition hover:shadow-xs ${isTodayDate ? 'ring-2 ring-emerald-500 shadow-xs' : ''
                        }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className={`font-mono text-[11px] font-bold ${isTodayDate ? 'text-emerald-600 dark:text-emerald-400 font-black' : ''}`}>
                          {r.day}
                        </span>
                        <span className={`px-1.5 py-0.2 rounded text-[8.5px] font-mono font-bold uppercase ${stColor}`}>
                          {r.status || '-'}
                        </span>
                      </div>
                      <div className="text-[9px] font-mono text-slate-500 dark:text-slate-400 space-y-0.5 truncate">
                        {r.inTime ? (
                          <div className="text-slate-700 dark:text-slate-300 font-semibold">{r.inTime}</div>
                        ) : null}
                        {r.duration ? (
                          <div>{r.duration}</div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* VIEW B: TABLE VIEW */}
          {essDisplayMode === 'table' && (
            <div id="ess-container-table" className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm overflow-hidden flex flex-col">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[700px]" id="ess-daily-ledger-table">
                  <thead className="bg-slate-50 dark:bg-white/[0.03] border-b border-slate-200 dark:border-white/10 text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Date &amp; Day</th>
                      <th className="px-3 py-2.5 text-center">In Time</th>
                      <th className="px-3 py-2.5 text-center">Out Time</th>
                      <th className="px-3 py-2.5 text-center">Duration</th>
                      <th className="px-3 py-2.5 text-center">Late / Early</th>
                      <th className="px-3 py-2.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody id="ess-daily-ledger-tbody" className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                    {ledgerRows.map(r => {
                      let badgeCls = 'bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-300';
                      const uCode = String(r.status).toUpperCase();
                      if (/LT|LATE/.test(uCode)) {
                        badgeCls = 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
                      } else if (/^HD|HALF/.test(uCode)) {
                        badgeCls = 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
                      } else if (/^A\b|LOP/.test(uCode)) {
                        badgeCls = 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300';
                      } else if (/^P\b|PRESENT/i.test(uCode)) {
                        badgeCls = 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
                      } else if (/^WO\b|SWO|SUN/.test(uCode) || r.isSun) {
                        badgeCls = 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300';
                      } else if (/^H\b|HOLIDAY/.test(uCode)) {
                        badgeCls = 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300';
                      }

                      const lateEarly = [];
                      if (r.lateMin > 0) {
                        lateEarly.push(
                          <span key="late" className="text-amber-600 dark:text-amber-400 font-bold font-mono">
                            +{r.lateMin}m Late
                          </span>
                        );
                      }
                      if (r.earlyMin > 0) {
                        lateEarly.push(
                          <span key="early" className="text-orange-600 dark:text-orange-400 font-bold font-mono">
                            -{r.earlyMin}m Early
                          </span>
                        );
                      }

                      return (
                        <tr
                          key={r.day}
                          className={`hover:bg-slate-50 dark:hover:bg-white/[0.02] transition ${r.isSun ? 'bg-slate-50/60 dark:bg-white/[0.01]' : ''
                            }`}
                        >
                          <td className="px-4 py-2.5 font-mono font-bold text-slate-800 dark:text-slate-200">
                            <span>Day {r.padDay}</span>
                            <span className="ml-1 text-[10.5px] font-sans font-medium text-slate-400">
                              ({r.dayName})
                            </span>
                          </td>
                          <td className={`px-3 py-2.5 text-center font-mono font-bold text-[11px] ${r.inTime ? 'text-slate-900 dark:text-white' : 'text-slate-300 dark:text-slate-600'
                            }`}>
                            {r.inTime || '—'}
                          </td>
                          <td className={`px-3 py-2.5 text-center font-mono font-bold text-[11px] ${r.outTime ? 'text-slate-900 dark:text-white' : 'text-slate-300 dark:text-slate-600'
                            }`}>
                            {r.outTime || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            {r.duration || '—'}
                          </td>
                          <td className="px-3 py-2.5 text-center text-[10px]">
                            {lateEarly.length ? (
                              <div className="flex items-center justify-center gap-1.5">
                                {lateEarly}
                              </div>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono">
                            <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${badgeCls}`}>
                              {r.status || '—'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SWITCH STAFF MODAL */}
      {isSwitchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-md p-4">
          <div className="bg-white dark:bg-[#151D2A] rounded-2xl border border-slate-200 dark:border-white/10 shadow-2xl w-full max-w-md overflow-hidden flex flex-col transform transition-all animate-scale-up">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-white/10 flex items-center justify-between bg-slate-50 dark:bg-white/[0.02]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center font-bold">
                  <i className="fa-solid fa-users text-sm"></i>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Switch Employee Account</h3>
                  <p className="text-[11px] text-slate-400">Inspect attendance for any active roster staff</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSwitchModalOpen(false)}
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            <div className="p-4 space-y-3">
              {/* Search Bar */}
              <div className="relative">
                <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"></i>
                <input
                  type="text"
                  value={staffSearchQuery}
                  onChange={(e) => setStaffSearchQuery(e.target.value)}
                  placeholder="Search staff by name, punch #, or designation..."
                  className="w-full bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  autoFocus
                />
              </div>

              {/* Staff List */}
              <div className="max-h-64 overflow-y-auto custom-scrollbar space-y-1 pr-1">
                {filteredStaff.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400">
                    No matching staff members found.
                  </div>
                ) : (
                  filteredStaff.map((emp) => {
                    const isSelected = String(emp.punc) === String(currentEmp?.punc) || emp.name === currentEmp?.name;
                    const empInitials = (emp.name || 'EM').split(' ').map(n => n[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();

                    return (
                      <button
                        key={emp.punc || emp.sl || emp.name}
                        type="button"
                        onClick={() => {
                          setSelectedEmpKey(String(emp.punc || emp.name));
                          setIsSwitchModalOpen(false);
                        }}
                        className={`w-full p-2.5 rounded-xl border transition flex items-center justify-between text-left cursor-pointer ${isSelected
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700/60 shadow-2xs'
                          : 'bg-white dark:bg-white/[0.02] border-slate-200/80 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20'
                          }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs ${isSelected
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300'
                            }`}>
                            {empInitials}
                          </div>
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span>{emp.name}</span>
                              <span className="text-[10px] font-mono text-slate-400 font-normal">#{emp.punc || emp.sl || '—'}</span>
                            </div>
                            <div className="text-[10.5px] text-slate-400">
                              {emp.desig || 'Staff'} &bull; {emp.loc || 'Bigwing'}
                            </div>
                          </div>
                        </div>
                        {isSelected && (
                          <span className="text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                            <i className="fa-solid fa-check"></i>
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="px-6 py-3 bg-slate-50 dark:bg-white/[0.02] border-t border-slate-100 dark:border-white/10 flex justify-end">
              <button
                type="button"
                onClick={() => setIsSwitchModalOpen(false)}
                className="px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/20 text-slate-700 dark:text-white text-xs font-semibold transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
