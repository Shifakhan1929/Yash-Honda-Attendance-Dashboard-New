// Employee Self-Service (ESS) PWA Portal matching dashboard-v1.html lines 3195-3385

import React, { useState, useMemo } from 'react';
import { useOrgStore } from '../context/OrgStoreContext';
import { useAuth } from '../context/AuthContext';
import { useRules } from '../context/RulesContext';
import { useModal } from '../context/ModalContext';
import { MONTHS, CURRENT_YEAR } from '../utils/constants';
import { getEmployeeDayBiometric } from '../utils/attendanceCalculations';
import { getCalendarDaysInfo } from '../utils/dateHelpers';

export default function EmployeePortalPage() {
  const { allRosterEmployees, selectedMonthIdx, switchMonth, switchView, currentActiveDay } = useOrgStore();
  const { currentUser, logout } = useAuth();
  const { rules } = useRules();
  const { openModal } = useModal();

  const [activeEssScreen, setActiveEssScreen] = useState('today'); // 'today' | 'report'
  const [essDisplayMode, setEssDisplayMode] = useState('calendar'); // 'calendar' | 'table'

  // Determine active employee record
  const currentEmp = useMemo(() => {
    if (!allRosterEmployees || allRosterEmployees.length === 0) return null;
    const match = allRosterEmployees.find(e =>
      String(e.punc) === String(currentUser?.punch) ||
      (e.name && currentUser?.name && e.name.toLowerCase() === currentUser.name.toLowerCase())
    );
    return match || allRosterEmployees[0];
  }, [allRosterEmployees, currentUser]);

  const curMonth = MONTHS[selectedMonthIdx] || { name: 'October', year: CURRENT_YEAR, days: 31 };
  const totalDays = curMonth.days || 31;
  const { daysOfWeek, sundays } = useMemo(() => getCalendarDaysInfo(selectedMonthIdx, curMonth.year), [selectedMonthIdx, curMonth.year]);

  // Today biometric details
  const todayBio = useMemo(() => {
    const isTodaySun = sundays.includes(currentActiveDay);
    return getEmployeeDayBiometric(currentEmp, currentActiveDay, rules, isTodaySun);
  }, [currentEmp, currentActiveDay, rules, sundays]);

  // Monthly breakdown counts
  const monthStats = useMemo(() => {
    let p = 0, a = 0, hd = 0, wo = 0, lt = 0, tot = 0;
    for (let d = 1; d <= totalDays; d++) {
      const isSun = sundays.includes(d);
      const bio = getEmployeeDayBiometric(currentEmp, d, rules, isSun);
      const st = String(bio.status || '').toUpperCase();
      if (/\b(P|PRESENT|LT|EG|NJ|FLEX)\b/.test(st)) p++;
      if (/\b(A|ABSENT|LOP)\b/.test(st)) a++;
      if (/\b(HD|HALF|SE)\b/.test(st)) hd++;
      if (/\b(WO|SWO|SUN)\b/.test(st)) wo++;
      if (bio.lateMin > 0) lt++;
    }
    const latCut = lt >= 6 ? 1.0 : lt >= 3 ? 0.5 : 0;
    tot = Math.max(0, p + 0.5 * hd - latCut);
    return { p, a, hd, wo, lt, tot };
  }, [currentEmp, totalDays, rules, sundays]);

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
      className="flex-1 min-h-0 flex flex-col overflow-y-auto custom-scrollbar relative z-10 w-full transition-colors duration-500"
    >
      {/* SCREEN 1: TODAY STATUS HERO */}
      {activeEssScreen === 'today' && (
        <div id="ess-view-today" className="flex-1 flex flex-col justify-between p-4 md:p-8 min-h-[500px]">
          {/* Top Action Bar */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div
                id="ess-hdr-avatar"
                className="w-10 h-10 rounded-2xl bg-white/20 dark:bg-white/10 backdrop-blur-md border border-white/30 text-slate-800 dark:text-white font-black text-sm flex items-center justify-center shadow-sm"
              >
                {(currentEmp.name || 'EP').substring(0, 2).toUpperCase()}
              </div>
              <div>
                <h1 id="ess-hdr-name" className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight leading-tight">
                  {currentEmp.name}
                </h1>
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-white/80 font-mono mt-0.5">
                  <span id="ess-hdr-punch">#{currentEmp.punc || currentEmp.sl || '—'}</span>
                  <span>&bull;</span>
                  <span id="ess-hdr-branch">{currentEmp.loc || currentEmp._deptName || 'Main Facility'}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {currentUser?.role !== 'Employee' && (
                <button
                  type="button"
                  onClick={() => switchView('executive-muster')}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/20 active:scale-95 border border-slate-200 dark:border-white/15 text-slate-700 dark:text-white/90 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                  title="Return to Executive Overview"
                >
                  <i className="fa-solid fa-arrow-left text-[10px]"></i>
                  <span className="hidden sm:inline">Overview</span>
                </button>
              )}
              <button
                id="btn-ess-logout"
                type="button"
                onClick={logout}
                className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 active:scale-95 border border-rose-200/90 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                title="Sign out of current account"
              >
                <i className="fa-solid fa-arrow-right-from-bracket text-[11px] text-rose-600 dark:text-rose-400"></i>
                <span>Logout</span>
              </button>
            </div>
          </div>

          {/* Center Hero: Today Status & Punch Times */}
          <div className="my-auto py-8 text-center max-w-md mx-auto w-full space-y-5">
            {/* Date Banner */}
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-slate-100 dark:bg-white/15 backdrop-blur-md border border-slate-200 dark:border-white/20 text-slate-700 dark:text-white text-xs font-mono font-bold shadow-xs">
              <i className="fa-regular fa-calendar"></i>
              <span id="ess-today-date-text">
                Today &bull; {currentActiveDay} {curMonth.name} {curMonth.year}
              </span>
            </div>

            {/* Big Status Badge */}
            <div className="space-y-2">
              <div
                id="ess-today-status-badge"
                className={`inline-block px-6 py-2 rounded-2xl text-2xl md:text-3xl font-black font-mono tracking-wider shadow-lg border ${
                  todayBio.status === 'P' || /LT|EG/.test(todayBio.status)
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-200 dark:border-emerald-700'
                    : todayBio.status === 'WO'
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-300 dark:bg-indigo-950 dark:text-indigo-200 dark:border-indigo-700'
                    : 'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950 dark:text-rose-200 dark:border-rose-700'
                }`}
              >
                {todayBio.status || (sundays.includes(currentActiveDay) ? 'WO' : '—')}
              </div>
              <p id="ess-today-status-subtitle" className="text-sm font-medium text-slate-600 dark:text-white/90">
                {todayBio.inTime
                  ? (todayBio.isLateWaived ? 'Late waived under grace window' : 'Biometric Attendance Logged')
                  : (sundays.includes(currentActiveDay) ? 'Sunday Weekly Off' : 'No biometric punch recorded')}
              </p>
            </div>

            {/* Punch Timestamps Bento */}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="p-4 rounded-2xl bg-white dark:bg-white/15 backdrop-blur-md border border-slate-200 dark:border-white/20 text-slate-800 dark:text-white shadow-xs">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 dark:text-white/70 block mb-1">
                  Punch In
                </span>
                <strong id="ess-today-in-time" className="text-xl md:text-2xl font-mono font-black block">
                  {todayBio.inTime || '—'}
                </strong>
                <span id="ess-today-in-sub" className="text-[10px] text-slate-500 dark:text-white/80 block mt-0.5">
                  Shift: {rules.shiftStartTime || '09:30'}
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-white dark:bg-white/15 backdrop-blur-md border border-slate-200 dark:border-white/20 text-slate-800 dark:text-white shadow-xs">
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 dark:text-white/70 block mb-1">
                  Punch Out
                </span>
                <strong id="ess-today-out-time" className="text-xl md:text-2xl font-mono font-black block">
                  {todayBio.outTime || '—'}
                </strong>
                <span id="ess-today-out-sub" className="text-[10px] text-slate-500 dark:text-white/80 block mt-0.5">
                  Shift: {rules.shiftEndTime || '18:30'}
                </span>
              </div>
            </div>

            {/* Shift & Duration Banner */}
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-black/20 backdrop-blur-sm text-slate-700 dark:text-white/90 text-xs flex items-center justify-between font-mono">
              <span id="ess-hdr-shift">
                <i className="fa-regular fa-clock text-[10px] mr-1"></i>
                Shift: {rules.shiftStartTime || '09:30'} - {rules.shiftEndTime || '18:30'}
              </span>
              <span id="ess-today-duration">Logged: {todayBio.duration || '—'}</span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="pt-4 max-w-md mx-auto w-full space-y-2.5">
            <button
              type="button"
              onClick={() => openModal('regularizationModal', { employee: currentEmp })}
              id="ess-btn-req-reg"
              className="w-full py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 active:scale-98 text-slate-950 font-extrabold text-sm tracking-wide shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer border border-amber-300"
            >
              <i className="fa-solid fa-clock-rotate-left text-sm text-slate-950"></i>
              <span>Request Regularization</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveEssScreen('report')}
              className="w-full py-3.5 rounded-2xl bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 active:scale-98 text-slate-900 dark:text-white font-extrabold text-xs tracking-wide shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer border border-slate-200 dark:border-white/10"
            >
              <i className="fa-solid fa-chart-simple text-sm text-emerald-600"></i>
              <span>See Attendance Report</span>
              <i className="fa-solid fa-arrow-right text-xs opacity-60"></i>
            </button>
          </div>
        </div>
      )}

      {/* SCREEN 2: MONTHLY ATTENDANCE REPORT VIEW */}
      {activeEssScreen === 'report' && (
        <div id="ess-view-report" className="flex-1 flex flex-col p-4 md:p-6 space-y-4 max-w-5xl mx-auto w-full">
          {/* Header */}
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
              {/* Month Dropdown */}
              <div className="relative">
                <select
                  id="ess-month-select"
                  value={selectedMonthIdx}
                  onChange={(e) => switchMonth(Number(e.target.value))}
                  className="appearance-none bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white font-bold text-xs py-1.5 pl-3 pr-8 rounded-xl border border-slate-200 dark:border-white/10 focus:outline-none cursor-pointer"
                >
                  {MONTHS.map((m, idx) => (
                    <option key={idx} value={idx}>{m.name} {m.year}</option>
                  ))}
                </select>
                <i className="fa-solid fa-chevron-down absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none"></i>
              </div>

              {/* View Toggle */}
              <div className="inline-flex items-center bg-slate-100 dark:bg-white/10 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setEssDisplayMode('calendar')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                    essDisplayMode === 'calendar'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <i className="fa-solid fa-calendar-days text-[11px]"></i>
                  <span>Calendar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEssDisplayMode('table')}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                    essDisplayMode === 'table'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <i className="fa-solid fa-table-list text-[11px]"></i>
                  <span>Table</span>
                </button>
              </div>

              {/* Print Official Payslip Button */}
              <button
                type="button"
                onClick={() => openModal('payslipModal', { employee: currentEmp, monthIdx: selectedMonthIdx })}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <i className="fa-solid fa-file-invoice text-xs"></i>
                <span>Official Payslip</span>
              </button>
            </div>
          </div>

          {/* Monthly Summary KPI Bento */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 text-center">
              <span className="text-[10px] font-mono text-slate-400 uppercase font-bold">Present</span>
              <div className="text-xl font-black font-mono text-emerald-600 dark:text-emerald-400">{monthStats.p}</div>
            </div>
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 text-center">
              <span className="text-[10px] font-mono text-slate-400 uppercase font-bold">Absent</span>
              <div className="text-xl font-black font-mono text-rose-600 dark:text-rose-400">{monthStats.a}</div>
            </div>
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 text-center">
              <span className="text-[10px] font-mono text-slate-400 uppercase font-bold">Half Day</span>
              <div className="text-xl font-black font-mono text-amber-600 dark:text-amber-400">{monthStats.hd}</div>
            </div>
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 text-center">
              <span className="text-[10px] font-mono text-slate-400 uppercase font-bold">Weekly Off</span>
              <div className="text-xl font-black font-mono text-indigo-600 dark:text-indigo-400">{monthStats.wo}</div>
            </div>
            <div className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 text-center">
              <span className="text-[10px] font-mono text-slate-400 uppercase font-bold">Late Marks</span>
              <div className="text-xl font-black font-mono text-orange-600 dark:text-orange-400">{monthStats.lt}</div>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/40 text-center">
              <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-300 uppercase font-bold">Payable Days</span>
              <div className="text-xl font-black font-mono text-emerald-700 dark:text-emerald-300">{monthStats.tot.toFixed(1)}</div>
            </div>
          </div>

          {/* VIEW A: CALENDAR */}
          {essDisplayMode === 'calendar' && (
            <div className="p-4 md:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm space-y-3">
              <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] font-mono font-bold uppercase text-slate-400 pb-1 border-b border-slate-100 dark:border-white/5">
                <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
              </div>
              <div className="grid grid-cols-7 gap-1.5 md:gap-2">
                {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                  const isSun = sundays.includes(day);
                  const bio = getEmployeeDayBiometric(currentEmp, day, rules, isSun);
                  const isToday = day === currentActiveDay && selectedMonthIdx === (new Date().getMonth());

                  return (
                    <div
                      key={day}
                      className={`p-2 rounded-xl border text-center transition flex flex-col justify-between min-h-[64px] ${
                        isToday
                          ? 'ring-2 ring-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                          : isSun
                          ? 'bg-slate-50 dark:bg-white/[0.02] border-slate-100 dark:border-white/5'
                          : 'bg-white dark:bg-slate-800/50 border-slate-200/70 dark:border-white/10'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono font-bold text-slate-400">
                        <span>{day}</span>
                        {isToday && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>}
                      </div>
                      <div className="my-1">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[9.5px] font-black font-mono ${
                            bio.status === 'P' || /LT|EG/.test(bio.status)
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                              : bio.status === 'WO'
                              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                              : bio.status === 'HD'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                              : bio.status === 'A'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-400'
                          }`}
                        >
                          {bio.status || '—'}
                        </span>
                      </div>
                      <div className="text-[9px] font-mono text-slate-400 truncate">
                        {bio.duration || (isSun ? 'Weekly Off' : '—')}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* VIEW B: TABLE VIEW */}
          {essDisplayMode === 'table' && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-white/10 shadow-sm overflow-hidden flex flex-col">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[700px]">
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
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                    {Array.from({ length: totalDays }, (_, i) => i + 1).map(day => {
                      const isSun = sundays.includes(day);
                      const bio = getEmployeeDayBiometric(currentEmp, day, rules, isSun);
                      const dow = daysOfWeek[(day - 1) % 7];

                      return (
                        <tr key={day} className="hover:bg-slate-50/80 dark:hover:bg-white/[0.02] transition">
                          <td className="px-4 py-2 font-mono font-bold">
                            {day} {curMonth.short} &bull; <span className="text-slate-400">{dow}</span>
                          </td>
                          <td className="px-3 py-2 text-center font-mono">{bio.inTime || '—'}</td>
                          <td className="px-3 py-2 text-center font-mono">{bio.outTime || '—'}</td>
                          <td className="px-3 py-2 text-center font-mono">{bio.duration || '—'}</td>
                          <td className="px-3 py-2 text-center font-mono">
                            {bio.lateMin > 0 ? (
                              <span className="text-amber-600">+{bio.lateMin}m</span>
                            ) : bio.earlyMin > 0 ? (
                              <span className="text-orange-600">-{bio.earlyMin}m</span>
                            ) : '—'}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[10px] font-black font-mono ${
                                bio.status === 'P' || /LT|EG/.test(bio.status)
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                  : bio.status === 'WO'
                                  ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                                  : bio.status === 'HD'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                  : 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                              }`}
                            >
                              {bio.status || '—'}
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
    </div>
  );
}
