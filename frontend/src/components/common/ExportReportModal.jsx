// Export Attendance & Payroll Reports Modal with Monthly & Custom Date-Range Options

import React, { useState, useMemo, useEffect } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useRules } from '../../context/RulesContext';
import { useAuth } from '../../context/AuthContext';
import { MONTHS, CURRENT_YEAR } from '../../utils/constants';
import {
  exportDepartmentMatrixToExcel,
  exportMasterBiometricToExcel,
  exportDateRangeReportToExcel,
  canExportData
} from '../../utils/excelService';

export default function ExportReportModal() {
  const { activeModal, closeModal, toast } = useModal();
  const { currentUser } = useAuth();
  const {
    activeDepartments,
    allRosterEmployees,
    selectedMonthIdx,
    selectedYear,
    currentOrgKey,
    currentOrgConfig
  } = useOrgStore();
  const { rules } = useRules();

  const isOpen = activeModal?.id === 'exportReportModal' && canExportData(currentUser?.role);

  // Tabs: 'monthly' | 'range'
  const [activeTab, setActiveTab] = useState('monthly');

  // Monthly options
  const [targetMonthIdx, setTargetMonthIdx] = useState(selectedMonthIdx ?? 9);
  const [targetYear, setTargetYear] = useState(selectedYear || CURRENT_YEAR);
  const [reportFormat, setReportFormat] = useState('dept-muster'); // 'dept-muster' | 'master-biometric'

  // Custom date range options
  const curMonthNum = String((targetMonthIdx !== undefined ? targetMonthIdx : 9) + 1).padStart(2, '0');
  const defaultYear = targetYear || 2026;
  const [startDate, setStartDate] = useState(`${defaultYear}-${curMonthNum}-01`);
  const [endDate, setEndDate] = useState(`${defaultYear}-${curMonthNum}-15`);
  const [selectedDept, setSelectedDept] = useState('ALL');

  const [isExporting, setIsExporting] = useState(false);

  // Sync month/year with navbar selection whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    const mIdx = selectedMonthIdx ?? 9;
    const yr = selectedYear || CURRENT_YEAR;
    const mStr = String(mIdx + 1).padStart(2, '0');
    setTargetMonthIdx(mIdx);
    setTargetYear(yr);
    setStartDate(`${yr}-${mStr}-01`);
    setEndDate(`${yr}-${mStr}-15`);
  }, [isOpen, selectedMonthIdx, selectedYear]);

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
    <div id="exportReportModal" style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-3 sm:p-4">
      {/* Backdrop */}
      <div onClick={closeModal} className="absolute inset-0 bg-slate-950/60 backdrop-blur-md transition-opacity"></div>

      {/* Modal Dialog Card */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FECACA',
          borderTop: '4px solid #DC2626',
          boxShadow: '0 24px 56px -12px rgba(220, 38, 38, 0.24)',
          maxHeight: '90dvh'
        }}
        className="relative w-full max-w-xl rounded-3xl overflow-hidden flex flex-col transform transition-all animate-popover"
      >
        {/* Header */}
        <div
          style={{
            background: 'linear-gradient(90deg, #FFF5F5 0%, #FFFFFF 65%)',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="px-5 py-4 flex items-center justify-between shrink-0"
        >
          <div className="flex items-center gap-3">
            <div
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)'
              }}
              className="w-10 h-10 rounded-xl text-white flex items-center justify-center shrink-0"
            >
              <i className="fa-solid fa-file-excel text-base"></i>
            </div>
            <div>
              <h2 style={{ color: '#0F172A' }} className="text-sm font-black leading-tight">
                Export Attendance Reports
              </h2>
              <p style={{ color: '#64748B' }} className="text-[11px] mt-0.5">
                Generate formatted Excel (.xlsx) files for audits and management reviews
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            style={{ color: '#991B1B', border: '1px solid #FECACA', backgroundColor: '#FFFFFF' }}
            className="w-8 h-8 rounded-xl hover:bg-red-50 flex items-center justify-center transition cursor-pointer"
            title="Close"
          >
            <i className="fa-solid fa-xmark text-xs"></i>
          </button>
        </div>

        {/* Tab Switcher: Monthly vs Custom Date Range */}
        <div
          style={{ backgroundColor: '#FFFBFB', borderBottom: '1px solid #FEE2E2' }}
          className="px-5 py-2.5 flex items-center gap-2 shrink-0"
        >
          <button
            type="button"
            onClick={() => setActiveTab('monthly')}
            style={
              activeTab === 'monthly'
                ? {
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 10px -2px rgba(220, 38, 38, 0.35)'
                  }
                : { backgroundColor: '#FFFFFF', color: '#7F1D1D', border: '1px solid #FECACA' }
            }
            className="px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer hover:opacity-95"
          >
            <i className="fa-solid fa-calendar-days text-[10px]"></i>
            <span>Monthly Register</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('range')}
            style={
              activeTab === 'range'
                ? {
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 10px -2px rgba(220, 38, 38, 0.35)'
                  }
                : { backgroundColor: '#FFFFFF', color: '#7F1D1D', border: '1px solid #FECACA' }
            }
            className="px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer hover:opacity-95"
          >
            <i className="fa-solid fa-calendar-week text-[10px]"></i>
            <span>Custom Date Range (From – To)</span>
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ backgroundColor: '#FFFFFF' }} className="p-5 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar text-xs">
          {/* TAB 1: MONTHLY REGISTER */}
          {activeTab === 'monthly' && (
            <div className="space-y-4">
              {/* Selectors Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Month Dropdown */}
                <div>
                  <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
                    Select Month
                  </label>
                  <select
                    value={targetMonthIdx}
                    onChange={(e) => setTargetMonthIdx(Number(e.target.value))}
                    style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA', color: '#0F172A' }}
                    className="w-full px-3 py-2 rounded-xl font-bold focus:outline-none focus:ring-2 focus:ring-red-500/35 cursor-pointer"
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
                  <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
                    Select Year
                  </label>
                  <select
                    value={targetYear}
                    onChange={(e) => setTargetYear(Number(e.target.value))}
                    style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA', color: '#0F172A' }}
                    className="w-full px-3 py-2 rounded-xl font-bold focus:outline-none focus:ring-2 focus:ring-red-500/35 cursor-pointer"
                  >
                    {[2024, 2025, 2026, 2027].map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Format Choice */}
              <div>
                <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
                  Report Format
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div
                    onClick={() => setReportFormat('dept-muster')}
                    style={
                      reportFormat === 'dept-muster'
                        ? { backgroundColor: '#FEF2F2', border: '1.5px solid #DC2626', color: '#0F172A' }
                        : { backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#475569' }
                    }
                    className="p-3.5 rounded-2xl transition cursor-pointer hover:bg-red-50/40"
                  >
                    <div className="flex items-center gap-2 font-extrabold mb-1">
                      <i style={{ color: '#DC2626' }} className="fa-solid fa-table-list"></i>
                      <span>Department Muster</span>
                    </div>
                    <p style={{ color: '#64748B' }} className="text-[10.5px] leading-snug">
                      31-day attendance grid with Total Net Days, Late Deductions &amp; Overtime.
                    </p>
                  </div>

                  <div
                    onClick={() => setReportFormat('master-biometric')}
                    style={
                      reportFormat === 'master-biometric'
                        ? { backgroundColor: '#FEF2F2', border: '1.5px solid #DC2626', color: '#0F172A' }
                        : { backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#475569' }
                    }
                    className="p-3.5 rounded-2xl transition cursor-pointer hover:bg-red-50/40"
                  >
                    <div className="flex items-center gap-2 font-extrabold mb-1">
                      <i style={{ color: '#DC2626' }} className="fa-solid fa-fingerprint"></i>
                      <span>Master Biometric Log</span>
                    </div>
                    <p style={{ color: '#64748B' }} className="text-[10.5px] leading-snug">
                      8-metric punch breakdown (In/Out, Duration, Late Mins, Early Mins, OT).
                    </p>
                  </div>
                </div>
              </div>

              {/* Visual Breakdown Bento Chart */}
              <div
                style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA' }}
                className="p-4 rounded-2xl space-y-2.5"
              >
                <div className="flex items-center justify-between text-[11px] font-extrabold" style={{ color: '#0F172A' }}>
                  <span className="flex items-center gap-1.5">
                    <i style={{ color: '#DC2626' }} className="fa-solid fa-chart-pie"></i>
                    <span>Scope Summary ({curMonthObj.name} {targetYear})</span>
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }} className="p-2.5 rounded-xl">
                    <div style={{ color: '#64748B' }} className="text-[10px] font-mono font-bold">STAFF</div>
                    <strong style={{ color: '#0F172A' }} className="text-sm font-black font-mono">
                      {totalStaffCount}
                    </strong>
                  </div>
                  <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }} className="p-2.5 rounded-xl">
                    <div style={{ color: '#64748B' }} className="text-[10px] font-mono font-bold">MONTH DAYS</div>
                    <strong style={{ color: '#DC2626' }} className="text-sm font-black font-mono">
                      {daysInMonth}
                    </strong>
                  </div>
                  <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }} className="p-2.5 rounded-xl">
                    <div style={{ color: '#64748B' }} className="text-[10px] font-mono font-bold">DEPTS</div>
                    <strong style={{ color: '#059669' }} className="text-sm font-black font-mono">
                      {departmentList.length}
                    </strong>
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
                  <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
                    From Date (Start)
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA', color: '#0F172A' }}
                    className="w-full px-3 py-2 rounded-xl font-bold focus:outline-none focus:ring-2 focus:ring-red-500/35"
                  />
                </div>

                <div>
                  <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
                    To Date (End)
                  </label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA', color: '#0F172A' }}
                    className="w-full px-3 py-2 rounded-xl font-bold focus:outline-none focus:ring-2 focus:ring-red-500/35"
                  />
                </div>
              </div>

              {/* Quick Presets Ribbon */}
              <div>
                <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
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
                      style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA', color: '#991B1B' }}
                      className="px-3 py-1.5 rounded-xl hover:bg-red-100/70 text-[10.5px] font-bold transition cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Department Filter */}
              <div>
                <label style={{ color: '#7F1D1D' }} className="text-[10.5px] font-extrabold uppercase tracking-wider block mb-1.5">
                  Department Scope
                </label>
                <select
                  value={selectedDept}
                  onChange={(e) => setSelectedDept(e.target.value)}
                  style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA', color: '#0F172A' }}
                  className="w-full px-3 py-2 rounded-xl font-bold focus:outline-none focus:ring-2 focus:ring-red-500/35 cursor-pointer"
                >
                  <option value="ALL">All Departments (Entire Organization)</option>
                  {departmentList.map(dept => (
                    <option key={dept} value={dept}>{dept}</option>
                  ))}
                </select>
              </div>

              {/* Range Telemetry Card */}
              <div
                style={{ backgroundColor: '#FFF5F5', border: '1px solid #FECACA' }}
                className="p-4 rounded-2xl space-y-2.5"
              >
                <div className="flex items-center justify-between text-[11px] font-extrabold" style={{ color: '#0F172A' }}>
                  <span className="flex items-center gap-1.5">
                    <i style={{ color: '#DC2626' }} className="fa-solid fa-calendar-check"></i>
                    <span>Selected Date Range Breakdown</span>
                  </span>
                  <span style={{ color: '#DC2626' }} className="font-mono text-[10px] font-extrabold">
                    {rangeDaysCount} Days in Range
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-center">
                  <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }} className="p-2.5 rounded-xl">
                    <div style={{ color: '#64748B' }} className="text-[10px] font-mono font-bold">FROM &bull; TO</div>
                    <strong style={{ color: '#0F172A' }} className="text-xs font-mono font-bold">
                      {startDate} → {endDate}
                    </strong>
                  </div>
                  <div style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA' }} className="p-2.5 rounded-xl">
                    <div style={{ color: '#64748B' }} className="text-[10px] font-mono font-bold">STAFF FILTER</div>
                    <strong style={{ color: '#0F172A' }} className="text-xs font-mono font-bold">
                      {selectedDept === 'ALL' ? `${totalStaffCount} Staff (All)` : selectedDept}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{ backgroundColor: '#FFFBFB', borderTop: '1px solid #FEE2E2' }}
          className="px-5 py-3.5 flex items-center justify-between shrink-0"
        >
          <button
            type="button"
            onClick={closeModal}
            style={{ backgroundColor: '#FFFFFF', border: '1px solid #FECACA', color: '#991B1B' }}
            className="px-4 py-2 rounded-xl hover:bg-red-50 font-bold text-xs transition cursor-pointer"
          >
            Cancel
          </button>

          {activeTab === 'monthly' ? (
            <button
              type="button"
              disabled={isExporting}
              onClick={handleDownloadMonthly}
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                color: '#FFFFFF',
                boxShadow: '0 8px 18px -4px rgba(220, 38, 38, 0.4)'
              }}
              className="px-5 py-2 rounded-xl font-extrabold text-xs transition-all flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50 hover:opacity-95"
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
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 55%, #B91C1C 100%)',
                color: '#FFFFFF',
                boxShadow: '0 8px 18px -4px rgba(220, 38, 38, 0.4)'
              }}
              className="px-5 py-2 rounded-xl font-extrabold text-xs transition-all flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50 hover:opacity-95"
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
