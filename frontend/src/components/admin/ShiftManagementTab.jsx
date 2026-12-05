// Sub-tab: Shift Division & Multi-Shift Policy Engine
// Configurable organization shifts, grace periods, and date-specific shift allocation

import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { useRules } from '../../context/RulesContext';

function formatTime12h(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return hhmm || '';
  const [hStr, mStr] = hhmm.split(':');
  let h = parseInt(hStr, 10);
  const suffix = h >= 12 ? 'PM' : 'AM';
  if (h === 0) h = 12;
  else if (h > 12) h -= 12;
  return `${String(h).padStart(2, '0')}:${mStr} ${suffix}`;
}

export default function ShiftManagementTab() {
  const {
    shifts,
    shiftsLoading,
    reloadShifts,
    createNewShift,
    editShift,
    removeShift,
    assignEmployeeShift,
    saveEmployeeShiftSchedule,
    clearEmployeeShiftSchedule,
    allRosterEmployees,
    currentOrgKey
  } = useOrgStore();

  const { currentUser, hasRbacPermission } = useAuth();
  const { toast } = useModal();
  const { rules } = useRules();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole);
  const canManageShifts = isSovereign || (hasRbacPermission ? hasRbacPermission(userRole, 'rules_edit') : false);

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('');
  const [filterActive, setFilterActive] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'INACTIVE'

  // Unified Create / Edit modal state
  const [shiftModalMode, setShiftModalMode] = useState(null); // 'create' | 'edit' | null
  const [editingShift, setEditingShift] = useState(null);
  const [assigningShift, setAssigningShift] = useState(null);

  useEffect(() => {
    if (!assigningShift) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setAssigningShift(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [assigningShift]);
  const [viewingEmployeesShift, setViewingEmployeesShift] = useState(null);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const initialForm = {
    name: '',
    startTime: '09:30',
    endTime: '18:30',
    requiredHours: 9.0,
    graceMinutes: 5,
    earlyGraceMinutes: 5,
    breakMinutes: 60,
    breakPolicy: 'inclusive',
    isActive: true,
    isDefault: false,
    description: ''
  };
  const [shiftForm, setShiftForm] = useState(initialForm);

  // Bulk Assignment Modal State
  const [selectedEmpKeys, setSelectedEmpKeys] = useState([]);
  const [assignDynamic, setAssignDynamic] = useState(true);
  const [staffSearch, setStaffSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');

  // Date-specific Schedule Override State
  const [schedEmpKey, setSchedEmpKey] = useState('');
  const [schedDate, setSchedDate] = useState(new Date().toISOString().slice(0, 10));
  const [schedShiftId, setSchedShiftId] = useState('');
  const [schedNotes, setSchedNotes] = useState('');

  // Stats calculation
  const stats = useMemo(() => {
    const list = Array.isArray(shifts) ? shifts : [];
    const active = list.filter(s => s.is_active).length;
    const defaultShift = list.find(s => s.is_default);
    const multiShiftStaff = (allRosterEmployees || []).filter(
      e => Array.isArray(e.assignedShifts) && e.assignedShifts.length > 1
    ).length;

    return {
      total: list.length,
      active,
      defaultName: defaultShift ? `${defaultShift.name} (${defaultShift.start_time}-${defaultShift.end_time})` : 'None',
      multiShiftStaff
    };
  }, [shifts, allRosterEmployees]);

  // Filtered shifts
  const filteredShifts = useMemo(() => {
    const list = Array.isArray(shifts) ? shifts : [];
    const q = searchQuery.toLowerCase().trim();
    return list.filter(s => {
      if (filterActive === 'ACTIVE' && !s.is_active) return false;
      if (filterActive === 'INACTIVE' && s.is_active) return false;
      if (!q) return true;
      return (
        (s.name && s.name.toLowerCase().includes(q)) ||
        (s.start_time && s.start_time.includes(q)) ||
        (s.end_time && s.end_time.includes(q))
      );
    });
  }, [shifts, searchQuery, filterActive]);

  const departments = useMemo(() => {
    const depts = new Set();
    (allRosterEmployees || []).forEach(e => {
      const d = e._deptName || e.dept || e.dept_name;
      if (d) depts.add(d);
    });
    return Array.from(depts).sort();
  }, [allRosterEmployees]);

  const filteredStaffForAssign = useMemo(() => {
    const q = staffSearch.toLowerCase().trim();
    return (allRosterEmployees || []).filter(e => {
      const d = e._deptName || e.dept || e.dept_name;
      if (deptFilter !== 'ALL' && d !== deptFilter) return false;
      if (!q) return true;
      return (
        (e.name && e.name.toLowerCase().includes(q)) ||
        (e.punc && String(e.punc).includes(q)) ||
        (e.desig && e.desig.toLowerCase().includes(q))
      );
    });
  }, [allRosterEmployees, staffSearch, deptFilter]);

  const activeShifts = useMemo(() => (shifts || []).filter(s => s.is_active), [shifts]);

  const selectedSchedEmp = useMemo(() => {
    return (allRosterEmployees || []).find(e => (e.empKey || e.id) === schedEmpKey) || null;
  }, [allRosterEmployees, schedEmpKey]);

  const handleOpenCreate = () => {
    setEditingShift(null);
    setShiftForm(initialForm);
    setShiftModalMode('create');
  };

  const handleOpenEdit = (shift) => {
    setEditingShift(shift);
    setShiftForm({
      name: shift.name,
      startTime: shift.start_time,
      endTime: shift.end_time,
      requiredHours: Number(shift.required_hours || 9.0),
      graceMinutes: parseInt(shift.grace_minutes ?? 5, 10),
      earlyGraceMinutes: parseInt(shift.early_grace_minutes ?? shift.grace_minutes ?? 5, 10),
      breakMinutes: parseInt(shift.break_minutes ?? 60, 10),
      breakPolicy: shift.break_policy || 'inclusive',
      isActive: Boolean(shift.is_active),
      isDefault: Boolean(shift.is_default),
      description: shift.config?.description || ''
    });
    setShiftModalMode('edit');
  };

  const handleOpenAssign = (shift) => {
    setAssigningShift(shift);
    const currentAssigned = (allRosterEmployees || [])
      .filter(e =>
        (Array.isArray(e.assignedShifts) && e.assignedShifts.some(as => as.shiftId === shift.shift_id)) ||
        e.assignedShiftId === shift.shift_id
      )
      .map(e => e.empKey || e.id || `punc_${e.punc}`);
    setSelectedEmpKeys(currentAssigned);
    setAssignDynamic(true);
    setStaffSearch('');
    setDeptFilter('ALL');
  };

  const handleOpenScheduleModal = () => {
    const firstEmp = (allRosterEmployees || [])[0];
    setSchedEmpKey(firstEmp ? (firstEmp.empKey || firstEmp.id) : '');
    setSchedShiftId(activeShifts[0]?.shift_id || 'shift_general');
    setSchedNotes('');
    setIsScheduleModalOpen(true);
  };

  const handleSaveShiftModal = async (e) => {
    e.preventDefault();
    if (!shiftForm.name.trim()) {
      toast('Shift name is required.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = shiftModalMode === 'create'
        ? await createNewShift(shiftForm)
        : await editShift({ shiftId: editingShift.shift_id, ...shiftForm });

      if (res && res.ok) {
        toast(
          shiftModalMode === 'create'
            ? `Shift "${shiftForm.name}" created successfully.`
            : `Shift "${shiftForm.name}" updated successfully.`,
          'success'
        );
        setShiftModalMode(null);
        setEditingShift(null);
      } else {
        toast(res?.error || 'Failed to save shift.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetDefault = async (shift) => {
    if (shift.is_default) return;
    if (!window.confirm(`Set "${shift.name}" as the organization's default shift?`)) return;
    try {
      const res = await editShift({ shiftId: shift.shift_id, isDefault: true });
      if (res && res.ok) {
        toast(`"${shift.name}" is now the default shift.`, 'success');
      } else {
        toast(res?.error || 'Failed to update default shift.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleToggleActive = async (shift) => {
    try {
      const res = await editShift({ shiftId: shift.shift_id, isActive: !shift.is_active });
      if (res && res.ok) {
        toast(`Shift "${shift.name}" is now ${!shift.is_active ? 'Active' : 'Inactive'}.`, 'success');
      } else {
        toast(res?.error || 'Failed to toggle status.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDelete = async (shift) => {
    if (shift.is_default) {
      toast('Cannot delete the default shift. Designate another shift as default first.', 'error');
      return;
    }
    const countMsg = Number(shift.assigned_count) > 0
      ? ` ${shift.assigned_count} assigned employee(s) will be unassigned from this shift.`
      : '';
    if (!window.confirm(`Delete shift "${shift.name}"?${countMsg} This action cannot be undone.`)) return;
    try {
      const res = await removeShift(shift.shift_id);
      if (res && res.ok) {
        toast(`Shift "${shift.name}" deleted successfully.`, 'success');
      } else {
        toast(res?.error || 'Failed to delete shift.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleSaveAssignment = async () => {
    if (!assigningShift) return;
    setSubmitting(true);
    try {
      const res = await assignEmployeeShift(assigningShift.shift_id, selectedEmpKeys, assignDynamic);
      if (res && res.ok) {
        toast(`Assigned shift "${assigningShift.name}" to ${res.assignedCount || selectedEmpKeys.length} employee(s).`, 'success');
        setAssigningShift(null);
      } else {
        toast(res?.error || 'Failed to assign shift.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDateSchedule = async (e) => {
    e.preventDefault();
    if (!schedEmpKey || !schedDate || !schedShiftId) {
      toast('Select an employee, date, and shift.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await saveEmployeeShiftSchedule({
        empKey: schedEmpKey,
        scheduleDate: schedDate,
        shiftId: schedShiftId,
        notes: schedNotes
      });
      if (res && res.ok) {
        toast(res.message || `Scheduled shift for ${schedDate}.`, 'success');
        setSchedNotes('');
      } else {
        toast(res?.error || 'Failed to save schedule.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearDateSchedule = async (dateStr) => {
    if (!schedEmpKey) return;
    try {
      const res = await clearEmployeeShiftSchedule(schedEmpKey, dateStr);
      if (res && res.ok) {
        toast(`Cleared schedule override for ${dateStr}.`, 'info');
      } else {
        toast(res?.error || 'Failed to clear schedule.', 'error');
      }
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleToggleSelectAllStaff = () => {
    const currentVisibleKeys = filteredStaffForAssign.map(e => e.empKey || e.id || `punc_${e.punc}`);
    const allSelected = currentVisibleKeys.every(k => selectedEmpKeys.includes(k));
    if (allSelected) {
      setSelectedEmpKeys(prev => prev.filter(k => !currentVisibleKeys.includes(k)));
    } else {
      setSelectedEmpKeys(prev => Array.from(new Set([...prev, ...currentVisibleKeys])));
    }
  };

  const getEmployeesForShift = (shift) => {
    return (allRosterEmployees || []).filter(e =>
      (Array.isArray(e.assignedShifts) && e.assignedShifts.some(as => as.shiftId === shift.shift_id)) ||
      e.assignedShiftId === shift.shift_id ||
      (!e.isDynamicShift && shift.is_default)
    );
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
      {/* Screen Heading */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pr-12">
        <div className="flex items-center gap-3">
          <div
            style={{
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 6px 16px rgba(220, 38, 38, 0.28)'
            }}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-base shrink-0"
          >
            <i className="fa-solid fa-clock"></i>
          </div>
          <div>
            <h2
              className="font-black text-slate-900 dark:text-white tracking-tight"
              style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
            >
              Shift &amp; Timings
            </h2>
          </div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-red-200/80 dark:border-white/10 shadow-xs">
        <div className="flex items-center gap-2.5 flex-1 max-w-md">
          <div className="relative flex-1">
            <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
            <input
              type="text"
              placeholder="Search shift by name or timing..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
            />
          </div>

          <select
            value={filterActive}
            onChange={(e) => setFilterActive(e.target.value)}
            className="text-xs bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 font-medium text-slate-700 dark:text-slate-300 focus:outline-hidden cursor-pointer"
          >
            <option value="ALL">All Status</option>
            <option value="ACTIVE">Active Only</option>
            <option value="INACTIVE">Inactive Only</option>
          </select>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => reloadShifts()}
            className="p-2 text-slate-600 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-slate-800 rounded-xl text-xs transition cursor-pointer"
            title="Refresh Shifts"
          >
            <i className={`fa-solid fa-rotate ${shiftsLoading ? 'fa-spin text-red-600' : ''}`}></i>
          </button>

          {canManageShifts && (
            <>
              <button
                type="button"
                onClick={handleOpenCreate}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer hover:opacity-95 active:scale-95"
              >
                <i className="fa-solid fa-plus"></i>
                <span>Add New Shift</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Shifts Single-Row Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 border-t-4 border-t-red-600 dark:border-white/10 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-red-50/90 dark:bg-slate-800/80 border-b border-red-200/80 dark:border-white/10 text-[10.5px] font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
              <tr>
                <th className="py-2.5 px-4">Location</th>
                <th className="py-2.5 px-4">Title</th>
                <th className="py-2.5 px-4">Shift</th>
                <th className="py-2.5 px-4">Duration</th>
                <th className="py-2.5 px-4">Active</th>
                {canManageShifts && <th className="py-2.5 px-4 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-red-100/70 dark:divide-white/5">
              {filteredShifts.length === 0 ? (
                <tr>
                  <td colSpan={canManageShifts ? 6 : 5} className="py-10 text-center text-slate-400">
                    No shifts match the selected filter.
                  </td>
                </tr>
              ) : (
                filteredShifts.map((shift) => {
                  const assignedCount = Number(shift.assigned_count || 0);
                  const hoursNum = Number(shift.required_hours || 9);
                  const durationLabel = `${Number.isInteger(hoursNum) ? hoursNum : hoursNum.toFixed(1)} Hours`;

                  return (
                    <tr key={shift.shift_id} className="hover:bg-red-50/35 dark:hover:bg-white/[0.02] transition">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-red-50 border border-red-200/80 text-[10.5px] font-bold text-red-800">
                          {shift.branch || shift.location || 'All Branches'}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <span>{shift.name}</span>
                          {shift.is_default && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[9px] font-bold uppercase">
                              Default
                            </span>
                          )}
                          {(String(shift.shift_id || '').startsWith('dept_special_') || shift.config?.isDepartmentSpecial) && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-bold uppercase">
                              Department Special
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatTime12h(shift.start_time)} &ndash; {formatTime12h(shift.end_time)}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {durationLabel}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={Boolean(shift.is_active)}
                          disabled={!canManageShifts}
                          onClick={() => handleToggleActive(shift)}
                          title={shift.is_active ? 'Click to disable shift' : 'Click to activate shift'}
                          className="relative inline-flex items-center w-11 h-6 rounded-full transition-colors cursor-pointer shrink-0 disabled:opacity-60 focus:outline-none"
                          style={{
                            backgroundColor: shift.is_active ? '#16A34A' : '#CBD5E1',
                            transition: 'background-color 150ms ease'
                          }}
                        >
                          <span
                            className="inline-block w-5 h-5 rounded-full bg-white shadow-sm"
                            style={{
                              transform: shift.is_active ? 'translateX(22px)' : 'translateX(2px)',
                              transition: 'transform 150ms ease'
                            }}
                          />
                        </button>
                      </td>
                      {canManageShifts && (
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(shift)}
                              style={{ background: '#F8FAFC', color: '#334155', border: '1px solid #CBD5E1' }}
                              className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition cursor-pointer inline-flex items-center gap-1 hover:bg-slate-100"
                              title="Edit Shift"
                            >
                              <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                              <span>Edit</span>
                            </button>

                            {['owner', 'ceo', 'super_admin', 'admin'].includes(String(userRole || '').trim().toLowerCase()) && (
                              <button
                                type="button"
                                onClick={() => handleDelete(shift)}
                                disabled={Boolean(shift.is_default)}
                                style={
                                  shift.is_default
                                    ? { background: '#F1F5F9', color: '#94A3B8', border: '1px solid #E2E8F0' }
                                    : { background: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5' }
                                }
                                className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition inline-flex items-center gap-1 ${
                                  shift.is_default
                                    ? 'cursor-not-allowed'
                                    : 'hover:opacity-90 cursor-pointer'
                                }`}
                                title={
                                  shift.is_default
                                    ? 'Cannot delete default shift'
                                    : 'Delete Shift'
                                }
                              >
                                <i className="fa-solid fa-trash-can text-[10px]"></i>
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {filteredShifts.length === 0 && (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 dark:border-white/10">
          <div className="w-12 h-12 rounded-full bg-red-50 dark:bg-slate-800 text-red-500 flex items-center justify-center mx-auto text-lg mb-3">
            <i className="fa-solid fa-business-time"></i>
          </div>
          <h4 className="font-display font-bold text-sm text-slate-900 dark:text-white">No Shifts Found</h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Try adjusting your search query or create a new shift.
          </p>
        </div>
      )}

      {/* DEPARTMENT SPECIAL SHIFTS (Legacy fallback if not yet synced to org_shifts) */}
      {Object.entries(rules?.departmentShifts || {}).filter(([deptName]) =>
        !(shifts || []).some(s => String(s.shift_id || '').startsWith('dept_special_') &&
          String(s.config?.targetDepartment || '').toLowerCase() === String(deptName).toLowerCase())
      ).length > 0 && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200/80 border-t-4 border-t-indigo-600 dark:border-white/10 shadow-xs overflow-hidden">
          <div className="px-4 py-3 bg-indigo-50/70 dark:bg-slate-800/70 border-b border-indigo-100 dark:border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <i className="fa-solid fa-building-user text-indigo-600 text-xs"></i>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-indigo-900 dark:text-indigo-200">
                Department Special Shifts
              </h3>
            </div>
            <span className="text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-300">
              Applies to assigned department only (editable in Rules &amp; Regulations)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200/70 dark:border-white/10 text-[10px] font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="py-2 px-4">Department</th>
                  <th className="py-2 px-4">Type</th>
                  <th className="py-2 px-4">Shift Timing</th>
                  <th className="py-2 px-4">Required Hours</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5">
                {Object.entries(rules.departmentShifts).map(([deptName, ds]) => {
                  const [sh, sm] = String(ds?.shiftStartTime || '09:30').split(':').map(Number);
                  const [eh, em] = String(ds?.shiftEndTime || '18:30').split(':').map(Number);
                  let reqHrs = Number(ds?.requiredHours) || 0;
                  if (!reqHrs && !isNaN(sh) && !isNaN(sm) && !isNaN(eh) && !isNaN(em)) {
                    const sMin = sh * 60 + sm;
                    const eMin = eh * 60 + em;
                    const span = eMin > sMin ? (eMin - sMin) : ((1440 - sMin) + eMin);
                    reqHrs = Math.round((span / 60) * 100) / 100;
                  }
                  const durText = `${Number.isInteger(reqHrs) ? reqHrs : reqHrs.toFixed(1)} Hours`;
                  return (
                    <tr key={deptName} className="hover:bg-indigo-50/30 dark:hover:bg-white/[0.02] transition">
                      <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                        {deptName}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-700 uppercase">
                          Department Special
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {formatTime12h(ds?.shiftStartTime)} &ndash; {formatTime12h(ds?.shiftEndTime)}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {durText}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* UNIFIED CREATE / EDIT SHIFT MODAL */}
      {shiftModalMode && (
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div
            style={{ maxHeight: '90dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            className="relative w-full max-w-lg flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden"
          >
            <div className="p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between bg-red-50/40 dark:bg-slate-900 shrink-0">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <i className={`fa-solid ${shiftModalMode === 'create' ? 'fa-plus' : 'fa-pen-to-square'} text-red-600`}></i>
                <span>{shiftModalMode === 'create' ? 'Add New Shift' : `Edit Shift: ${editingShift?.name}`}</span>
              </h3>
              <button
                type="button"
                onClick={() => { setShiftModalMode(null); setEditingShift(null); }}
                style={{
                  backgroundColor: '#FEF2F2',
                  color: '#DC2626',
                  border: '1px solid #FECACA'
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:opacity-80"
                title="Close"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <form onSubmit={handleSaveShiftModal} className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Shift Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Morning Shift, Showroom Shift, Evening Shift"
                  value={shiftForm.name}
                  onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Shift Start (24h) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="time"
                    required
                    value={shiftForm.startTime}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      const [sh, sm] = String(nextStart || '').split(':').map(Number);
                      const [eh, em] = String(shiftForm.endTime || '').split(':').map(Number);
                      let mins = (!isNaN(sh) && !isNaN(sm) && !isNaN(eh) && !isNaN(em)) ? ((eh * 60 + em) - (sh * 60 + sm)) : 540;
                      if (mins <= 0) mins += 1440;
                      setShiftForm({ ...shiftForm, startTime: nextStart, requiredHours: Number((mins / 60).toFixed(2)), breakPolicy: 'inclusive' });
                    }}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Shift End (24h) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="time"
                    required
                    value={shiftForm.endTime}
                    onChange={(e) => {
                      const nextEnd = e.target.value;
                      const [sh, sm] = String(shiftForm.startTime || '').split(':').map(Number);
                      const [eh, em] = String(nextEnd || '').split(':').map(Number);
                      let mins = (!isNaN(sh) && !isNaN(sm) && !isNaN(eh) && !isNaN(em)) ? ((eh * 60 + em) - (sh * 60 + sm)) : 540;
                      if (mins <= 0) mins += 1440;
                      setShiftForm({ ...shiftForm, endTime: nextEnd, requiredHours: Number((mins / 60).toFixed(2)), breakPolicy: 'inclusive' });
                    }}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {(() => {
                const [sh, sm] = String(shiftForm.startTime || '').split(':').map(Number);
                const [eh, em] = String(shiftForm.endTime || '').split(':').map(Number);
                if (isNaN(sh) || isNaN(sm) || isNaN(eh) || isNaN(em)) return null;
                let totalMins = (eh * 60 + em) - (sh * 60 + sm);
                if (totalMins <= 0) totalMins += 1440;
                const hrs = Math.floor(totalMins / 60);
                const remMins = totalMins % 60;
                const label = remMins > 0 ? `${hrs} hr${hrs !== 1 ? 's' : ''} ${remMins} min${remMins !== 1 ? 's' : ''}` : `${hrs} hr${hrs !== 1 ? 's' : ''}`;
                return (
                  <p className="text-[11px] font-semibold text-red-700 bg-red-50/70 border border-red-100 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                    <i className="fa-regular fa-clock text-[10px]"></i>
                    <span>Total Shift Duration: <strong>{label}</strong> (break included)</span>
                  </p>
                );
              })()}

              <div className="grid grid-cols-2 gap-3">
                <label className="flex items-center justify-between p-3 rounded-xl bg-red-50/40 dark:bg-slate-800/50 border border-red-100 dark:border-white/5 cursor-pointer">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Active</span>
                  <input
                    type="checkbox"
                    checked={shiftForm.isActive}
                    onChange={(e) => setShiftForm({ ...shiftForm, isActive: e.target.checked })}
                    className="w-4 h-4 rounded accent-red-600"
                  />
                </label>
                <label className="flex items-center justify-between p-3 rounded-xl bg-red-50/40 dark:bg-slate-800/50 border border-red-100 dark:border-white/5 cursor-pointer">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Default Shift</span>
                  <input
                    type="checkbox"
                    checked={shiftForm.isDefault}
                    onChange={(e) => setShiftForm({ ...shiftForm, isDefault: e.target.checked })}
                    className="w-4 h-4 rounded accent-red-600"
                  />
                </label>
              </div>

              <div className="pt-3 border-t border-red-100 dark:border-white/10 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => { setShiftModalMode(null); setEditingShift(null); }}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1'
                  }}
                  className="px-4 py-2 text-xs font-bold hover:bg-slate-50 rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="px-5 py-2 text-xs font-extrabold rounded-xl transition disabled:opacity-50 cursor-pointer hover:opacity-95"
                >
                  {submitting ? 'Saving...' : (shiftModalMode === 'create' ? 'Create Shift' : 'Save Changes')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DATE-SPECIFIC SHIFT SCHEDULE MODAL */}
      {isScheduleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div
            style={{ maxHeight: '85dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            className="relative w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between bg-red-50/40 dark:bg-slate-900 shrink-0">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <i className="fa-regular fa-calendar-days text-red-600"></i>
                  <span>Date-Specific Shift Allocation</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Override which assigned shift applies on a specific date without altering historical attendance
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsScheduleModalOpen(false)}
                className="text-slate-400 hover:text-red-600 p-1 rounded-lg cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <form onSubmit={handleSaveDateSchedule} className="p-5 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Employee
                  </label>
                  <select
                    value={schedEmpKey}
                    onChange={(e) => setSchedEmpKey(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  >
                    {(allRosterEmployees || []).map(emp => {
                      const k = emp.empKey || emp.id;
                      return (
                        <option key={k} value={k}>
                          {emp.name} (#{emp.punc || '—'})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Target Date
                  </label>
                  <input
                    type="date"
                    required
                    value={schedDate}
                    onChange={(e) => setSchedDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Shift for This Date
                  </label>
                  <select
                    value={schedShiftId}
                    onChange={(e) => setSchedShiftId(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  >
                    {activeShifts.map(s => (
                      <option key={s.shift_id} value={s.shift_id}>
                        {s.name} ({s.start_time} - {s.end_time})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={schedNotes}
                    onChange={(e) => setSchedNotes(e.target.value)}
                    placeholder="e.g. Swap with evening shift"
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  {submitting ? 'Saving...' : 'Apply Date Schedule'}
                </button>
              </div>

              {/* Existing date overrides for selected employee */}
              {selectedSchedEmp && selectedSchedEmp.shiftSchedules && Object.keys(selectedSchedEmp.shiftSchedules).length > 0 && (
                <div className="pt-3 border-t border-red-100 dark:border-white/10 space-y-2">
                  <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Active Date Overrides for {selectedSchedEmp.name}
                  </h4>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {Object.entries(selectedSchedEmp.shiftSchedules).map(([dt, sId]) => {
                      const sObj = (shifts || []).find(x => x.shift_id === sId);
                      return (
                        <div key={dt} className="flex items-center justify-between px-3 py-2 rounded-xl bg-red-50/50 dark:bg-slate-800 border border-red-100 dark:border-white/5 text-xs">
                          <div>
                            <span className="font-mono font-bold text-slate-900 dark:text-white">{dt}</span>
                            <span className="mx-2 text-slate-400">&rarr;</span>
                            <span className="font-bold text-red-700 dark:text-red-300">
                              {sObj ? `${sObj.name} (${sObj.start_time}-${sObj.end_time})` : sId}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleClearDateSchedule(dt)}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Remove date override"
                          >
                            <i className="fa-solid fa-trash-can text-[11px]"></i>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* ASSIGN SHIFT TO EMPLOYEES MODAL */}
      {assigningShift && createPortal(
        <div
          style={{ position: 'fixed', inset: 0, zIndex: 9999 }}
          onClick={() => setAssigningShift(null)}
          className="flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ maxHeight: '85dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            className="relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="p-3.5 sm:p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between gap-2 shrink-0 bg-red-50/40 dark:bg-slate-900">
              <div className="min-w-0">
                <h3 className="font-display font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2 truncate">
                  <i className="fa-solid fa-user-plus text-red-600 shrink-0"></i>
                  <span className="truncate">Assign Primary Shift: {assigningShift.name}</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 truncate">
                  Timings: {assigningShift.start_time} - {assigningShift.end_time} &bull; {assigningShift.required_hours}h required
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssigningShift(null)}
                style={{
                  backgroundColor: '#FEF2F2',
                  color: '#DC2626',
                  border: '1px solid #FECACA'
                }}
                className="w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer hover:opacity-80 shrink-0"
                title="Exit / Close"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <div className="p-3 sm:p-4 border-b border-red-100 dark:border-white/5 bg-slate-50/60 dark:bg-slate-800/30 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
                  <input
                    type="text"
                    placeholder="Search staff by name, punch #, or designation..."
                    value={staffSearch}
                    onChange={(e) => setStaffSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
                <select
                  value={deptFilter}
                  onChange={(e) => setDeptFilter(e.target.value)}
                  className="text-xs bg-white dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-slate-300"
                >
                  <option value="ALL">All Departments</option>
                  {departments.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
                <button
                  type="button"
                  onClick={handleToggleSelectAllStaff}
                  style={{
                    backgroundColor: '#FEF2F2',
                    color: '#B91C1C',
                    border: '1px solid #FECACA'
                  }}
                  className="px-3 py-1.5 text-xs font-bold rounded-xl hover:opacity-90 transition whitespace-nowrap cursor-pointer"
                >
                  Toggle All
                </button>
              </div>
            </div>

            <div
              style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar p-3 sm:p-4 divide-y divide-slate-100 dark:divide-white/5 space-y-1"
            >
              {filteredStaffForAssign.map((emp) => {
                const k = emp.empKey || emp.id || `punc_${emp.punc}`;
                const isSelected = selectedEmpKeys.includes(k);

                return (
                  <label
                    key={k}
                    className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer hover:bg-red-50/40 dark:hover:bg-slate-800/50 transition ${isSelected ? 'bg-red-50/70 dark:bg-red-950/30' : ''
                      }`}
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {
                          if (isSelected) setSelectedEmpKeys(prev => prev.filter(x => x !== k));
                          else setSelectedEmpKeys(prev => [...prev, k]);
                        }}
                        className="w-4 h-4 rounded accent-red-600"
                      />
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                          <span>{emp.name}</span>
                          <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400">
                            (#{emp.punc || '—'})
                          </span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                          <span>{emp._deptName || emp.dept || emp.dept_name || 'General'}</span>
                          <span>&bull;</span>
                          <span>{emp.desig || 'Staff'}</span>
                          <span>&bull;</span>
                          <span>{emp.loc || 'HQ'}</span>
                        </div>
                      </div>
                    </div>
                    <span className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                      {emp.shift || 'Default'}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="p-4 border-t border-red-100 dark:border-white/10 flex items-center justify-between shrink-0 bg-white dark:bg-slate-900">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="font-bold text-red-600 dark:text-red-400">{selectedEmpKeys.length}</span> staff selected
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setAssigningShift(null)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1'
                  }}
                  className="px-4 py-2 text-xs font-bold hover:bg-slate-50 rounded-xl transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveAssignment}
                  disabled={submitting}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="px-5 py-2 text-xs font-extrabold rounded-xl transition disabled:opacity-50 cursor-pointer hover:opacity-95"
                >
                  {submitting ? 'Assigning...' : 'Save Shift Assignment'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* VIEW ASSIGNED EMPLOYEES MODAL */}
      {viewingEmployeesShift && (
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div
            style={{ maxHeight: '80dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            className="relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between shrink-0 bg-red-50/40 dark:bg-slate-900">
              <div>
                <h3 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <i className="fa-solid fa-users text-red-600"></i>
                  <span>Staff Assigned to {viewingEmployeesShift.name}</span>
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  {viewingEmployeesShift.start_time} - {viewingEmployeesShift.end_time}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setViewingEmployeesShift(null)}
                className="text-slate-400 hover:text-red-600 p-1 rounded-lg cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {getEmployeesForShift(viewingEmployeesShift).map(emp => (
                <div
                  key={emp.empKey || emp.id || emp.punc}
                  className="p-3 rounded-xl bg-red-50/30 dark:bg-slate-800/40 border border-red-100 dark:border-white/5 flex items-center justify-between"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      {emp.name}{' '}
                      <span className="font-mono text-slate-500 text-[10.5px]">(#{emp.punc || '—'})</span>
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {emp._deptName || emp.dept || emp.dept_name || 'General'} &bull; {emp.desig || 'Staff'} &bull; {emp.loc || 'HQ'}
                    </div>
                  </div>
                  <span className="text-[9.5px] font-bold px-2 py-0.5 rounded bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200">
                    {Array.isArray(emp.assignedShifts) && emp.assignedShifts.length > 1
                      ? `${emp.assignedShifts.length} SHIFTS`
                      : (emp.isDynamicShift ? 'CUSTOM' : 'DEFAULT')}
                  </span>
                </div>
              ))}
            </div>

            <div className="p-3 border-t border-red-100 dark:border-white/10 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setViewingEmployeesShift(null)}
                className="px-4 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition cursor-pointer"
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
