// Sub-tab: ADMIN -> DEVICE STATUS -> BRANCH NAME
// Live database-backed branch management with active/inactive employee counts, rename, and safe-delete.

import React, { useState, useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../lib/queryClient';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchBranches, createBranch, renameBranch, deleteBranch } from '../../api/apiClient';
import ModalPortal from '../common/ModalPortal';

export default function BranchNameSubTab() {
  const { currentOrgKey, orgBranches, allRosterEmployees, reloadFromCloud, reloadBranches } = useOrgStore();
  const { currentUser, hasRbacPermission, canDelete: authCanDelete } = useAuth();
  const { toast } = useModal();
  const queryClient = useQueryClient();

  const userRole = currentUser?.role || 'Employee';
  const isSovereign = ['SUPER_ADMIN', 'Admin', 'Owner', 'CEO'].includes(userRole);
  const canDeleteBranch = Boolean(authCanDelete || ['SUPER_ADMIN', 'Owner', 'CEO'].includes(userRole));
  const canManageBranches = isSovereign || (hasRbacPermission ? (hasRbacPermission(userRole, 'companyProfile') || hasRbacPermission(userRole, 'masterBio_editStaff')) : false);

  const [searchTerm, setSearchTerm] = useState('');

  // Modal state: { mode: 'add' | 'rename', oldName?: string } | null
  const [modalState, setModalState] = useState(null);
  const [branchInput, setBranchInput] = useState('');
  const [brandInput, setBrandInput] = useState('');
  const [footerInput, setFooterInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState('');
  const [localError, setLocalError] = useState('');

  const instantBranches = useMemo(() => {
    const names = Array.isArray(orgBranches) ? orgBranches : [];
    return names.map(name => {
      const nLower = String(name || '').trim().toLowerCase();
      let active = 0;
      let inactive = 0;
      (allRosterEmployees || []).forEach(e => {
        if (String(e.loc || '').trim().toLowerCase() === nLower) {
          if (e.terminated || e.isTerminated) inactive++;
          else active++;
        }
      });
      return {
        name,
        totalEmployees: active + inactive,
        activeEmployees: active,
        inactiveEmployees: inactive,
        deviceCount: 0
      };
    });
  }, [orgBranches, allRosterEmployees]);

  const {
    data: branchData,
    isLoading: queryLoading,
    error: queryError,
    refetch
  } = useQuery({
    queryKey: QUERY_KEYS.branches(currentOrgKey),
    queryFn: async () => {
      const res = await fetchBranches(currentOrgKey);
      if (!res || !res.ok || !Array.isArray(res.branches)) {
        throw new Error(res?.error || 'Failed to load branches.');
      }
      return res.branches;
    },
    placeholderData: instantBranches.length > 0 ? instantBranches : undefined,
    staleTime: 10 * 60 * 1000
  });

  const branches = branchData !== undefined ? branchData : instantBranches;
  const loading = queryLoading && branchData === undefined && instantBranches.length === 0;
  const errorMsg = localError || (queryError ? (queryError.message || 'Failed to load branches.') : '');

  const loadBranches = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.branches(currentOrgKey) });
    if (reloadBranches) await reloadBranches(currentOrgKey);
    return refetch();
  }, [queryClient, currentOrgKey, reloadBranches, refetch]);

  const filteredBranches = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter(b => b.name && b.name.toLowerCase().includes(q));
  }, [branches, searchTerm]);

  const totals = useMemo(() => {
    return branches.reduce(
      (acc, b) => ({
        branches: acc.branches + 1,
        employees: acc.employees + (b.totalEmployees || 0),
        active: acc.active + (b.activeEmployees || 0),
        inactive: acc.inactive + (b.inactiveEmployees || 0)
      }),
      { branches: 0, employees: 0, active: 0, inactive: 0 }
    );
  }, [branches]);

  const openAddModal = () => {
    setBranchInput('');
    setBrandInput('Yash Honda');
    setFooterInput('');
    setModalError('');
    setModalState({ mode: 'add' });
  };

  const openRenameModal = (branch) => {
    const defBrand = /\bhairport\b/i.test(String(branch.name || '')) ? 'Hairport' : 'Yash Honda';
    setBranchInput(branch.name);
    setBrandInput(branch.brandName || defBrand);
    setFooterInput(branch.hrFooter || '');
    setModalError('');
    setModalState({ mode: 'rename', oldName: branch.name });
  };

  const handleModalSubmit = async (e) => {
    e.preventDefault();
    const clean = branchInput.trim();
    const cleanBrand = brandInput.trim() || (/\bhairport\b/i.test(clean) ? 'Hairport' : 'Yash Honda');
    const cleanFooter = footerInput.trim() || `Please save this official ${cleanBrand} HR number in your contacts to ensure uninterrupted attendance alerts.`;
    if (!clean) {
      setModalError('Branch name is required.');
      return;
    }

    if (modalState?.mode === 'rename' && clean !== modalState.oldName) {
      if (!window.confirm(`Rename branch "${modalState.oldName}" to "${clean}"?\nAll assigned employees and biometric devices will be updated.`)) {
        return;
      }
    }

    setSubmitting(true);
    setModalError('');
    try {
      const res = modalState?.mode === 'add'
        ? await createBranch({ orgKey: currentOrgKey, name: clean, brandName: cleanBrand, hrFooter: cleanFooter })
        : await renameBranch({ orgKey: currentOrgKey, oldName: modalState.oldName, newName: clean, brandName: cleanBrand, hrFooter: cleanFooter });

      if (res && res.ok) {
        toast(res.message || 'Branch saved successfully.', 'success');
        setModalState(null);
        // Optimistic immediate UI update without blocking on sequential reloads
        queryClient.setQueryData(QUERY_KEYS.branches(currentOrgKey), (prev) => {
          const list = Array.isArray(prev) ? [...prev] : [...instantBranches];
          if (modalState?.mode === 'add') {
            if (!list.some(b => String(b.name || '').toLowerCase() === clean.toLowerCase())) {
              list.push({ name: clean, totalEmployees: 0, activeEmployees: 0, inactiveEmployees: 0, deviceCount: 0 });
            }
          } else if (modalState?.mode === 'rename') {
            return list.map(b => (b.name === modalState.oldName ? { ...b, name: clean } : b));
          }
          return list;
        });
        Promise.all([loadBranches(), reloadFromCloud()]).catch(() => {});
      } else {
        setModalError(res?.error || 'Failed to save branch.');
      }
    } catch (err) {
      setModalError(err?.message || 'Error saving branch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBranch = async (branch) => {
    if (branch.totalEmployees > 0) {
      toast(
        `Cannot delete "${branch.name}": ${branch.totalEmployees} employee(s) are currently assigned. Reassign them to another branch first.`,
        'error'
      );
      return;
    }
    if (branch.deviceCount > 0) {
      toast(
        `Cannot delete "${branch.name}": ${branch.deviceCount} biometric machine(s) are registered to it. Reassign or remove them first.`,
        'error'
      );
      return;
    }
    if (!window.confirm(`Delete branch "${branch.name}"? Historical attendance and biometric records will remain preserved.`)) {
      return;
    }

    setLocalError('');
    try {
      const res = await deleteBranch(branch.name, currentOrgKey);
      if (res && res.ok) {
        toast(res.message || `Branch "${branch.name}" deleted.`, 'success');
        queryClient.setQueryData(QUERY_KEYS.branches(currentOrgKey), (prev) =>
          Array.isArray(prev)
            ? prev.filter(b => String(b.name || '').toLowerCase() !== String(branch.name || '').toLowerCase())
            : []
        );
        Promise.all([loadBranches(), reloadFromCloud()]).catch(() => {});
      } else {
        const msg = res?.error || 'Failed to delete branch.';
        setLocalError(msg);
        toast(msg, 'error');
      }
    } catch (err) {
      const msg = err?.message || 'Error deleting branch.';
      setLocalError(msg);
      toast(msg, 'error');
    }
  };

  return (
    <div id="admin-pane-branch-name" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Header Banner */}
      <div
        className="rounded-2xl bg-white dark:bg-slate-900 px-5 py-4 flex items-center gap-3 shadow-xs"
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
          <i className="fa-solid fa-location-dot"></i>
        </div>
        <h2
          className="font-black text-slate-900 dark:text-white tracking-tight"
          style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
        >
          All Branches
        </h2>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-red-200/80 dark:border-white/10 shadow-xs">
        <div className="relative flex-1 max-w-sm">
          <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
          <input
            type="text"
            placeholder="Search branches..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800/60 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadBranches}
            className="px-2.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5"
            style={{ background: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
            title="Refresh Branches"
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''}`}></i>
            <span>Refresh</span>
          </button>

          {canManageBranches && (
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer"
              style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C' }}
            >
              <i className="fa-solid fa-plus text-[10px]"></i>
              <span>Add Branch</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/40 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-2">
          <i className="fa-solid fa-circle-exclamation text-rose-600"></i>
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Branches Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 border-t-2 border-t-red-600 dark:border-white/10 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-red-50/90 dark:bg-slate-800/80 border-b border-red-200/80 dark:border-white/10 text-[10.5px] font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
              <tr>
                <th className="py-3 px-4">Branch Name</th>
                <th className="py-3 px-4">Employees</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-red-100/70 dark:divide-white/5">
              {loading ? (
                <tr>
                  <td colSpan={3} className="py-10 text-center text-slate-400">
                    <i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>
                    Loading branches from database...
                  </td>
                </tr>
              ) : filteredBranches.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-10 text-center text-slate-400">
                    No branches match your search.
                  </td>
                </tr>
              ) : (
                filteredBranches.map((branch) => {
                  const canDelete = branch.totalEmployees === 0 && branch.deviceCount === 0;
                  return (
                    <tr key={branch.name} className="hover:bg-red-50/35 dark:hover:bg-white/[0.02] transition">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <span className="w-8 h-8 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-100 dark:border-red-800/40 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                            <i className="fa-solid fa-location-dot text-xs"></i>
                          </span>
                          <div>
                            <div className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm">
                              {branch.name}
                            </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              WhatsApp Brand: <span className="font-bold text-red-700 dark:text-red-400">{branch.brandName || (/\bhairport\b/i.test(branch.name) ? 'Hairport' : 'Yash Honda')}</span>
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/40 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                            {branch.activeEmployees} active
                          </span>
                          {branch.inactiveEmployees > 0 && (
                            <span className="text-[10.5px] font-medium text-rose-600 dark:text-rose-400">
                              &bull; {branch.inactiveEmployees} inactive
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right">
                        {canManageBranches ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openRenameModal(branch)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1"
                              style={{ background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                              title={`Rename ${branch.name}`}
                            >
                              <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                              <span>Edit</span>
                            </button>

                            {['owner', 'ceo', 'super_admin'].includes(String(currentUser?.role || '').trim().toLowerCase()) && (
                              <button
                                type="button"
                                onClick={() => handleDeleteBranch(branch)}
                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition inline-flex items-center gap-1 cursor-pointer"
                                style={
                                  canDelete
                                    ? { background: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5' }
                                    : { background: '#F8FAFC', color: '#64748B', border: '1px solid #CBD5E1' }
                                }
                                title={
                                  canDelete
                                    ? `Delete ${branch.name}`
                                    : `Cannot delete: ${branch.totalEmployees} employee(s), ${branch.deviceCount} device(s) assigned`
                                }
                              >
                                <i className="fa-solid fa-trash-can text-[10px]"></i>
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-[10.5px] text-slate-400">Read-only</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Rename Branch Modal */}
      {modalState && (
        <ModalPortal>
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn">
          <div style={{ maxHeight: '90dvh' }} className="relative w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl overflow-y-auto">
            <div className="p-4 border-b border-red-100 dark:border-white/10 flex items-center justify-between bg-red-50/40 dark:bg-slate-900">
              <h3 className="font-display font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <i className={`fa-solid ${modalState.mode === 'add' ? 'fa-plus' : 'fa-pen-to-square'} text-red-600`}></i>
                <span>{modalState.mode === 'add' ? 'Add New Branch' : `Edit Branch: ${modalState.oldName}`}</span>
              </h3>
              <button
                type="button"
                onClick={() => setModalState(null)}
                className="text-slate-400 hover:text-red-600 p-1 rounded-lg cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-sm"></i>
              </button>
            </div>

            <form onSubmit={handleModalSubmit} className="p-5 space-y-4">
              {modalError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {modalError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Branch Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={branchInput}
                  onChange={(e) => setBranchInput(e.target.value)}
                  placeholder="e.g. Chakan, Hadapsar, Bigwing"
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
                />
                {modalState.mode === 'rename' && (
                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-1.5">
                    Renaming updates all assigned employees, user profiles, and biometric devices while preserving historical attendance.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  WhatsApp Brand Name
                </label>
                <input
                  type="text"
                  value={brandInput}
                  onChange={(e) => setBrandInput(e.target.value)}
                  placeholder="e.g. Yash Honda or Hairport"
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  HR Contact Footer (WhatsApp)
                </label>
                <textarea
                  rows={2}
                  value={footerInput}
                  onChange={(e) => setFooterInput(e.target.value)}
                  placeholder={`Please save this official ${brandInput.trim() || 'Yash Honda'} HR number in your contacts to ensure uninterrupted attendance alerts.`}
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-500/20 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalState(null)}
                  className="px-4 py-2 text-xs font-semibold rounded-xl transition cursor-pointer"
                  style={{ background: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 text-xs font-bold rounded-xl transition disabled:opacity-50 cursor-pointer"
                  style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C' }}
                >
                  {submitting ? 'Saving...' : (modalState.mode === 'add' ? 'Add Branch' : 'Save Branch')}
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
