// Staff Master Directory & Manual Overrides Modal matching dashboard-v1.html lines 4265-4376

import React, { useState, useMemo } from 'react';
import { useModal } from '../../context/ModalContext';
import { useOrgStore } from '../../context/OrgStoreContext';
import { formatMasterDate } from '../../utils/dateHelpers';
import { useAuth } from '../../context/AuthContext';
import { DEALERSHIP_LOCATIONS } from '../../utils/constants';
import { canExportData } from '../../utils/excelService';
import { getEmployeeShiftMeta } from '../../utils/shiftHelpers';
import SpecialShiftTag from './SpecialShiftTag';

export default function StaffMasterModal() {
  const { activeModal, closeModal, openModal, toast } = useModal();
  const { currentUser } = useAuth();
  const allowExport = canExportData(currentUser?.role);
  const { allRosterEmployees, activeDepartments, updateEmployeeMaster, orgBranches, shifts } = useOrgStore();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDept, setSelectedDept] = useState('ALL');
  const [selectedLoc, setSelectedLoc] = useState('ALL');
  const [onlyOverridden, setOnlyOverridden] = useState(false);

  const isOpen = activeModal?.id === 'staffMasterModal';

  // Compute locations (all 9 canonical dealership locations + any custom ones)
  const locations = useMemo(() => {
    const locSet = new Set(orgBranches && orgBranches.length ? orgBranches : DEALERSHIP_LOCATIONS);
    allRosterEmployees.forEach(e => {
      if (e.loc) locSet.add(e.loc);
    });
    return Array.from(locSet);
  }, [allRosterEmployees, orgBranches]);

  // Filter staff list
  const filteredStaff = useMemo(() => {
    return allRosterEmployees.filter(emp => {
      const isOverridden = Boolean(emp.overridden || (emp.masterOverrides && Object.keys(emp.masterOverrides).length > 0));
      if (onlyOverridden && !isOverridden) return false;
      if (selectedDept !== 'ALL' && (emp._deptName || emp.deptName || emp.dept) !== selectedDept) return false;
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
    <div id="staff-master-modal" style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div onClick={closeModal} className="absolute inset-0 bg-slate-950/60 backdrop-blur-md"></div>

      {/* Modal Container */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          border: '1.5px solid #FECACA',
          borderTop: '4px solid #DC2626',
          boxShadow: '0 24px 56px -12px rgba(220, 38, 38, 0.22)'
        }}
        className="relative w-full max-w-6xl max-h-[90vh] rounded-[1.6rem] flex flex-col overflow-hidden animate-popover"
      >
        {/* Modal Header */}
        <div
          style={{
            background: 'linear-gradient(90deg, #FFF5F5 0%, #FFFFFF 60%)',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="p-5 flex items-center justify-between shrink-0"
        >
          <div>
            <div className="flex items-center gap-2">
              <span
                style={{
                  backgroundColor: '#FEE2E2',
                  color: '#991B1B',
                  border: '1px solid #FECACA'
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider"
              >
                <i style={{ color: '#DC2626' }} className="fa-solid fa-shield-halved text-[9px]"></i>
                Protected Overrides
              </span>
              <span id="staff-master-active-count" style={{ color: '#DC2626' }} className="text-xs font-mono font-bold">
                {activeOverridesCount} Overrides Active
              </span>
            </div>
            <h3 style={{ color: '#0F172A' }} className="font-display text-lg font-extrabold mt-1 flex items-center gap-2">
              <i style={{ color: '#DC2626' }} className="fa-solid fa-user-pen text-base"></i>
              <span>Staff Master Directory &amp; Manual Overrides</span>
            </h3>
            <p style={{ color: '#64748B' }} className="text-xs mt-0.5">
              Manual overrides for department, designation, DOJ, and branch.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {allowExport && (
              <button
                type="button"
                onClick={handleExportBackup}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #FECACA',
                  color: '#991B1B'
                }}
                className="px-3 py-1.5 rounded-xl hover:bg-red-50 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
                title="Export Manual Overrides Backup JSON"
              >
                <i style={{ color: '#DC2626' }} className="fa-solid fa-download text-[10px]"></i>
                <span>Export Backup</span>
              </button>
            )}
            <label
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FECACA',
                color: '#991B1B'
              }}
              className="px-3 py-1.5 rounded-xl hover:bg-red-50 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer shadow-2xs"
              title="Import Overrides JSON File"
            >
              <i style={{ color: '#DC2626' }} className="fa-solid fa-upload text-[10px]"></i>
              <span>Import</span>
              <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
            </label>
            <button
              type="button"
              onClick={closeModal}
              style={{ color: '#991B1B' }}
              className="w-9 h-9 rounded-full hover:bg-red-50 transition flex items-center justify-center cursor-pointer"
            >
              <i className="fa-solid fa-xmark text-base"></i>
            </button>
          </div>
        </div>

        {/* Filters Toolbar */}
        <div
          style={{
            backgroundColor: '#FFFBFB',
            borderBottom: '1px solid #FEE2E2'
          }}
          className="px-5 py-3 flex items-center justify-between flex-wrap gap-3 shrink-0"
        >
          <div className="flex items-center gap-3 flex-1 min-w-0 sm:min-w-[280px] w-full sm:w-auto">
            {/* Search Input */}
            <div className="relative flex-1 max-w-md">
              <i style={{ color: '#DC2626' }} className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs"></i>
              <input
                id="staff-master-search"
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search staff by name, punch, designation..."
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #FECACA',
                  color: '#0F172A'
                }}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl text-xs placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/40"
              />
            </div>

            {/* Department Filter */}
            <select
              id="staff-master-dept-filter"
              value={selectedDept}
              onChange={(e) => setSelectedDept(e.target.value)}
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FECACA',
                color: '#7F1D1D'
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold focus:outline-none cursor-pointer"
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
              style={{
                backgroundColor: '#FFFFFF',
                border: '1px solid #FECACA',
                color: '#7F1D1D'
              }}
              className="px-3 py-1.5 rounded-xl text-xs font-bold focus:outline-none cursor-pointer"
            >
              <option value="ALL">All Locations</option>
              {locations.map(loc => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3">
            <label style={{ color: '#7F1D1D' }} className="inline-flex items-center gap-2 cursor-pointer select-none text-xs font-bold">
              <input
                id="staff-master-only-overridden"
                type="checkbox"
                checked={onlyOverridden}
                onChange={(e) => setOnlyOverridden(e.target.checked)}
                style={{ accentColor: '#DC2626' }}
                className="rounded cursor-pointer"
              />
              <span>Show Only Overridden Staff</span>
            </label>
          </div>
        </div>

        {/* Table Container */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-5">
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #FECACA'
            }}
            className="rounded-xl overflow-hidden shadow-2xs"
          >
            <table className="w-full text-left border-collapse text-xs">
              <thead
                style={{
                  backgroundColor: '#FEF2F2',
                  borderBottom: '1px solid #FECACA',
                  color: '#991B1B'
                }}
                className="text-[9.5px] uppercase font-extrabold tracking-wider"
              >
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
              <tbody id="staff-master-tbody" className="divide-y divide-red-100">
                {filteredStaff.map((emp, idx) => {
                  const hasOverride = Boolean(emp.overridden || (emp.masterOverrides && Object.keys(emp.masterOverrides).length > 0));
                  const shiftMeta = getEmployeeShiftMeta(emp, shifts);
                  return (
                    <tr key={emp.punc || idx} className="hover:bg-red-50/40 transition">
                      <td style={{ color: '#991B1B' }} className="py-2 px-3 font-mono font-bold">
                        #{emp.punc || emp.sl || idx + 1}
                      </td>
                      <td style={{ color: '#0F172A' }} className="py-2 px-3 font-bold">
                        {emp.name}
                      </td>
                      <td style={{ color: '#475569' }} className="py-2 px-3">
                        {emp.deptName || emp.dept || '—'}
                      </td>
                      <td style={{ color: '#64748B' }} className="py-2 px-3 font-mono">
                        {formatMasterDate(emp.doj)}
                      </td>
                      <td style={{ color: '#475569' }} className="py-2 px-3">
                        <div className="font-medium">{emp.desig || 'Staff'}</div>
                        <div className="text-[10px] font-mono text-red-700 mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span>{emp.shift || '09:30 - 18:30'}</span>
                          {Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 1 && (
                            <span className="px-1 py-0.2 rounded bg-red-100 text-red-800 text-[9px] font-bold">
                              +{emp.assignedShifts.length - 1} shift{emp.assignedShifts.length > 2 ? 's' : ''}
                            </span>
                          )}
                          {shiftMeta.isSpecial && <SpecialShiftTag size="xs" />}
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <span
                          style={{
                            backgroundColor: '#FFF5F5',
                            border: '1px solid #FECACA',
                            color: '#991B1B'
                          }}
                          className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold"
                        >
                          {emp.loc || 'HQ'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-center">
                        {hasOverride ? (
                          <span
                            style={{
                              backgroundColor: '#FEE2E2',
                              color: '#991B1B',
                              border: '1px solid #FCA5A5'
                            }}
                            className="px-2 py-0.5 rounded-full text-[9px] font-bold"
                          >
                            Custom Override
                          </span>
                        ) : (
                          <span style={{ color: '#64748B' }} className="text-[10px]">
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
                          style={{
                            backgroundColor: '#FEF2F2',
                            border: '1px solid #FCA5A5',
                            color: '#DC2626'
                          }}
                          className="px-2.5 py-1 rounded-lg hover:bg-red-100 text-xs font-bold transition cursor-pointer"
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
