// Sub-tab: ADMIN -> SETUP -> USER GROUP
// Three groups: Admin Group, HR Group, Employee Group backed by PostgreSQL (/api/users/groups).

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchUserGroups, updateUserGroup, createAdminUser } from '../../api/apiClient';

const GROUP_META = {
  admin: { label: 'Admin Group', badge: 'bg-red-600 text-white', icon: 'fa-solid fa-shield-halved' },
  hr: { label: 'HR Group', badge: 'bg-amber-100 text-amber-800 border border-amber-200', icon: 'fa-solid fa-user-tie' },
  employee: { label: 'Employee Group', badge: 'bg-slate-100 text-slate-700 border border-slate-200', icon: 'fa-solid fa-users' }
};

export default function UserGroupTab() {
  const { currentOrgKey, orgBranches, allRosterEmployees, reloadFromCloud } = useOrgStore();
  const { currentUser } = useAuth();
  const { openModal, toast } = useModal();

  const userRole = String(currentUser?.role || 'Employee').toLowerCase();
  const isSovereign = ['admin', 'ceo', 'owner'].includes(userRole);

  const [activeGroup, setActiveGroup] = useState('admin'); // 'admin' | 'hr' | 'employee'
  const [groups, setGroups] = useState({ admin: [], hr: [], employee: [] });
  const [counts, setCounts] = useState({ admin: 0, hr: 0, employee: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Confirmation modal state: { user, targetGroup } | null
  const [confirmState, setConfirmState] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Create Admin modal state
  const [showCreateAdmin, setShowCreateAdmin] = useState(false);
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [adminFormError, setAdminFormError] = useState('');
  const [adminForm, setAdminForm] = useState({
    name: '',
    phone: '',
    password: '',
    location: 'All Branches',
    desig: 'Administrator',
    dept: 'Management'
  });

  const loadGroups = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetchUserGroups(currentOrgKey);
      if (res && res.ok && res.groups) {
        setGroups(res.groups);
        setCounts(res.counts || {
          admin: res.groups.admin?.length || 0,
          hr: res.groups.hr?.length || 0,
          employee: res.groups.employee?.length || 0,
          total: (res.groups.admin?.length || 0) + (res.groups.hr?.length || 0) + (res.groups.employee?.length || 0)
        });
      } else {
        setErrorMsg(res?.error || 'Failed to load user groups.');
      }
    } catch (err) {
      setErrorMsg(err?.message || 'Failed to load user groups.');
    } finally {
      setLoading(false);
    }
  }, [currentOrgKey]);

  useEffect(() => {
    loadGroups();
  }, [loadGroups]);

  const currentList = useMemo(() => {
    const list = groups[activeGroup] || [];
    const q = searchTerm.trim().toLowerCase();
    return list.filter(u => {
      if (branchFilter !== 'ALL' && String(u.location || '').toLowerCase() !== branchFilter.toLowerCase()) return false;
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.phone && String(u.phone).includes(q)) ||
        (u.empKey && u.empKey.toLowerCase().includes(q)) ||
        (u.punch && String(u.punch).includes(q)) ||
        (u.desig && u.desig.toLowerCase().includes(q)) ||
        (u.dept && u.dept.toLowerCase().includes(q))
      );
    });
  }, [groups, activeGroup, searchTerm, branchFilter, statusFilter]);

  const handleConfirmMove = async () => {
    if (!confirmState) return;
    setSubmitting(true);
    try {
      const res = await updateUserGroup({
        orgKey: currentOrgKey,
        userKey: confirmState.user.userKey,
        targetGroup: confirmState.targetGroup
      });
      if (res && res.ok) {
        toast(res.message || 'User group updated successfully.', 'success');
        setConfirmState(null);
        await Promise.all([loadGroups(), reloadFromCloud()]);
      } else {
        toast(res?.error || 'Failed to update user group.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error updating user group.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAdmin = async (e) => {
    e.preventDefault();
    setAdminFormError('');

    const cleanName = String(adminForm.name || '').trim();
    const cleanPhone = String(adminForm.phone || '').replace(/\D/g, '');
    const cleanPassword = String(adminForm.password || '');

    if (cleanName.length < 2) {
      setAdminFormError('Please enter the Admin name (at least 2 characters).');
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      setAdminFormError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (cleanPassword.length < 6) {
      setAdminFormError('Password must be at least 6 characters.');
      return;
    }

    setCreatingAdmin(true);
    try {
      const res = await createAdminUser({
        orgKey: currentOrgKey,
        name: cleanName,
        phone: cleanPhone,
        password: cleanPassword,
        location: String(adminForm.location || 'All Branches').trim() || 'All Branches',
        desig: String(adminForm.desig || 'Administrator').trim() || 'Administrator',
        dept: String(adminForm.dept || 'Management').trim() || 'Management'
      });

      if (res && res.ok) {
        toast(res.message || `Created Admin account for ${cleanName}.`, 'success');
        setShowCreateAdmin(false);
        setAdminForm({
          name: '',
          phone: '',
          password: '',
          location: 'All Branches',
          desig: 'Administrator',
          dept: 'Management'
        });
        setActiveGroup('admin');
        await Promise.all([loadGroups(), reloadFromCloud()]);
      } else {
        setAdminFormError(res?.error || 'Failed to create Admin user.');
      }
    } catch (err) {
      setAdminFormError(err?.message || 'Error creating Admin user.');
    } finally {
      setCreatingAdmin(false);
    }
  };

  const [editingUser, setEditingUser] = useState(null);
  const [savingUserEdit, setSavingUserEdit] = useState(false);
  const [userEditError, setUserEditError] = useState('');

  const handleEditEmployee = (u) => {
    const matched = (allRosterEmployees || []).find(
      e => (u.empKey && e.empKey === u.empKey) || (u.phone && e.phone === u.phone)
    );
    if (matched) {
      openModal('staffOverrideEditModal', { employee: matched });
    } else {
      setUserEditError('');
      setEditingUser({
        userKey: u.userKey,
        name: u.name || '',
        phone: u.phone || '',
        password: ''
      });
    }
  };

  const handleSaveUserEdit = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    setUserEditError('');
    const cleanName = String(editingUser.name || '').trim();
    const cleanPhone = String(editingUser.phone || '').replace(/\D/g, '');
    const nextPassword = String(editingUser.password || '');

    if (cleanName.length < 2) {
      setUserEditError('Name must be at least 2 characters.');
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      setUserEditError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (nextPassword && nextPassword.length < 6) {
      setUserEditError('New password must be at least 6 characters.');
      return;
    }

    setSavingUserEdit(true);
    try {
      const res = await updateUserGroup({
        orgKey: currentOrgKey,
        userKey: editingUser.userKey,
        action: 'edit_user',
        name: cleanName,
        phone: cleanPhone,
        password: nextPassword || undefined
      });
      if (res && res.ok) {
        toast(res.message || 'User account updated successfully.', 'success');
        setEditingUser(null);
        await loadGroups();
      } else {
        setUserEditError(res?.error || 'Failed to update user account.');
      }
    } catch (err) {
      setUserEditError(err?.message || 'Error updating user account.');
    } finally {
      setSavingUserEdit(false);
    }
  };

  if (!isSovereign) {
    return (
      <div className="p-8 text-center text-xs text-rose-600 font-bold">
        Access Denied: Only Administrators may manage User Groups.
      </div>
    );
  }

  return (
    <div id="admin-pane-user-groups" className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5">
      {/* Sub-Tab Switcher + Filters */}
      <div className="p-3.5 pr-12 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 dark:border-white/10 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}
          className="flex items-center gap-1.5 p-1 rounded-xl w-fit"
        >
          {(['admin', 'hr', 'employee']).map(g => (
            <button
              key={g}
              type="button"
              onClick={() => setActiveGroup(g)}
              style={activeGroup === g ? {
                background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                color: '#FFFFFF',
                boxShadow: '0 2px 8px rgba(220, 38, 38, 0.25)'
              } : {
                backgroundColor: 'transparent',
                color: '#475569'
              }}
              className="px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer"
            >
              {GROUP_META[g].label} ({counts[g]})
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
          <div className="relative w-full sm:w-auto sm:min-w-[200px]">
            <i className="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-red-400"></i>
            <input
              type="text"
              placeholder="Search name, ID, mobile..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500/20"
            />
          </div>

          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-slate-300"
          >
            <option value="ALL">All Branches</option>
            {(orgBranches || []).map(b => <option key={b} value={b}>{b}</option>)}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs bg-slate-50 dark:bg-slate-800 border border-red-200/80 dark:border-white/10 rounded-xl px-2.5 py-1.5 text-slate-700 dark:text-slate-300"
          >
            <option value="ALL">All Status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>

          <button
            type="button"
            onClick={loadGroups}
            style={{
              backgroundColor: '#FFFFFF',
              color: '#B91C1C',
              border: '1px solid #FECACA'
            }}
            className="px-2.5 py-1.5 hover:bg-red-50 rounded-xl text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5"
            title="Refresh"
          >
            <i className={`fa-solid fa-rotate ${loading ? 'fa-spin' : ''}`}></i>
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAdminFormError('');
              setShowCreateAdmin(true);
            }}
            style={{
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1.5 hover:opacity-95"
            title="Create another Admin with full privileges"
          >
            <i className="fa-solid fa-user-plus"></i>
            <span>+ Create Admin</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 text-xs font-semibold text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Users Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200/80 border-t-2 border-t-red-600 dark:border-white/10 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-red-50/90 dark:bg-slate-800/80 border-b border-red-200/80 dark:border-white/10 text-[10.5px] font-extrabold uppercase tracking-wider text-red-900 dark:text-slate-200">
              <tr>
                <th className="py-3 px-4">ID / Punch</th>
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Mobile &amp; Email</th>
                <th className="py-3 px-4">Designation &amp; Dept</th>
                <th className="py-3 px-4">Branch</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-red-100/70 dark:divide-white/5">
              {loading ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-400"><i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>Loading users...</td></tr>
              ) : currentList.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-400">No users found in {GROUP_META[activeGroup].label}.</td></tr>
              ) : (
                currentList.map(u => (
                  <tr key={u.userKey} className="hover:bg-red-50/35 dark:hover:bg-white/[0.02] transition">
                    <td className="py-3 px-4 font-mono text-[11px]">
                      <div className="font-bold text-red-700 dark:text-red-300">{u.empKey || u.userKey}</div>
                      {u.punch && <div className="text-slate-400 text-[10px]">Punch #{u.punch}</div>}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-bold text-slate-900 dark:text-white">{u.name}</div>
                      <span className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9.5px] font-bold ${GROUP_META[u.group].badge}`}>
                        {u.role}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono text-slate-800 dark:text-slate-200">{u.phone || '—'}</div>
                      {u.email && <div className="text-[10.5px] text-slate-400">{u.email}</div>}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-800 dark:text-slate-200">{u.desig}</div>
                      <div className="text-[10.5px] text-slate-400">{u.dept}</div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200/80 text-[10.5px] font-bold text-red-800 dark:text-red-300">
                        {u.location}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                        u.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>
                        {u.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                        <button
                          type="button"
                          onClick={() => handleEditEmployee(u)}
                          style={{
                            backgroundColor: '#FFFFFF',
                            color: '#334155',
                            border: '1px solid #CBD5E1'
                          }}
                          className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold hover:bg-slate-50 cursor-pointer"
                          title="Edit employee details"
                        >
                          Edit
                        </button>
                        {u.group !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ user: u, targetGroup: 'admin' })}
                            style={{
                              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                              color: '#FFFFFF'
                            }}
                            className="px-2.5 py-1 rounded-lg hover:opacity-95 text-[10.5px] font-bold cursor-pointer"
                          >
                            Make Admin
                          </button>
                        )}
                        {u.group !== 'hr' && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ user: u, targetGroup: 'hr' })}
                            style={{
                              backgroundColor: '#FEF3C7',
                              color: '#92400E',
                              border: '1px solid #FDE68A'
                            }}
                            className="px-2.5 py-1 rounded-lg hover:opacity-90 text-[10.5px] font-bold cursor-pointer"
                          >
                            Make HR
                          </button>
                        )}
                        {u.group !== 'employee' && (
                          <button
                            type="button"
                            onClick={() => setConfirmState({ user: u, targetGroup: 'employee' })}
                            style={{
                              backgroundColor: '#F1F5F9',
                              color: '#334155',
                              border: '1px solid #CBD5E1'
                            }}
                            className="px-2.5 py-1 rounded-lg hover:opacity-90 text-[10.5px] font-bold cursor-pointer"
                          >
                            Move to Employee
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Group Change Confirmation Modal */}
      {confirmState && (
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <i className="fa-solid fa-users-gear text-sm"></i>
              </div>
              <div>
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                  Confirm User Group Change
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Are you sure you want to change the user group for <strong>{confirmState.user.name}</strong>?
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-red-50/40 dark:bg-slate-800/60 border border-red-100 dark:border-white/10 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">User:</span>
                <span className="font-bold text-slate-900 dark:text-white">{confirmState.user.name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Current Group:</span>
                <span className="font-bold text-slate-700 dark:text-slate-300">{GROUP_META[confirmState.user.group].label}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">New Group:</span>
                <span className="font-bold text-red-600">{GROUP_META[confirmState.targetGroup].label}</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmState(null)}
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#475569',
                  border: '1px solid #CBD5E1'
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmMove}
                style={{
                  background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                }}
                className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50 hover:opacity-95"
              >
                {submitting ? 'Updating...' : 'Confirm Change'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Admin Modal */}
      {showCreateAdmin && (
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-user-shield text-sm"></i>
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Create New Admin
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    The new Admin will have full Administrator privileges (same power as your account).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={creatingAdmin}
                onClick={() => setShowCreateAdmin(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-sm cursor-pointer"
                aria-label="Close"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {adminFormError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                {adminFormError}
              </div>
            )}

            <form onSubmit={handleCreateAdmin} className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  Full Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={adminForm.name}
                  onChange={e => setAdminForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="Enter admin full name"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Mobile Number (10 digits) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="tel"
                    required
                    maxLength={10}
                    value={adminForm.phone}
                    onChange={e => setAdminForm(f => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                    placeholder="10-digit mobile"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Password (min 6 chars) <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={adminForm.password}
                    onChange={e => setAdminForm(f => ({ ...f, password: e.target.value }))}
                    placeholder="Min 6 characters"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Branch
                  </label>
                  <input
                    type="text"
                    value={adminForm.location}
                    onChange={e => setAdminForm(f => ({ ...f, location: e.target.value }))}
                    placeholder="All Branches"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Designation
                  </label>
                  <input
                    type="text"
                    value={adminForm.desig}
                    onChange={e => setAdminForm(f => ({ ...f, desig: e.target.value }))}
                    placeholder="Administrator"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={adminForm.dept}
                    onChange={e => setAdminForm(f => ({ ...f, dept: e.target.value }))}
                    placeholder="Management"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={creatingAdmin}
                  onClick={() => setShowCreateAdmin(false)}
                  style={{
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    border: '1px solid #CBD5E1'
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingAdmin}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50 hover:opacity-95"
                >
                  {creatingAdmin ? 'Creating...' : 'Create Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Admin / Unlinked User Account Modal */}
      {editingUser && (
        <div
          onClick={() => setEditingUser(null)}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-red-200 border-t-4 border-t-red-600 dark:border-white/10 shadow-2xl p-6 space-y-4 animate-popover"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 border border-red-200 flex items-center justify-center text-sm">
                  <i className="fa-solid fa-user-pen"></i>
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white">Edit Account Details</h3>
                  <p className="text-[11px] text-slate-400">Update name, mobile login ID, or password</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            </div>

            {userEditError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
                <i className="fa-solid fa-circle-exclamation"></i>
                <span>{userEditError}</span>
              </div>
            )}

            <form onSubmit={handleSaveUserEdit} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={editingUser.name}
                  onChange={(e) => setEditingUser(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">Mobile Number (Login ID)</label>
                <input
                  type="text"
                  required
                  maxLength={10}
                  value={editingUser.phone}
                  onChange={(e) => setEditingUser(prev => ({ ...prev, phone: e.target.value.replace(/\D/g, '') }))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  New Password <span className="text-slate-400 font-normal">(optional, min 6 chars)</span>
                </label>
                <input
                  type="password"
                  value={editingUser.password}
                  onChange={(e) => setEditingUser(prev => ({ ...prev, password: e.target.value }))}
                  placeholder="Leave blank to keep existing password"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  style={{ backgroundColor: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                  className="px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUserEdit}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50 hover:opacity-95"
                >
                  {savingUserEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
