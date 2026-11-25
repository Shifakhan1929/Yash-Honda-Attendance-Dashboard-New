// Export Attendance & Payroll Reports Modal with Monthly & Custom Date-Range Options

import React, { useState, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { MONTHS, CURRENT_YEAR } from '../../utils/constants';
import {
  exportDepartmentMatrixToExcel,
  exportMasterBiometricToExcel,
  exportDateRangeReportToExcel
} from '../../utils/excelService';

export default function ExportReportModal() {
  const { activeModal, closeModal, toast } = useModal();
  const {
    activeDepartments,
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentOrgKey,
    currentOrgConfig
  } = useOrgStore();
  const { rules } = useRules();

  const isOpen = activeModal?.id === 'exportReportModal';

  // Tabs: 'monthly' | 'range'
  const [activeTab, setActiveTab] = useState('monthly');

  // Monthly options
  const [targetMonthIdx, setTargetMonthIdx] = useState(selectedMonthIdx || 9);
  const [targetYear, setTargetYear] = useState(selectedYear || CURRENT_YEAR);
  const [reportFormat, setReportFormat] = useState('dept-muster'); // 'dept-muster' | 'master-biometric'

  // Custom date range options
  const curMonthNum = String((targetMonthIdx !== undefined ? targetMonthIdx : 9) + 1).padStart(2, '0');
  const defaultYear = targetYear || 2026;
  const [startDate, setStartDate] = useState(`${defaultYear}-${curMonthNum}-01`);
  const [endDate, setEndDate] = useState(`${defaultYear}-${curMonthNum}-15`);
  const [selectedDept, setSelectedDept] = useState('ALL');

  const [isExporting, setIsExporting] = useState(false);

  // Computed properties for Monthly View
  const curMonthObj = MONTHS[targetMonthIdx] || { name: 'October', days: 31 };
  const daysInMonth = curMonthObj.days || 31;
  const totalStaffCount = allRosterEmployees.length;

  const departmentList = useMemo(() => {
    return (activeDepartments || []).map(d => d.name).filter(Boolean);
  }, [activeDepartments]);

  // Compute selected range length
  const rangeDaysCount = useMemo(() => {
    if (!startDate || !endDate) return 0;
    const s = new Date(startDate);
    const e = new Date(endDate);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) return 0;
    const diffTime = Math.abs(e - s);
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
  }, [startDate, endDate]);

  if (!isOpen) return null;

  const orgLabel = currentOrgConfig?.label || 'Yash Honda';

  // Quick Range Presets
  const applyPreset = (preset) => {
    const y = defaultYear;
    const m = curMonthNum;
    if (preset === '7days') {
      setStartDate(`${y}-${m}-01`);
      setEndDate(`${y}-${m}-07`);
    } else if (preset === '15days') {
      setStartDate(`${y}-${m}-01`);
      setEndDate(`${y}-${m}-15`);
    } else if (preset === 'mtd') {
      setStartDate(`${y}-${m}-01`);
      const today = new Date();
      const d = String(Math.min(today.getDate(), daysInMonth)).padStart(2, '0');
      setEndDate(`${y}-${m}-${d}`);
    } else if (preset === 'fullmonth') {
      setStartDate(`${y}-${m}-01`);
      setEndDate(`${y}-${m}-${String(daysInMonth).padStart(2, '0')}`);
    }
  };

  // Monthly Export Handler
  const handleDownloadMonthly = async () => {
    setIsExporting(true);
    toast('Generating monthly spreadsheet…', 'info');
    try {
      if (reportFormat === 'dept-muster') {
        const res = await exportDepartmentMatrixToExcel({
          activeDepartments,
          selectedMonthIdx: targetMonthIdx,
          currentOrgKey,
          orgLabel
        });
        toast(`Exported ${res.filename} successfully (${res.count} records)`, 'success');
      } else {
        const res = await exportMasterBiometricToExcel({
          allEmps: allRosterEmployees,
          selectedMonthIdx: targetMonthIdx,
          selectedYear: targetYear,
          currentOrgKey,
          orgLabel,
          rules
        });
        toast(`Exported ${res.filename} successfully (${res.count} records)`, 'success');
      }
      closeModal();
    } catch (err) {
      console.error(err);
      toast('Export failed: ' + err.message, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  // Date Range Export Handler
  const handleDownloadDateRange = async () => {
    if (rangeDaysCount <= 0) {
      toast('Please select a valid date range (start date must be before end date)', 'error');
      return;
    }
    if (rangeDaysCount > 62) {
      toast('Date range exceeds 62 days. Please choose a range within 2 months.', 'error');
      return;
    }

    setIsExporting(true);
    toast(`Generating custom date range report (${rangeDaysCount} days)…`, 'info');
    try {
      const res = await exportDateRangeReportToExcel({
        activeDepartments,
        startDate,
        endDate,
        selectedDept,
        currentOrgKey,
        orgLabel,
        rules
      });
      toast(`Exported ${res.filename} successfully (${res.count} employees)`, 'success');
      closeModal();
    } catch (err) {
      console.error(err);
      toast('Export failed: ' + err.message, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div id="exportReportModal" className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-4">
      {/* Backdrop */}
      <div onClick={closeModal} className="absolute inset-0 bg-slate-950/60 backdrop-blur-md transition-opacity"></div>

      {/* Modal Dialog Card */}
      <div className="relative w-full max-w-xl bg-white dark:bg-[#151D2A] rounded-3xl shadow-2xl border border-slate-200/90 dark:border-white/10 overflow-hidden flex flex-col transform transition-all animate-popover">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200/80 dark:border-white/10 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-500/25 shadow-xs shrink-0">
              <i className="fa-solid fa-file-excel text-base"></i>
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
                Export Attendance &amp; Payroll Reports
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Generate formatted Excel (.xlsx) files for audits and management reviews
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="w-7 h-7 rounded-lg hover:bg-slate-200 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Tab Switcher: Monthly vs Custom Date Range */}
        <div className="px-5 pt-3 pb-1 border-b border-slate-100 dark:border-white/5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('monthly')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'monthly'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <i className="fa-solid fa-calendar-days text-[10px]"></i>
            <span>Monthly Register</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('range')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'range'
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <i className="fa-solid fa-calendar-week text-[10px]"></i>
            <span>Custom Date Range (From – To)</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar text-xs">
          {/* TAB 1: MONTHLY REGISTER */}
          {activeTab === 'monthly' && (
            <div className="space-y-4">
              {/* Selectors Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Month Dropdown */}
                <div>
                  <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    Select Month
                  </label>
                  <select
                    value={targetMonthIdx}
                    onChange={(e) => setTargetMonthIdx(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    {MONTHS.map((m, idx) => (
                      <option key={idx} value={idx}>
                        {m.name} ({m.days || 31} Days)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Year Dropdown */}
                <div>
                  <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    Select Year
                  </label>
                  <select
                    value={targetYear}
                    onChange={(e) => setTargetYear(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                  >
                    {[2024, 2025, 2026, 2027].map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Format Choice */}
              <div>
                <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1.5">
                  Report Format
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div
                    onClick={() => setReportFormat('dept-muster')}
                    className={`p-3 rounded-2xl border transition cursor-pointer ${
                      reportFormat === 'dept-muster'
                        ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/40 text-slate-900 dark:text-white ring-1 ring-indigo-500'
                        : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold mb-1">
                      <i className="fa-solid fa-table-list text-indigo-500"></i>
                      <span>Department Muster</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                      31-day attendance grid with Total Paid Days, Late Deductions &amp; Overtime.
                    </p>
                  </div>

                  <div
                    onClick={() => setReportFormat('master-biometric')}
                    className={`p-3 rounded-2xl border transition cursor-pointer ${
                      reportFormat === 'master-biometric'
                        ? 'border-purple-500 bg-purple-50/50 dark:bg-purple-950/40 text-slate-900 dark:text-white ring-1 ring-purple-500'
                        : 'border-slate-200 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold mb-1">
                      <i className="fa-solid fa-fingerprint text-purple-500"></i>
                      <span>Master Biometric Log</span>
                    </div>
                    <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug">
                      8-metric punch breakdown (In/Out, Duration, Late Mins, Early Mins, OT).
                    </p>
                  </div>
                </div>
              </div>

              {/* Visual Breakdown Bento Chart */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/10 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <i className="fa-solid fa-chart-pie text-indigo-500"></i>
                    <span>Scope Summary ({curMonthObj.name} {targetYear})</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400 uppercase">
                    {orgLabel}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200/60 dark:border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">STAFF</div>
                    <strong className="text-sm font-black font-mono text-slate-900 dark:text-white">
                      {totalStaffCount}
                    </strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200/60 dark:border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">MONTH DAYS</div>
                    <strong className="text-sm font-black font-mono text-indigo-600 dark:text-indigo-400">
                      {daysInMonth}
                    </strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200/60 dark:border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">DEPTS</div>
                    <strong className="text-sm font-black font-mono text-emerald-600 dark:text-emerald-400">
                      {departmentList.length}
                    </strong>
                  </div>
                </div>

                {/* Status Color Distribution Bar */}
                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-semibold text-slate-500">
                    <span>Attendance Distribution Palette</span>
                    <span>100% Comprehensive</span>
                  </div>
                  <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-800">
                    <div className="bg-emerald-500 h-full w-[65%]" title="Present ~65%"></div>
                    <div className="bg-indigo-500 h-full w-[15%]" title="Weekly Off ~15%"></div>
                    <div className="bg-amber-500 h-full w-[12%]" title="Late / Half Day ~12%"></div>
                    <div className="bg-rose-500 h-full w-[8%]" title="Absent ~8%"></div>
                  </div>
                  <div className="flex items-center justify-between text-[9.5px] text-slate-400 pt-0.5">
                    <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>Present</span>
                    <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-indigo-500"></span>WO</span>
                    <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-500"></span>Late/HD</span>
                    <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>Absent</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: CUSTOM DATE RANGE ("SOME DATE TO SOME DATE") */}
          {activeTab === 'range' && (
            <div className="space-y-4">
              {/* Date Inputs Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    From Date (Start)
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                    To Date (End)
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                  />
                </div>
              </div>

              {/* Quick Presets Ribbon */}
              <div>
                <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                  Quick Presets
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { id: '7days', label: 'First 7 Days' },
                    { id: '15days', label: 'First 15 Days' },
                    { id: 'mtd', label: 'Month to Date (MTD)' },
                    { id: 'fullmonth', label: 'Full Month' }
                  ].map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 text-[10.5px] font-semibold border border-slate-200/80 dark:border-white/10 transition cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Department Filter */}
              <div>
                <label className="text-[10.5px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block mb-1">
                  Department Scope
                </label>
                <select
                  value={selectedDept}
                  onChange={(e) => setSelectedDept(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 font-bold text-slate-800 dark:text-slate-100 focus:outline-none"
                >
                  <option value="ALL">All Departments (Entire Organization)</option>
                  {departmentList.map(dept => (
                    <option key={dept} value={dept}>{dept}</option>
                  ))}
                </select>
              </div>

              {/* Range Telemetry Card */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/80 dark:border-white/10 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <i className="fa-solid fa-calendar-check text-emerald-500"></i>
                    <span>Selected Date Range Breakdown</span>
                  </span>
                  <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">
                    {rangeDaysCount} Days in Range
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200/60 dark:border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">FROM &bull; TO</div>
                    <strong className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200">
                      {startDate} → {endDate}
                    </strong>
                  </div>
                  <div className="p-2 rounded-xl bg-white dark:bg-white/5 border border-slate-200/60 dark:border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">STAFF FILTER</div>
                    <strong className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200">
                      {selectedDept === 'ALL' ? `${totalStaffCount} Staff (All)` : selectedDept}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200/80 dark:border-white/10 flex items-center justify-between shrink-0">
          <button
            type="button"
            onClick={closeModal}
            className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-700 dark:text-slate-300 font-bold text-xs transition cursor-pointer"
          >
            Cancel
          </button>

          {activeTab === 'monthly' ? (
            <button
              type="button"
              disabled={isExporting}
              onClick={handleDownloadMonthly}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-600/25 transition-all flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50"
            >
              {isExporting ? (
                <>
                  <i className="fa-solid fa-spinner animate-spin"></i>
                  <span>Generating...</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-file-arrow-down"></i>
                  <span>Download Monthly Excel (.xlsx)</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled={isExporting || rangeDaysCount <= 0}
              onClick={handleDownloadDateRange}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-md shadow-indigo-600/25 transition-all flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50"
            >
              {isExporting ? (
                <>
                  <i className="fa-solid fa-spinner animate-spin"></i>
                  <span>Generating...</span>
                </>
              ) : (
                <>
                  <i className="fa-solid fa-file-arrow-down"></i>
                  <span>Download Date-Range Excel ({rangeDaysCount}d)</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
