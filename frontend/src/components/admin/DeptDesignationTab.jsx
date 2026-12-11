// Sub-tab: ADMIN -> SETUP -> DEPT & DESIGNATION
// Allows Admin / Owner to define & manage organization Departments and Designations.
// Defined lists populate dropdowns across Add Employee, Edit Staff, and User Groups.

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import {
  fetchDefinedDeptsAndDesigs,
  createDefinedDeptOrDesig,
  renameDefinedDeptOrDesig,
  deleteDefinedDeptOrDesig
} from '../../api/apiClient';
import ModalPortal from '../common/ModalPortal';

function MasterListCard({
  title,
  icon,
  type,
  items,
  loading,
  canManage,
  canDelete,
  isOwnerForceDelete = false,
  onAdd,
  onRename,
  onDelete
}) {
  const [search, setSearch] = useState('');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(i => i.name.toLowerCase().includes(q));
  }, [items, search]);

  return (
    <div
      className="bg-white rounded-2xl border border-red-200/80 border-t-4 border-t-red-600 shadow-xs flex flex-col overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-red-100 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center text-xs shrink-0">
            <i className={icon}></i>
          </div>
          <div>
            <h3
              className="font-extrabold text-slate-900 leading-tight"
              style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
            >
              {title}
            </h3>
          </div>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => onAdd(type)}
            style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
            className="px-3 py-1.5 rounded-xl text-xs font-extrabold hover:opacity-95 cursor-pointer inline-flex items-center gap-1.5 shadow-2xs"
          >
            <i className="fa-solid fa-plus text-[10px]"></i>
            <span>Add {type === 'department' ? 'Department' : 'Designation'}</span>
          </button>
        )}
      </div>

      <div className="px-4 py-2.5 border-b border-red-50 bg-red-50/30">
        <div className="relative">
          <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${title.toLowerCase()}...`}
            className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-red-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-red-500"
          />
        </div>
      </div>

      <div className="overflow-x-auto max-h-[55vh] overflow-y-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-red-50/90 border-b border-red-200/80 text-[10.5px] font-extrabold uppercase tracking-wider text-red-900 sticky top-0">
            <tr>
              <th className="py-2.5 px-4">Name</th>
              <th className="py-2.5 px-4 text-center">Staff</th>
              {canManage && <th className="py-2.5 px-4 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-red-100/70">
            {loading ? (
              <tr>
                <td colSpan={canManage ? 3 : 2} className="py-8 text-center text-slate-400">
                  <i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>
                  Loading...
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={canManage ? 3 : 2} className="py-8 text-center text-slate-400">
                  No {title.toLowerCase()} found.
                </td>
              </tr>
            ) : (
              filtered.map(item => (
                <tr key={item.name} className="hover:bg-red-50/35 transition">
                  <td className="py-2 px-4 font-bold text-slate-900">{item.name}</td>
                  <td className="py-2 px-4 text-center">
                    <span className="px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-[10.5px] font-bold text-red-800">
                      {item.employeeCount || 0}
                    </span>
                  </td>
                  {canManage && (
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        <button
                          type="button"
                          onClick={() => onRename(type, item.name)}
                          style={{ backgroundColor: '#FFFFFF', color: '#334155', border: '1px solid #CBD5E1' }}
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1"
                        >
                          <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                          <span>Edit</span>
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={!isOwnerForceDelete && item.employeeCount > 0}
                            onClick={() => onDelete(type, item.name, item.employeeCount || 0)}
                            style={
                              !isOwnerForceDelete && item.employeeCount > 0
                                ? { backgroundColor: '#F1F5F9', color: '#94A3B8', border: '1px solid #E2E8F0' }
                                : { backgroundColor: '#FEE2E2', color: '#B91C1C', border: '1px solid #FCA5A5' }
                            }
                            className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold inline-flex items-center gap-1 ${
                              !isOwnerForceDelete && item.employeeCount > 0 ? 'cursor-not-allowed' : 'hover:opacity-90 cursor-pointer'
                            }`}
                            title={!isOwnerForceDelete && item.employeeCount > 0 ? 'Cannot delete while staff are assigned' : 'Delete'}
                          >
                            <i className="fa-solid fa-trash-can text-[10px]"></i>
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function DeptDesignationTab({ mode = 'all' }) {
  const {
    currentOrgKey,
    definedDepartments,
    definedDesignations,
    allRosterEmployees,
    reloadDefinedDeptsAndDesigs,
    reloadFromCloud
  } = useOrgStore();
  const { currentUser, canDelete: authCanDelete } = useAuth();
  const { toast } = useModal();

  const roleLower = String(currentUser?.role || '').trim().toLowerCase();
  const isOwnerRole = ['owner', 'ceo', 'super_admin'].includes(roleLower);
  const canManage = ['owner', 'ceo', 'admin', 'super_admin'].includes(roleLower);
  const canDelete = Boolean(authCanDelete || isOwnerRole);

  const instantDepts = useMemo(() => {
    const counts = new Map();
    (allRosterEmployees || []).forEach(e => {
      const k = String(e._deptName || e.dept_name || e.dept || '').trim().toLowerCase();
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    });
    return (definedDepartments || []).map(name => ({
      name,
      employeeCount: counts.get(String(name).trim().toLowerCase()) || 0
    }));
  }, [definedDepartments, allRosterEmployees]);

  const instantDesigs = useMemo(() => {
    const counts = new Map();
    (allRosterEmployees || []).forEach(e => {
      const k = String(e.desig || '').trim().toLowerCase();
      if (k) counts.set(k, (counts.get(k) || 0) + 1);
    });
    return (definedDesignations || []).map(name => ({
      name,
      employeeCount: counts.get(String(name).trim().toLowerCase()) || 0
    }));
  }, [definedDesignations, allRosterEmployees]);

  const [departments, setDepartments] = useState(instantDepts);
  const [designations, setDesignations] = useState(instantDesigs);
  const [loading, setLoading] = useState(() => instantDepts.length === 0 && instantDesigs.length === 0);
  const [modalState, setModalState] = useState(null); // { mode: 'add'|'rename', type: 'department'|'designation', oldName?: string }
  const [nameInput, setNameInput] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (instantDepts.length > 0) setDepartments(prev => (prev.length > 0 ? prev : instantDepts));
    if (instantDesigs.length > 0) setDesignations(prev => (prev.length > 0 ? prev : instantDesigs));
  }, [instantDepts, instantDesigs]);

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await fetchDefinedDeptsAndDesigs(currentOrgKey || 'yashhonda');
      if (res && res.ok) {
        setDepartments(Array.isArray(res.departments) ? res.departments : []);
        setDesignations(Array.isArray(res.designations) ? res.designations : []);
      }
    } catch (err) {
      toast(err?.message || 'Failed to load departments and designations.', 'error');
    } finally {
      setLoading(false);
    }
  }, [currentOrgKey, toast]);

  useEffect(() => {
    loadData(instantDepts.length === 0 && instantDesigs.length === 0);
  }, [loadData]);

  const handleSave = async (e) => {
    e.preventDefault();
    if (!modalState || saving) return;
    const clean = nameInput.trim();
    if (clean.length < 2) {
      toast('Please enter a valid name (at least 2 characters).', 'warning');
      return;
    }

    setSaving(true);
    try {
      const res = modalState.mode === 'add'
        ? await createDefinedDeptOrDesig({
            orgKey: currentOrgKey || 'yashhonda',
            type: modalState.type,
            name: clean
          })
        : await renameDefinedDeptOrDesig({
            orgKey: currentOrgKey || 'yashhonda',
            type: modalState.type,
            oldName: modalState.oldName,
            newName: clean
          });

      let finalRes = res;
      // If a transient network reset occurred after the backend wrote to DB, verify once before showing error
      if ((!finalRes || finalRes.networkError) && modalState.mode === 'add') {
        const verifyRes = await fetchDefinedDeptsAndDesigs(currentOrgKey || 'yashhonda').catch(() => null);
        if (verifyRes && verifyRes.ok) {
          const checkList = modalState.type === 'department' ? verifyRes.departments : verifyRes.designations;
          if (Array.isArray(checkList) && checkList.some(it => String(it.name || '').toLowerCase() === clean.toLowerCase())) {
            finalRes = { ok: true, departments: verifyRes.departments, designations: verifyRes.designations };
          }
        }
      }

      if (finalRes && finalRes.ok) {
        toast(
          modalState.mode === 'add'
            ? `Added ${modalState.type} "${clean}".`
            : `Renamed "${modalState.oldName}" to "${clean}".`,
          'success'
        );
        if (modalState.type === 'department') {
          setDepartments(prev => {
            if (Array.isArray(finalRes.departments)) return finalRes.departments;
            if (modalState.mode === 'add') {
              return prev.some(d => d.name.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, { name: clean, employeeCount: 0 }].sort((a, b) => a.name.localeCompare(b.name));
            }
            return prev.map(d => (d.name.toLowerCase() === modalState.oldName.toLowerCase() ? { ...d, name: clean } : d));
          });
        } else {
          setDesignations(prev => {
            if (Array.isArray(finalRes.designations)) return finalRes.designations;
            if (modalState.mode === 'add') {
              return prev.some(d => d.name.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, { name: clean, employeeCount: 0 }].sort((a, b) => a.name.localeCompare(b.name));
            }
            return prev.map(d => (d.name.toLowerCase() === modalState.oldName.toLowerCase() ? { ...d, name: clean } : d));
          });
        }
        setModalState(null);
        setNameInput('');
        // Refresh shared context in the background so saving feels instantaneous
        loadData(false).catch(() => {});
        if (reloadDefinedDeptsAndDesigs) Promise.resolve(reloadDefinedDeptsAndDesigs()).catch(() => {});
        if (modalState.mode === 'rename' && reloadFromCloud) Promise.resolve(reloadFromCloud()).catch(() => {});
      } else {
        toast(finalRes?.error || 'Failed to save changes.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error saving changes.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (type, name, employeeCount = 0) => {
    const confirmMsg = employeeCount > 0
      ? `"${name}" currently has ${employeeCount} assigned employee(s). Deleting this ${type} will unassign them. Continue?`
      : `Delete ${type} "${name}"?`;
    if (!window.confirm(confirmMsg)) return;
    try {
      const res = await deleteDefinedDeptOrDesig({
        orgKey: currentOrgKey || 'yashhonda',
        type,
        name
      });
      if (res && res.ok) {
        toast(`Deleted ${type} "${name}".`, 'success');
        await loadData();
        if (reloadDefinedDeptsAndDesigs) await reloadDefinedDeptsAndDesigs();
        if (employeeCount > 0 && reloadFromCloud) await reloadFromCloud();
      } else {
        toast(res?.error || 'Failed to delete.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error deleting item.', 'error');
    }
  };

  return (
    <div id="subtab-dept-desig" className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6 space-y-4">
      <div className={mode === 'all' ? 'grid grid-cols-1 lg:grid-cols-2 gap-4' : 'max-w-3xl mx-auto'}>
        {(mode === 'all' || mode === 'department') && (
          <MasterListCard
            title="Departments"
            icon="fa-solid fa-building"
            type="department"
            items={departments}
            loading={loading}
            canManage={canManage}
            canDelete={canDelete}
            isOwnerForceDelete={isOwnerRole}
            onAdd={(type) => {
              setNameInput('');
              setModalState({ mode: 'add', type });
            }}
            onRename={(type, oldName) => {
              setNameInput(oldName);
              setModalState({ mode: 'rename', type, oldName });
            }}
            onDelete={handleDelete}
          />
        )}

        {(mode === 'all' || mode === 'designation') && (
          <MasterListCard
            title="Designations"
            icon="fa-solid fa-id-badge"
            type="designation"
            items={designations}
            loading={loading}
            canManage={canManage}
            canDelete={canDelete}
            isOwnerForceDelete={isOwnerRole}
            onAdd={(type) => {
              setNameInput('');
              setModalState({ mode: 'add', type });
            }}
            onRename={(type, oldName) => {
              setNameInput(oldName);
              setModalState({ mode: 'rename', type, oldName });
            }}
            onDelete={handleDelete}
          />
        )}
      </div>

      {modalState && (
        <ModalPortal>
        <div
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => !saving && setModalState(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-red-200 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-900">
                {modalState.mode === 'add' ? 'Add' : 'Rename'}{' '}
                {modalState.type === 'department' ? 'Department' : 'Designation'}
              </h4>
              <button
                type="button"
                onClick={() => setModalState(null)}
                className="w-7 h-7 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder={`Enter ${modalState.type} name...`}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-red-100">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalState(null)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold hover:opacity-95 cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save'}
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
