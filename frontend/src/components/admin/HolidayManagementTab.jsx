// Sub-tab: ADMIN -> SETUP -> HOLIDAY
// Two separate sub-tabs:
//   1. Public Holidays
//   2. Exception Days (Special Working Day, Special Holiday, Modified Working Hours)

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOrgStore, useRealtimeTick } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import {
  fetchHolidays,
  createHolidayOrException,
  updateHolidayOrException,
  deleteHolidayOrException
} from '../../api/apiClient';
import ModalPortal from '../common/ModalPortal';

const EXCEPTION_TYPE_LABELS = {
  special_working_day: 'Special Working Day',
  special_holiday: 'Special Holiday',
  modified_working_hours: 'Modified Working Hours'
};

export default function HolidayManagementTab() {
  const { currentOrgKey, orgBranches, reloadFromCloud } = useOrgStore();
  // Refetch silently whenever a holiday-exception or roster change is broadcast by
  // another client, so this list never needs a manual reload.
  const holidayTick = useRealtimeTick(['holiday', 'employee', 'branch']);
  const { currentUser, hasRbacPermission } = useAuth();
  const { toast } = useModal();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole);
  const canManage = isSovereign || (hasRbacPermission ? (hasRbacPermission(userRole, 'companyProfile') || hasRbacPermission(userRole, 'rules_edit')) : false);

  const [subTab, setSubTab] = useState('holidays'); // 'holidays' | 'exceptions'
  const [holidays, setHolidays] = useState([]);
  const [exceptions, setExceptions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [yearFilter, setYearFilter] = useState('ALL');
  const [branchFilter, setBranchFilter] = useState('ALL_FILTER');
  const [dateFilter, setDateFilter] = useState('');

  // Modal state: { kind: 'holiday' | 'exception', mode: 'create' | 'edit', record?: object } | null
  const [modalState, setModalState] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [seedingHolidays, setSeedingHolidays] = useState(false);
  const [modalError, setModalError] = useState('');
  const [form, setForm] = useState({
    name: '',
    date: '',
    branch: 'ALL',
    description: '',
    isActive: true,
    exceptionType: 'special_working_day',
    customStartTime: '10:00',
    customEndTime: '16:00',
    customRequiredHours: 6.0
  });

  const loadData = useCallback(async (opts = {}) => {
    const silent = opts === true || opts?.silent === true;
    if (!silent) {
      setLoading(true);
      setErrorMsg('');
    }
    try {
      const res = await fetchHolidays(currentOrgKey);
      if (res && res.ok) {
        setHolidays(Array.isArray(res.holidays) ? res.holidays : []);
        setExceptions(Array.isArray(res.exceptions) ? res.exceptions : []);
      } else {
        setErrorMsg(res?.error || 'Failed to load holiday settings.');
      }
    } catch (err) {
      if (!silent) setErrorMsg(err?.message || 'Failed to load holiday settings.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [currentOrgKey]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Silent background refresh triggered by the realtime socket.
  useEffect(() => {
    if (holidayTick > 0) loadData({ silent: true });
  }, [holidayTick, loadData]);

  const handleSeedStandardHolidays = async () => {
    if (!canManage || seedingHolidays) return;
    setSeedingHolidays(true);
    try {
      const targetYear = yearFilter !== 'ALL' ? Number(yearFilter) : 2026;
      const res = await createHolidayOrException({
        kind: 'seed_indian_holidays',
        orgKey: currentOrgKey,
        year: targetYear
      });
      if (res && res.ok) {
        toast(res.message || `Loaded standard Indian public holidays for ${targetYear}.`, 'success');
        await loadData();
        if (reloadFromCloud) reloadFromCloud();
      } else {
        toast(res?.error || 'Failed to load standard Indian public holidays.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Failed to load standard Indian public holidays.', 'error');
    } finally {
      setSeedingHolidays(false);
    }
  };

  const availableYears = useMemo(() => {
    const years = new Set([String(new Date().getFullYear()), '2026']);
    holidays.forEach(h => { if (h.holiday_date) years.add(String(h.holiday_date).slice(0, 4)); });
    exceptions.forEach(e => { if (e.exception_date) years.add(String(e.exception_date).slice(0, 4)); });
    return Array.from(years).sort();
  }, [holidays, exceptions]);

  const filteredHolidays = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return holidays.filter(h => {
      if (yearFilter !== 'ALL' && !String(h.holiday_date || '').startsWith(yearFilter)) return false;
      if (branchFilter !== 'ALL_FILTER' && String(h.branch || 'ALL').toLowerCase() !== branchFilter.toLowerCase()) return false;
      if (dateFilter && h.holiday_date !== dateFilter) return false;
      if (q && !(h.name || '').toLowerCase().includes(q) && !(h.description || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [holidays, searchTerm, yearFilter, branchFilter, dateFilter]);

  const filteredExceptions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return exceptions.filter(ex => {
      if (yearFilter !== 'ALL' && !String(ex.exception_date || '').startsWith(yearFilter)) return false;
      if (branchFilter !== 'ALL_FILTER' && String(ex.branch || 'ALL').toLowerCase() !== branchFilter.toLowerCase()) return false;
      if (dateFilter && ex.exception_date !== dateFilter) return false;
      if (q && !(ex.name || '').toLowerCase().includes(q) && !(ex.description || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [exceptions, searchTerm, yearFilter, branchFilter, dateFilter]);

  const openCreateModal = (kind) => {
    setForm({
      name: '',
      date: new Date().toISOString().slice(0, 10),
      branch: 'ALL',
      description: '',
      isActive: true,
      exceptionType: 'special_working_day',
      customStartTime: '10:00',
      customEndTime: '16:00',
      customRequiredHours: 6.0
    });
    setModalError('');
    setModalState({ kind, mode: 'create' });
  };

  const openEditModal = (kind, record) => {
    setForm({
      name: record.name || '',
      date: kind === 'holiday' ? (record.holiday_date || '') : (record.exception_date || ''),
      branch: record.branch || 'ALL',
      description: record.description || '',
      isActive: record.is_active !== false,
      exceptionType: record.exception_type || 'special_working_day',
      customStartTime: record.custom_start_time || '10:00',
      customEndTime: record.custom_end_time || '16:00',
      customRequiredHours: record.custom_required_hours != null ? Number(record.custom_required_hours) : 6.0
    });
    setModalError('');
    setModalState({ kind, mode: 'edit', record });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.date) {
      setModalError('Name and Date are required.');
      return;
    }

    setSubmitting(true);
    setModalError('');
    try {
      const payload = {
        orgKey: currentOrgKey,
        kind: modalState.kind,
        ...(modalState.mode === 'edit' ? { id: modalState.record.id } : {}),
        name: form.name.trim(),
        holidayDate: form.date,
        exceptionDate: form.date,
        branch: form.branch,
        description: form.description.trim(),
        isActive: form.isActive,
        ...(modalState.kind === 'exception' ? {
          exceptionType: form.exceptionType,
          customStartTime: form.exceptionType === 'modified_working_hours' ? form.customStartTime : null,
          customEndTime: form.exceptionType === 'modified_working_hours' ? form.customEndTime : null,
          customRequiredHours: form.exceptionType === 'modified_working_hours' ? Number(form.customRequiredHours) : null
        } : {})
      };

      const res = modalState.mode === 'create'
        ? await createHolidayOrException(payload)
        : await updateHolidayOrException(payload);

      if (res && res.ok) {
        toast(res.message || 'Saved successfully.', 'success');
        setModalState(null);
        await Promise.all([loadData(), reloadFromCloud()]);
      } else {
        setModalError(res?.error || 'Failed to save.');
      }
    } catch (err) {
      setModalError(err?.message || 'Error saving record.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (kind, record) => {
    const label = kind === 'holiday' ? 'public holiday' : 'exception day';
    if (!window.confirm(`Delete ${label} "${record.name}" (${kind === 'holiday' ? record.holiday_date : record.exception_date})?`)) {
      return;
    }
    try {
      const res = await deleteHolidayOrException(record.id, kind, currentOrgKey);
      if (res && res.ok) {
        toast(res.message || 'Deleted successfully.', 'success');
        await Promise.all([loadData(), reloadFromCloud()]);
      } else {
        toast(res?.error || 'Failed to delete.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error deleting record.', 'error');
    }
  };

  return (
    <div id="admin-pane-holidays" className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
      {/* Header Banner */}
      <div
        className="rounded-2xl bg-white dark:bg-slate-900 px-4 sm:px-5 py-4 flex items-center gap-3 shadow-xs"
        style={{ border: '1.5px solid #FECACA', borderTop: '4px solid #DC2626' }}
      >
        <div
          style={{
            background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
            color: '#FFFFFF',
            boxShadow: '0 6px 16px rgba(220, 38, 38, 0.28)'
          }}
          className="w-10 h-10 rounded-xl flex items-center justify-center text-base shrink-0"
        >
          <i className="fa-solid fa-calendar-days"></i>
        </div>
        <h2
          className="font-black text-slate-900 dark:text-white tracking-tight"
          style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
        >
          Holidays
        </h2>
      </div>

      {/* Sub-Tab Switcher: Public Holidays | Exception Days */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}
          className="flex items-center gap-2 p-1.5 rounded-2xl w-fit"
        >
          <button
            type="button"
            onClick={() => setSubTab('holidays')}
            style={subTab === 'holidays' ? {
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 4px 10px rgba(220, 38, 38, 0.25)'
            } : {
              backgroundColor: 'transparent',
              color: '#475569'
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer"
          >
            <i className="fa-solid fa-umbrella-beach text-[11px]"></i>
            <span>Public Holidays ({holidays.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('exceptions')}
            style={subTab === 'exceptions' ? {
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 4px 10px rgba(220, 38, 38, 0.25)'
            } : {
              backgroundColor: 'transparent',
              color: '#475569'
            }}
            className="px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer"
          >
            <i className="fa-solid fa-calendar-plus text-[11px]"></i>
            <span>Exception Days ({exceptions.length})</span>
          </button>
        </div>

        {canManage && (
          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
            {subTab === 'holidays' && (
              <button
                type="button"
                onClick={handleSeedStandardHolidays}
                disabled={seedingHolidays}
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#DC2626',
                  border: '1px solid #FECACA'
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer hover:bg-red-50 active:scale-95 disabled:opacity-60"
              >
                <i className={`fa-solid ${seedingHolidays ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'} text-[11px]`}></i>
                <span>{seedingHolidays ? 'Loading Holidays...' : 'Load Standard Indian Holidays'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openCreateModal(subTab === 'holidays' ? 'holiday' : 'exception')}
              style={{
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer hover:opacity-95 active:scale-95"
            >
              <i className="fa-solid fa-plus text-[10px]"></i>
              <span>{subTab === 'holidays' ? 'Add Holiday' : 'Add Exception Day'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 dark:border-white/10 shadow-xs flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[180px]">
          <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
          <input
            type="text"
            placeholder={subTab === 'holidays' ? 'Search holiday by name...' : 'Search exception day...'}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/20"
          />
        </div>

        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="text-xs bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 font-semibold text-slate-700 dark:text-slate-300"
        >
          <option value="ALL">All Years</option>
          {availableYears.map(y => <option key={y} value={y}>{y}</option>)}
        </select>

        <select
          value={branchFilter}
          onChange={(e) => setBranchFilter(e.target.value)}
          className="text-xs bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 font-semibold text-slate-700 dark:text-slate-300"
        >
          <option value="ALL_FILTER">All Branch Filters</option>
          <option value="ALL">All Branches</option>
          {(orgBranches || []).map(b => <option key={b} value={b}>{b}</option>)}
        </select>

        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="text-xs font-mono bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-slate-300"
          title="Filter by exact date"
        />

        {dateFilter && (
          <button
            type="button"
            onClick={() => setDateFilter('')}
            className="text-xs text-red-600 font-bold hover:underline cursor-pointer"
          >
            Clear Date
          </button>
        )}

        <button
          type="button"
          onClick={loadData}
          className="p-2 text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800 rounded-xl text-xs transition cursor-pointer"
          title="Refresh"
        >
          <i className={`fa-solid fa-rotate ${loading ? 'fa-spin text-red-600' : ''}`}></i>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Table Section */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 border-t-2 border-t-red-600 dark:border-white/10 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          {subTab === 'holidays' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-red-50/90 dark:bg-slate-800/80 border-b border-red-200/80 dark:border-white/10 text-[10.5px] font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
                <tr>
                  <th className="py-3 px-4">Holiday Name</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Applicable Branch</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-100/70 dark:divide-white/5">
                {loading ? (
                  <tr><td colSpan={4} className="py-10 text-center text-slate-400"><i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>Loading holidays...</td></tr>
                ) : filteredHolidays.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-400">
                      <div>No public holidays configured.</div>
                      {canManage && (
                        <button
                          type="button"
                          onClick={handleSeedStandardHolidays}
                          disabled={seedingHolidays}
                          className="mt-3 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition cursor-pointer disabled:opacity-60"
                        >
                          <i className={`fa-solid ${seedingHolidays ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'} text-[11px]`}></i>
                          <span>{seedingHolidays ? 'Loading Holidays...' : 'Load Standard Indian Holidays'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredHolidays.map(h => (
                    <tr key={h.id} className="hover:bg-red-50/35 dark:hover:bg-white/[0.02] transition">
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900 dark:text-white">{h.name}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-800 dark:text-slate-200">{h.holiday_date}</td>
                      <td className="py-2.5 px-4">
                        <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200/80 dark:border-red-800/40 text-[10.5px] font-bold text-red-800 dark:text-red-300">
                          {h.branch === 'ALL' ? 'All Branches' : h.branch}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {canManage && (
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={() => openEditModal('holiday', h)} className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 cursor-pointer" title="Edit Holiday">
                              <i className="fa-solid fa-pen-to-square"></i>
                            </button>
                            {['owner', 'ceo', 'super_admin'].includes(String(userRole || '').trim().toLowerCase()) && (
                              <button type="button" onClick={() => handleDelete('holiday', h)} className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer" title="Delete Holiday">
                                <i className="fa-solid fa-trash-can"></i>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-red-50/90 dark:bg-slate-800/80 border-b border-red-200/80 dark:border-white/10 text-[10.5px] font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
                <tr>
                  <th className="py-3 px-4">Exception Name</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Type &amp; Hours</th>
                  <th className="py-3 px-4">Branch</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-red-100/70 dark:divide-white/5">
                {loading ? (
                  <tr><td colSpan={5} className="py-10 text-center text-slate-400"><i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>Loading exception days...</td></tr>
                ) : filteredExceptions.length === 0 ? (
                  <tr><td colSpan={5} className="py-10 text-center text-slate-400">No exception days configured.</td></tr>
                ) : (
                  filteredExceptions.map(ex => (
                    <tr key={ex.id} className="hover:bg-red-50/35 dark:hover:bg-white/[0.02] transition">
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900 dark:text-white">{ex.name}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono font-bold text-slate-800 dark:text-slate-200">{ex.exception_date}</td>
                      <td className="py-2.5 px-4">
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 text-amber-800 dark:text-amber-300 text-[10.5px] font-bold">
                          {EXCEPTION_TYPE_LABELS[ex.exception_type] || ex.exception_type}
                        </span>
                        {ex.exception_type === 'modified_working_hours' && (
                          <div className="text-[10px] font-mono text-slate-500 mt-1">
                            {ex.custom_start_time} &ndash; {ex.custom_end_time} ({ex.custom_required_hours || 6}h)
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200/80 text-[10.5px] font-bold text-red-800 dark:text-red-300">
                          {ex.branch === 'ALL' ? 'All Branches' : ex.branch}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {canManage && (
                          <div className="inline-flex items-center gap-1.5">
                            <button type="button" onClick={() => openEditModal('exception', ex)} className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 cursor-pointer" title="Edit Exception Day">
                              <i className="fa-solid fa-pen-to-square"></i>
                            </button>
                            {['owner', 'ceo', 'super_admin'].includes(String(userRole || '').trim().toLowerCase()) && (
                              <button type="button" onClick={() => handleDelete('exception', ex)} className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 cursor-pointer" title="Delete Exception Day">
                                <i className="fa-solid fa-trash-can"></i>
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add / Edit Holiday or Exception Modal */}
      {modalState && (
        <ModalPortal>
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div style={{ maxHeight: '90dvh' }} className="relative w-full max-w-lg flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between bg-red-50/40 dark:bg-slate-900 shrink-0">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <i className="fa-solid fa-calendar-days text-red-600"></i>
                <span>
                  {modalState.mode === 'create'
                    ? (modalState.kind === 'holiday' ? 'Add Public Holiday' : 'Add Exception Day')
                    : (modalState.kind === 'holiday' ? 'Edit Public Holiday' : 'Edit Exception Day')}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setModalState(null)}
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

            <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto custom-scrollbar">
              {modalError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {modalError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  {modalState.kind === 'holiday' ? 'Holiday Name' : 'Exception Name'} <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={modalState.kind === 'holiday' ? 'e.g. Diwali, Republic Day' : 'e.g. Year-End Audit Working Day'}
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Date <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Applicable Branch
                  </label>
                  <select
                    value={form.branch}
                    onChange={(e) => setForm({ ...form, branch: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                  >
                    <option value="ALL">All Branches</option>
                    {(orgBranches || []).map(b => <option key={b} value={b}>{b}</option>)}
                  </select>
                </div>
              </div>

              {modalState.kind === 'exception' && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Exception Type <span className="text-red-600">*</span>
                    </label>
                    <select
                      value={form.exceptionType}
                      onChange={(e) => setForm({ ...form, exceptionType: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white"
                    >
                      <option value="special_working_day">Special Working Day (Override holiday/WO to working day)</option>
                      <option value="special_holiday">Special Holiday (Override working day to holiday)</option>
                      <option value="modified_working_hours">Modified Working Hours (Custom shift hours for date)</option>
                    </select>
                  </div>

                  {form.exceptionType === 'modified_working_hours' && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-xl bg-red-50/40 dark:bg-slate-800/60 border border-red-100 dark:border-white/10">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Start (24h)</label>
                        <input
                          type="time"
                          required
                          value={form.customStartTime}
                          onChange={(e) => setForm({ ...form, customStartTime: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-red-200/80 rounded-lg text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">End (24h)</label>
                        <input
                          type="time"
                          required
                          value={form.customEndTime}
                          onChange={(e) => setForm({ ...form, customEndTime: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-red-200/80 rounded-lg text-slate-900 dark:text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Req Hours</label>
                        <input
                          type="number"
                          step="0.5"
                          min="1"
                          max="24"
                          placeholder="6"
                          value={form.customRequiredHours === 0 || form.customRequiredHours === '' || form.customRequiredHours == null ? '' : form.customRequiredHours}
                          onChange={(e) => setForm({ ...form, customRequiredHours: e.target.value === '' ? '' : (parseFloat(e.target.value) || 0) })}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-red-200/80 rounded-lg text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Description / Reason
                </label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Optional details or reason..."
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white resize-y"
                />
              </div>

              <label className="flex items-center justify-between p-3 rounded-xl bg-red-50/40 dark:bg-slate-800/50 border border-red-100 dark:border-white/5 cursor-pointer">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200">Active</span>
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  className="w-4 h-4 rounded accent-red-600"
                />
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-red-100 dark:border-white/10">
                <button
                  type="button"
                  onClick={() => setModalState(null)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1'
                  }}
                  className="px-4 py-2 text-xs font-bold hover:bg-slate-50 rounded-xl cursor-pointer transition"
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
                  className="px-5 py-2 text-xs font-extrabold rounded-xl disabled:opacity-50 cursor-pointer hover:opacity-95 transition"
                >
                  {submitting ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}
    </div>
  );
}
