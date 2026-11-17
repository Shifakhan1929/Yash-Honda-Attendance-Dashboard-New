// Staff Master Directory & Manual Overrides Modal matching dashboard-v1.html lines 4265-4376

import React, { useState, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';

export default function StaffMasterModal() {
  const { activeModal, closeModal, openModal, toast } = useModal();
  const { allRosterEmployees, activeDepartments, updateEmployeeMaster } = useOrgStore();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedLoc, setSelectedLoc] = useState('ALL');
  const [onlyOverridden, setOnlyOverridden] = useState(false);

  const isOpen = activeModal?.id === 'staffMasterModal';

  // Compute unique locations
  const locations = useMemo(() => {
    const locSet = new Set();
    allRosterEmployees.forEach(e => {
      if (e.loc) locSet.add(e.loc);
    });
    return Array.from(locSet);
  }, [allRosterEmployees]);

  // Filter staff list
  const filteredStaff = useMemo(() => {
    return allRosterEmployees.filter(emp => {
      const isOverridden = Boolean(emp.overridden || (emp.masterOverrides && Object.keys(emp.masterOverrides).length > 0));
      if (onlyOverridden && !isOverridden) return false;
      if (selectedDept !== 'ALL' && emp.deptName !== selectedDept && emp.dept !== selectedDept) return false;
      if (selectedLoc !== 'ALL' && emp.loc !== selectedLoc) return false;
      if (!searchTerm) return true;
      const term = searchTerm.toLowerCase();
      return (
        (emp.name && emp.name.toLowerCase().includes(term)) ||
        (emp.punc && String(emp.punc).includes(term)) ||
        (emp.desig && emp.desig.toLowerCase().includes(term)) ||
        (emp.loc && emp.loc.toLowerCase().includes(term))
      );
    });
  }, [allRosterEmployees, searchTerm, selectedDept, selectedLoc, onlyOverridden]);

  const activeOverridesCount = useMemo(() => {
    return allRosterEmployees.filter(e => e.overridden || (e.masterOverrides && Object.keys(e.masterOverrides).length > 0)).length;
  }, [allRosterEmployees]);

  if (!isOpen) return null;

  const handleExportBackup = () => {
    const overrides = {};
    allRosterEmployees.forEach(e => {
      if (e.masterOverrides && Object.keys(e.masterOverrides).length > 0) {
        overrides[e.empKey || e.punc] = e.masterOverrides;
      }
    });
    const blob = new Blob([JSON.stringify(overrides, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'YashHonda_Master_Overrides.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast('Exported master overrides backup JSON', 'success');
  };

  const handleImportBackup = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const parsed = JSON.parse(evt.target.result);
        let count = 0;
        Object.entries(parsed).forEach(([key, val]) => {
          updateEmployeeMaster(key, val);
          count++;
        });
        toast(`Imported ${count} employee overrides!`, 'success');
      } catch (err) {
        toast('Failed to parse overrides JSON: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div id="staff-master-modal" className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div onClick={closeModal} className="absolute inset-0 bg-slate-950/60 backdrop-blur-md"></div>

      {/* Modal Container */}
      <div className="relative w-full max-w-6xl max-h-[90vh] bg-white dark:bg-slate-900 rounded-[1.6rem] ring-1 ring-slate-900/5 dark:ring-white/10 shadow-2xl flex flex-col overflow-hidden animate-popover">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-100 dark:border-white/[0.06] flex items-center justify-between bg-gradient-to-r from-amber-50/70 via-white to-white dark:from-amber-950/20 dark:to-transparent shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 ring-1 ring-amber-500/30">
                <i className="fa-solid fa-shield-halved text-[9px] text-amber-600 dark:text-amber-400"></i>
                Protected Overrides
              </span>
              <span id="staff-master-active-count" className="text-xs font-mono font-bold text-amber-600 dark:text-amber-400">
                {activeOverridesCount} Overrides Active
              </span>
            </div>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white mt-1 flex items-center gap-2">
              <i className="fa-solid fa-user-pen text-amber-500 text-base"></i>
              <span>Staff Master Directory &amp; Manual Overrides</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Manual overrides for department, designation, DOJ, and branch.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportBackup}
              className="px-3 py-1.5 rounded-xl border border-slate-200/90 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 text-slate-700 dark:text-slate-200 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              title="Export Manual Overrides Backup JSON"
            >
              <i className="fa-solid fa-download text-[10px] text-slate-400"></i>
              <span>Export Backup</span>
            </button>
            <label
              className="px-3 py-1.5 rounded-xl border border-slate-200/90 dark:border-white/10 hover:bg-slate-50 dark:hover:bg-white/5 text-slate-700 dark:text-slate-200 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
              title="Import Overrides JSON File"
            >
              <i className="fa-solid fa-upload text-[10px] text-slate-400"></i>
              <span>Import</span>
              <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
            </label>
            <button
              type="button"
              onClick={closeModal}
              className="w-9 h-9 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-900 dark:hover:text-white transition flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-base"></i>
            </button>
          </div>
        </div>

        {/* Filters Toolbar */}
        <div className="px-5 py-3 border-b border-slate-100 dark:border-white/[0.06] bg-slate-50/60 dark:bg-black/20 flex items-center justify-between flex-wrap gap-3 shrink-0">
          <div className="flex items-center gap-3 flex-1 min-w-[280px]">
            {/* Search Input */}
            <div className="relative flex-1 max-w-md">
              <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-xs"></i>
              <input
                id="staff-master-search"
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search staff by name, punch, designation..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>

            {/* Department Filter */}
            <select
              id="staff-master-dept-filter"
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 text-xs text-slate-700 dark:text-slate-300 font-medium focus:outline-none"
            >
              <option value="ALL">All Departments</option>
              {activeDepartments.map(d => (
                <option key={d.id} value={d.name}>{d.name}</option>
              ))}
            </select>

            {/* Location Filter */}
            <select
              id="staff-master-loc-filter"
              value={selectedLoc}
              onChange={(e) => setSelectedLoc(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-white/5 border border-slate-200/80 dark:border-white/10 text-xs text-slate-700 dark:text-slate-300 font-medium focus:outline-none"
            >
              <option value="ALL">All Locations</option>
              {locations.map(loc => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none text-xs text-slate-700 dark:text-slate-300 font-bold">
              <input
                id="staff-master-only-overridden"
                type="checkbox"
                checked={onlyOverridden}
                onChange={(e) => setOnlyOverridden(e.target.checked)}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Show Only Overridden Staff</span>
            </label>
            <span id="staff-master-record-count" className="text-xs font-mono text-slate-400">
              Showing {filteredStaff.length} of {allRosterEmployees.length} staff
            </span>
          </div>
        </div>

        {/* Table Container */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-5">
          <div className="rounded-xl border border-slate-200/80 dark:border-white/10 overflow-hidden bg-white dark:bg-slate-900">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-black/30 border-b border-slate-200/80 dark:border-white/10 text-[9.5px] uppercase font-bold text-slate-400 tracking-wider">
                <tr>
                  <th className="py-2.5 px-3">Punch / S.No</th>
                  <th className="py-2.5 px-3">Employee Name</th>
                  <th className="py-2.5 px-3">Department</th>
                  <th className="py-2.5 px-3">Date of Joining (DOJ)</th>
                  <th className="py-2.5 px-3">Designation / Role</th>
                  <th className="py-2.5 px-3">Location</th>
                  <th className="py-2.5 px-3 text-center">Data Origin</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody id="staff-master-tbody" className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                {filteredStaff.map((emp, idx) => {
                  const hasOverride = Boolean(emp.overridden || (emp.masterOverrides && Object.keys(emp.masterOverrides).length > 0));
                  return (
                    <tr key={emp.punc || idx} className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition">
                      <td className="py-2 px-3 font-mono text-slate-500 font-bold">
                        #{emp.punc || emp.sl || idx + 1}
                      </td>
                      <td className="py-2 px-3 font-bold text-slate-900 dark:text-white">
                        {emp.name}
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                        {emp.deptName || emp.dept || '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-500">
                        {emp.doj || '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                        {emp.desig || 'Staff'}
                      </td>
                      <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10.5px]">
                          {emp.loc || 'HQ'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-center">
                        {hasOverride ? (
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                            Custom Override
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">
                            Biometric Roster
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            closeModal();
                            openModal('staffOverride', { employee: emp });
                          }}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/40 text-xs font-bold transition cursor-pointer"
                        >
                          <i className="fa-solid fa-pen text-[10px] mr-1"></i>
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
