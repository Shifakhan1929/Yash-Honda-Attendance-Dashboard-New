import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useOrgStore, useRealtimeTick } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchBiometricHistory } from '../../api/apiClient';
import { getIstCurrentDate } from '../../utils/dateHelpers';
import { exportMasterAttendanceHistoryToExcel, canExportData } from '../../utils/excelService';

function toIstDateIso(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDefaultRange(preset = '7d') {
  const ist = getIstCurrentDate();
  const base = new Date(ist.year, ist.monthIdx, ist.day);
  const todayIso = toIstDateIso(base);

  if (preset === 'today') {
    return { startDate: todayIso, endDate: todayIso };
  }
  if (preset === 'yesterday') {
    const yday = new Date(ist.year, ist.monthIdx, ist.day - 1);
    const yIso = toIstDateIso(yday);
    return { startDate: yIso, endDate: yIso };
  }
  if (preset === 'month') {
    const monthStart = new Date(ist.year, ist.monthIdx, 1);
    return { startDate: toIstDateIso(monthStart), endDate: todayIso };
  }
  const sevenBack = new Date(ist.year, ist.monthIdx, ist.day - 6);
  return { startDate: toIstDateIso(sevenBack), endDate: todayIso };
}

function formatDisplayDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '--';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d).padStart(2, '0')} ${months[m - 1] || ''} ${y} (${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()]})`;
}

function getStatusPillStyle(code) {
  const c = String(code || '').trim().toUpperCase();
  if (c === 'P') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (c.startsWith('LT')) return 'bg-amber-50 text-amber-800 border-amber-200';
  if (c.startsWith('EG')) return 'bg-orange-50 text-orange-800 border-orange-200';
  if (c === 'HD') return 'bg-blue-50 text-blue-700 border-blue-200';
  if (c === 'MP') return 'bg-sky-50 text-sky-800 border-sky-200';
  if (c === 'A' || c === 'LOP') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-slate-100 text-slate-700 border-slate-200';
}

function getRoleBadgeStyle(role) {
  switch (role) {
    case 'in': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'out': return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    case 'single': return 'bg-amber-50 text-amber-800 border-amber-200';
    default: return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export default function MasterAttendanceTab() {
  const {
    currentOrgKey,
    currentOrgConfig,
    allRosterEmployees,
    openEmployeeFromPortal
  } = useOrgStore();
  const { currentUser } = useAuth();
  const { toast } = useModal();

  const initialRange = useMemo(() => getDefaultRange('7d'), []);
  const [viewMode, setViewMode] = useState('daily'); // 'daily' | 'raw'
  const [datePreset, setDatePreset] = useState('7d');
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedBranch, setSelectedBranch] = useState('ALL');
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedDeviceSn, setSelectedDeviceSn] = useState('ALL');
  const [selectedEmpKey, setSelectedEmpKey] = useState('ALL');
  const [selectedPunchRole, setSelectedPunchRole] = useState('all');

  const [page, setPage] = useState(1);
  const [limit] = useState(50);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState({
    summary: { totalPunches: 0, dailyRecords: 0, uniqueStaff: 0, singlePunchDays: 0, unmatchedPunches: 0 },
    filterOptions: { branches: [], departments: [], devices: [] },
    rows: [],
    pagination: { page: 1, limit: 50, total: 0, totalPages: 1 }
  });
  const [expandedRowId, setExpandedRowId] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const rosterEmpLookup = useMemo(() => {
    const map = new Map();
    (allRosterEmployees || []).forEach((e) => {
      if (e.empKey) map.set(String(e.empKey), e);
      if (e.punc) map.set(String(e.punc), e);
    });
    return map;
  }, [allRosterEmployees]);

  const sortedRosterOptions = useMemo(() => {
    return [...(allRosterEmployees || [])].sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
  }, [allRosterEmployees]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetchBiometricHistory({
        orgKey: currentOrgKey || 'yashhonda',
        mode: viewMode,
        startDate,
        endDate,
        branch: selectedBranch,
        dept: selectedDept,
        deviceSn: selectedDeviceSn,
        empKey: selectedEmpKey,
        punchRole: selectedPunchRole,
        search: debouncedSearch,
        page,
        limit
      });
      if (res && res.ok) {
        setData({
          summary: res.summary || { totalPunches: 0, dailyRecords: 0, uniqueStaff: 0, singlePunchDays: 0, unmatchedPunches: 0 },
          filterOptions: res.filterOptions || { branches: [], departments: [], devices: [] },
          rows: Array.isArray(res.rows) ? res.rows : [],
          pagination: res.pagination || { page: 1, limit, total: 0, totalPages: 1 }
        });
      } else {
        setError((res && res.error) || 'Failed to load Master Attendance punch history.');
      }
    } catch (err) {
      setError(err?.message || 'Unable to load Master Attendance history.');
    } finally {
      setLoading(false);
    }
  }, [
    currentOrgKey,
    viewMode,
    startDate,
    endDate,
    selectedBranch,
    selectedDept,
    selectedDeviceSn,
    selectedEmpKey,
    selectedPunchRole,
    debouncedSearch,
    page,
    limit
  ]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const masterAttendanceTick = useRealtimeTick(['attendance', 'employee', 'all']);
  useEffect(() => {
    if (masterAttendanceTick > 0) {
      loadHistory();
    }
  }, [masterAttendanceTick, loadHistory]);

  const applyPreset = (presetKey) => {
    const next = getDefaultRange(presetKey);
    setDatePreset(presetKey);
    setStartDate(next.startDate);
    setEndDate(next.endDate);
    setPage(1);
  };

  const handleModeSwitch = (nextMode) => {
    setViewMode(nextMode);
    if (nextMode === 'daily' && (selectedPunchRole === 'in' || selectedPunchRole === 'out')) {
      setSelectedPunchRole('all');
    }
    setPage(1);
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await fetchBiometricHistory({
        orgKey: currentOrgKey || 'yashhonda',
        mode: viewMode,
        startDate,
        endDate,
        branch: selectedBranch,
        dept: selectedDept,
        deviceSn: selectedDeviceSn,
        empKey: selectedEmpKey,
        punchRole: selectedPunchRole,
        search: debouncedSearch,
        page: 1,
        limit: 5000,
        exportAll: true
      });
      const exportRows = (res && res.ok && Array.isArray(res.rows)) ? res.rows : [];
      if (exportRows.length === 0) {
        toast('No punch records in the selected filter to export.', 'info');
        return;
      }
      const out = await exportMasterAttendanceHistoryToExcel({
        mode: viewMode,
        orgLabel: currentOrgConfig?.label || 'Yash Honda',
        startDate,
        endDate,
        rows: exportRows
      });
      toast(`Exported ${out.count} Master Attendance record(s) to Excel`, 'success');
    } catch (err) {
      toast('Export failed: ' + (err?.message || 'Unknown error'), 'error');
    } finally {
      setExporting(false);
    }
  };

  const resetFilters = () => {
    const next = getDefaultRange('7d');
    setDatePreset('7d');
    setStartDate(next.startDate);
    setEndDate(next.endDate);
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedBranch('ALL');
    setSelectedDept('ALL');
    setSelectedDeviceSn('ALL');
    setSelectedEmpKey('ALL');
    setSelectedPunchRole('all');
    setPage(1);
  };

  const { summary, filterOptions, rows, pagination } = data;
  const userCanExport = canExportData(currentUser?.role);

  return (
    <div id="master-attendance-tab" className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FFFBFB]">
      {/* Header Banner */}
      <div className="px-4 md:px-6 py-3.5 bg-white border-b border-red-200/70 flex flex-wrap items-center justify-between gap-3 shrink-0 pr-14">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
            <i className="fa-solid fa-fingerprint text-lg"></i>
          </div>
          <div>
            <h1 className="text-base md:text-lg font-black text-slate-900 tracking-tight leading-tight">
              Master Attendance
            </h1>
            <p className="text-xs text-slate-500 font-medium">
              Complete employee Punch IN &amp; Punch OUT history across all biometric devices
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            id="btn-master-att-refresh"
            onClick={loadHistory}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold border border-slate-200 shadow-2xs transition cursor-pointer disabled:opacity-50"
          >
            <i className={`fa-solid fa-rotate text-[11px] ${loading ? 'fa-spin' : ''}`}></i>
            <span>Refresh</span>
          </button>

          {userCanExport && (
            <button
              type="button"
              id="btn-master-att-export"
              onClick={handleExport}
              disabled={exporting || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold border border-emerald-200 shadow-2xs transition cursor-pointer disabled:opacity-50"
            >
              <i className={`fa-solid ${exporting ? 'fa-circle-notch fa-spin' : 'fa-file-excel'} text-emerald-600 text-xs`}></i>
              <span>{exporting ? 'Exporting…' : 'Export Excel'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 md:p-6 space-y-4">
        {/* KPI Strip */}
        <div id="master-attendance-kpis" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-2xl border border-red-200/70 p-3.5 shadow-2xs">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
              Daily Punch Records
            </span>
            <strong id="kpi-ma-daily" className="text-xl font-black font-mono text-slate-900 mt-0.5 block">
              {summary.dailyRecords}
            </strong>
            <span className="text-[10.5px] text-slate-500">Employee day logs</span>
          </div>

          <div className="bg-white rounded-2xl border border-red-200/70 p-3.5 shadow-2xs">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
              Total Biometric Scans
            </span>
            <strong id="kpi-ma-total" className="text-xl font-black font-mono text-red-600 mt-0.5 block">
              {summary.totalPunches}
            </strong>
            <span className="text-[10.5px] text-slate-500">All IN / OUT scans</span>
          </div>

          <div className="bg-white rounded-2xl border border-red-200/70 p-3.5 shadow-2xs">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
              Staff Punched
            </span>
            <strong id="kpi-ma-staff" className="text-xl font-black font-mono text-emerald-600 mt-0.5 block">
              {summary.uniqueStaff}
            </strong>
            <span className="text-[10.5px] text-slate-500">Unique employees</span>
          </div>

          <div className="bg-white rounded-2xl border border-red-200/70 p-3.5 shadow-2xs">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
              Single Punch (No Out)
            </span>
            <strong id="kpi-ma-single" className="text-xl font-black font-mono text-amber-600 mt-0.5 block">
              {summary.singlePunchDays}
            </strong>
            <span className="text-[10.5px] text-slate-500">Pending / Missing out</span>
          </div>

          <div className="bg-white rounded-2xl border border-red-200/70 p-3.5 shadow-2xs">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-slate-400 block">
              Unmatched Machine IDs
            </span>
            <strong
              id="kpi-ma-unmatched"
              className={`text-xl font-black font-mono mt-0.5 block ${summary.unmatchedPunches > 0 ? 'text-rose-600' : 'text-slate-700'}`}
            >
              {summary.unmatchedPunches}
            </strong>
            <span className="text-[10.5px] text-slate-500">Unmapped raw scans</span>
          </div>
        </div>

        {/* Filter & View Mode Toolbar */}
        <div className="bg-white rounded-2xl border border-red-200/70 p-3.5 shadow-2xs space-y-3">
          {/* Row 1: View Switcher + Date Presets + Custom Dates */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 gap-1">
              <button
                type="button"
                id="btn-master-att-daily"
                onClick={() => handleModeSwitch('daily')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer flex items-center gap-1.5 ${viewMode === 'daily'
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'}`}
              >
                <i className="fa-solid fa-arrows-left-right text-[10px]"></i>
                <span>Daily In / Out History</span>
              </button>
              <button
                type="button"
                id="btn-master-att-raw"
                onClick={() => handleModeSwitch('raw')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer flex items-center gap-1.5 ${viewMode === 'raw'
                  ? 'bg-red-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'}`}
              >
                <i className="fa-solid fa-list-ul text-[10px]"></i>
                <span>All Raw Punches</span>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[
                { key: 'today', label: 'Today' },
                { key: 'yesterday', label: 'Yesterday' },
                { key: '7d', label: 'Last 7 Days' },
                { key: 'month', label: 'This Month' }
              ].map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => applyPreset(p.key)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${datePreset === p.key
                    ? 'bg-red-50 text-red-700 border-red-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}
                >
                  {p.label}
                </button>
              ))}

              <div className="flex items-center gap-1.5 text-xs">
                <input
                  type="date"
                  value={startDate}
                  aria-label="Start Date"
                  onChange={(e) => {
                    setDatePreset('custom');
                    setStartDate(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-mono font-semibold focus:outline-none focus:border-red-400"
                />
                <span className="text-slate-400 font-bold">to</span>
                <input
                  type="date"
                  value={endDate}
                  aria-label="End Date"
                  onChange={(e) => {
                    setDatePreset('custom');
                    setEndDate(e.target.value);
                    setPage(1);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-mono font-semibold focus:outline-none focus:border-red-400"
                />
              </div>
            </div>
          </div>

          {/* Row 2: Search & Dropdown Filters */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
            <div className="relative sm:col-span-2 lg:col-span-2">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs pointer-events-none"></i>
              <input
                type="text"
                id="master-att-search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search employee, punch ID #, device SN, branch..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50/70 focus:bg-white text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-red-400"
              />
            </div>

            <select
              value={selectedEmpKey}
              aria-label="Filter by Employee"
              onChange={(e) => { setSelectedEmpKey(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-red-400"
            >
              <option value="ALL">All Employees ({sortedRosterOptions.length})</option>
              {sortedRosterOptions.map((e) => {
                const k = e.empKey || e.id || `punc_${e.punc}`;
                return (
                  <option key={k} value={k}>
                    {e.name} {e.punc ? `(#${e.punc})` : ''}
                  </option>
                );
              })}
            </select>

            <select
              value={selectedBranch}
              aria-label="Filter by Branch"
              onChange={(e) => { setSelectedBranch(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-red-400"
            >
              <option value="ALL">All Branches</option>
              {(filterOptions.branches || []).map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>

            <select
              value={selectedDept}
              aria-label="Filter by Department"
              onChange={(e) => { setSelectedDept(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-red-400"
            >
              <option value="ALL">All Departments</option>
              {(filterOptions.departments || []).map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>

            <select
              value={selectedDeviceSn}
              aria-label="Filter by Biometric Machine"
              onChange={(e) => { setSelectedDeviceSn(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-red-400"
            >
              <option value="ALL">All Machines</option>
              {(filterOptions.devices || []).map((d) => (
                <option key={d.deviceSn} value={d.deviceSn}>
                  {d.deviceName} ({d.deviceSn})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <select
                value={selectedPunchRole}
                aria-label="Filter by Punch Type"
                onChange={(e) => { setSelectedPunchRole(e.target.value); setPage(1); }}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:border-red-400"
              >
                <option value="all">All Punch Status</option>
                {viewMode === 'raw' && <option value="in">Punch IN Only</option>}
                {viewMode === 'raw' && <option value="out">Punch OUT Only</option>}
                <option value="single">Single Punch Only</option>
                <option value="unmatched">Unmatched Scans</option>
              </select>

              <button
                type="button"
                onClick={resetFilters}
                title="Reset filters"
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 text-xs font-bold cursor-pointer shrink-0"
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center justify-between gap-3">
            <span>
              <i className="fa-solid fa-triangle-exclamation mr-2"></i>
              {error}
            </span>
            <button
              type="button"
              onClick={loadHistory}
              className="px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold cursor-pointer hover:bg-rose-700"
            >
              Retry
            </button>
          </div>
        )}

        {/* History Data Table */}
        <div className="bg-white rounded-2xl border border-red-200/70 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto custom-scrollbar">
            {viewMode === 'daily' ? (
              <table id="master-attendance-daily-table" className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-red-50/70 border-b border-red-200/70 text-[10.5px] font-mono uppercase text-slate-600">
                    <th className="py-3 px-3.5 font-extrabold whitespace-nowrap">Date (IST)</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap">ID</th>
                    <th className="py-3 px-3.5 font-extrabold">Employee</th>
                    <th className="py-3 px-3 font-extrabold">Branch / Dept</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap">Shift</th>
                    <th className="py-3 px-3.5 font-extrabold whitespace-nowrap">Punch IN</th>
                    <th className="py-3 px-3.5 font-extrabold whitespace-nowrap">Punch OUT</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap">All Day Punches</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap text-center">Duration</th>
                    <th className="py-3 px-3.5 font-extrabold whitespace-nowrap text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && rows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-500">
                        <i className="fa-solid fa-circle-notch fa-spin text-lg text-red-600 mr-2"></i>
                        Loading punch IN / OUT history...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-500">
                        No biometric punch IN / OUT records found for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => {
                      const isExpanded = expandedRowId === row.id;
                      const matchedEmp = rosterEmpLookup.get(row.empKey) || rosterEmpLookup.get(row.enrollNumber) || null;

                      return (
                        <React.Fragment key={row.id}>
                          <tr className="hover:bg-red-50/25 transition-colors">
                            <td className="py-2.5 px-3.5 font-mono text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                              {formatDisplayDate(row.dateIso)}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] font-bold text-red-600 whitespace-nowrap">
                              #{row.enrollNumber || '--'}
                            </td>
                            <td className="py-2.5 px-3.5">
                              {matchedEmp ? (
                                <button
                                  type="button"
                                  onClick={() => openEmployeeFromPortal(matchedEmp, '', 'today', 'employee-portal')}
                                  className="font-bold text-slate-900 hover:text-red-600 hover:underline text-left cursor-pointer"
                                  title="Open Employee Portal"
                                >
                                  {row.empName}
                                </button>
                              ) : (
                                <span className={`font-bold ${row.isMatched ? 'text-slate-900' : 'text-rose-700'}`}>
                                  {row.empName}
                                </span>
                              )}
                              <div className="text-[10.5px] text-slate-400 truncate max-w-[180px]">
                                {row.empDesig || 'Staff'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-slate-700 text-[11px]">{row.empBranch || '--'}</div>
                              <div className="text-[10px] text-slate-400">{row.empDept || 'General'}</div>
                              {row.isCrossLocation && (
                                <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.2 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[9px] font-bold">
                                  Cross-Branch
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                              {row.shiftLabel || '--'}
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              <div className="font-mono font-extrabold text-emerald-700 text-xs">
                                {row.inTimeHms || row.inTime || '--'}
                              </div>
                              <div className="text-[10px] text-slate-400 truncate max-w-[140px]" title={`${row.inDeviceName} (${row.inDeviceSn})`}>
                                {row.inDeviceName || row.inLocation}
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 whitespace-nowrap">
                              {row.isSinglePunch ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                                  Pending / Single Punch
                                </span>
                              ) : (
                                <>
                                  <div className="font-mono font-extrabold text-indigo-700 text-xs">
                                    {row.outTimeHms || row.outTime || '--'}
                                  </div>
                                  <div className="text-[10px] text-slate-400 truncate max-w-[140px]" title={`${row.outDeviceName} (${row.outDeviceSn})`}>
                                    {row.outDeviceName || row.outLocation}
                                  </div>
                                </>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <button
                                type="button"
                                onClick={() => setExpandedRowId(isExpanded ? null : row.id)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-red-50 border border-slate-200 hover:border-red-200 text-slate-700 text-[11px] font-bold cursor-pointer transition"
                              >
                                <span className="font-mono">{row.scanCount}</span>
                                <span>scan{row.scanCount === 1 ? '' : 's'}</span>
                                <i className={`fa-solid fa-chevron-${isExpanded ? 'up' : 'down'} text-[9px] text-slate-400`}></i>
                              </button>
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700 whitespace-nowrap">
                              {row.duration || '--'}
                            </td>
                            <td className="py-2.5 px-3.5 text-center whitespace-nowrap">
                              <span className={`inline-block px-2 py-0.5 rounded-md border text-[10.5px] font-mono font-extrabold ${getStatusPillStyle(row.status)}`}>
                                {row.status || '--'}
                              </span>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/80">
                              <td colSpan={10} className="px-6 py-3">
                                <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                                  Complete Punch Sequence on {formatDisplayDate(row.dateIso)}
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  {(row.scanTimes || []).map((sc, idx) => (
                                    <div
                                      key={sc.id || idx}
                                      className={`px-2.5 py-1.5 rounded-xl border text-[11px] flex items-center gap-2 ${getRoleBadgeStyle(sc.role)}`}
                                    >
                                      <span className="font-extrabold">{sc.label}</span>
                                      <span className="font-mono font-black">{sc.timeHms || sc.timeStr}</span>
                                      <span className="text-[10px] opacity-80">({sc.location} · {sc.deviceSn})</span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <table id="master-attendance-raw-table" className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-red-50/70 border-b border-red-200/70 text-[10.5px] font-mono uppercase text-slate-600">
                    <th className="py-3 px-3.5 font-extrabold whitespace-nowrap">Date &amp; Time (IST)</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap">ID</th>
                    <th className="py-3 px-3.5 font-extrabold">Employee</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap">Punch Role</th>
                    <th className="py-3 px-3.5 font-extrabold">Device &amp; Location</th>
                    <th className="py-3 px-3 font-extrabold whitespace-nowrap">Source / Mode</th>
                    <th className="py-3 px-3.5 font-extrabold whitespace-nowrap text-center">Processing</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-500">
                        <i className="fa-solid fa-circle-notch fa-spin text-lg text-red-600 mr-2"></i>
                        Loading raw biometric punch logs...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-500">
                        No raw biometric scans found for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id} className="hover:bg-red-50/25 transition-colors">
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <div className="font-mono font-bold text-slate-900 text-xs">{r.timeHms || r.timeStr}</div>
                          <div className="font-mono text-[10.5px] text-slate-400">{formatDisplayDate(r.dateIso)}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] font-bold text-red-600 whitespace-nowrap">
                          #{r.enrollNumber || '--'}
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className={`font-bold ${r.isMatched ? 'text-slate-900' : 'text-rose-700'}`}>
                            {r.empName}
                          </div>
                          <div className="text-[10.5px] text-slate-400">
                            {r.empDept} &bull; {r.empBranch}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10.5px] font-extrabold ${getRoleBadgeStyle(r.derivedRole)}`}>
                            <span>{r.derivedLabel}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3.5">
                          <div className="font-semibold text-slate-800 text-[11px]">{r.deviceName}</div>
                          <div className="text-[10px] font-mono text-slate-400">{r.location} &bull; {r.deviceSn}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="text-[11px] font-semibold text-slate-700 capitalize">
                            {String(r.sourceChannel || '').replace(/_/g, ' ')}
                          </div>
                          <div className="text-[10px] text-slate-400 capitalize">{r.verifyMode || 'fingerprint'}</div>
                        </td>
                        <td className="py-2.5 px-3.5 text-center whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${r.processingStatus === 'processed'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : r.processingStatus === 'unmatched'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                            {r.processingStatus || 'pending'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-500 font-medium">
              Showing page <strong className="text-slate-800 font-mono">{pagination.page}</strong> of{' '}
              <strong className="text-slate-800 font-mono">{pagination.totalPages}</strong> &bull;{' '}
              <strong className="text-slate-800 font-mono">{pagination.total}</strong> total record(s)
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pagination.page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 font-bold text-xs cursor-pointer hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages || loading}
                onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                className="px-3 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 font-bold text-xs cursor-pointer hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
