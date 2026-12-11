// Sub-tab: ADMIN -> SETUP -> USER GROUP
// Three groups: Admin Group, HR Group, Employee Group backed by PostgreSQL (/api/users/groups).

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { QUERY_KEYS } from '../../lib/queryClient';
import { useOrgStore } from '../../context/OrgStoreContext';
import { useAuth } from '../../context/AuthContext';
import { useModal } from '../../context/ModalContext';
import { fetchUserGroups, updateUserGroup, createAdminUser, createUserGroup } from '../../api/apiClient';
import { getSmartPermissionsForRole } from '../../utils/constants';
import ModalPortal from '../common/ModalPortal';

const CORE_GROUP_META = {
  owner: { label: 'Owner Group', badge: 'bg-amber-100 text-amber-900 border border-amber-200', icon: 'fa-solid fa-crown' },
  admin: { label: 'Admin Group', badge: 'bg-red-600 text-white', icon: 'fa-solid fa-shield-halved' },
  manager: { label: 'Manager Group', badge: 'bg-indigo-100 text-indigo-800 border border-indigo-200', icon: 'fa-solid fa-building-user' },
  employee: { label: 'Employee Group', badge: 'bg-slate-100 text-slate-700 border border-slate-200', icon: 'fa-solid fa-users' }
};

export default function UserGroupTab() {
  const { currentOrgKey, orgBranches, allRosterEmployees, reloadFromCloud, deleteEmployeeMaster } = useOrgStore();
  const { currentUser, setRbacConfig, provisionedUsers } = useAuth();
  const { openModal, toast } = useModal();

  const userRole = String(currentUser?.role || 'Employee').toLowerCase();
  const isSuperAdmin = userRole === 'super_admin';
  const isOwner = userRole === 'owner' || userRole === 'ceo';
  const canSeeOwnerGroup = isSuperAdmin || isOwner;
  const isSovereign = ['super_admin', 'admin', 'ceo', 'owner'].includes(userRole);

  const [activeGroup, setActiveGroup] = useState('admin');
  const [groups, setGroups] = useState({ owner: [], admin: [], manager: [], employee: [] });
  const [customGroups, setCustomGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const counts = useMemo(() => {
    const out = { owner: 0, admin: 0, manager: 0, employee: 0, total: 0 };
    Object.keys(groups || {}).forEach((k) => {
      const len = Array.isArray(groups[k]) ? groups[k].length : 0;
      out[k] = len;
      out.total += len;
    });
    return out;
  }, [groups]);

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
    role: 'Admin',
    location: 'All Branches',
    desig: 'Administrator',
    dept: 'Management'
  });

  // Create New Group / Role modal state
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupFormError, setGroupFormError] = useState('');
  const [groupForm, setGroupForm] = useState({ groupName: '', description: '' });

  const groupMetaMap = useMemo(() => {
    const map = { ...CORE_GROUP_META };
    (customGroups || []).forEach(cg => {
      if (cg && cg.key) {
        map[cg.key] = {
          label: `${cg.label || cg.roleName} Group`,
          roleName: cg.roleName || cg.label,
          badge: 'bg-emerald-100 text-emerald-800 border border-emerald-200',
          icon: 'fa-solid fa-user-shield'
        };
      }
    });
    return map;
  }, [customGroups]);

  const orderedGroupKeys = useMemo(() => ['admin', 'manager', 'employee'], []);

  const normalizeGroupUsers = useCallback((list, grpKey) => {
    const seen = new Set();
    const clean = [];
    (Array.isArray(list) ? list : []).forEach((u, idx) => {
      if (!u || typeof u !== 'object') return;
      const phoneDigits = String(u.phone || '').replace(/\D/g, '');
      const fallbackKey = u.userKey || (u.empKey ? `emp:${u.empKey}` : '') || (phoneDigits ? `phone:${phoneDigits}` : `row:${grpKey}:${idx}`);
      const dedupKey = String(fallbackKey).trim().toLowerCase();
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      clean.push({
        ...u,
        userKey: String(fallbackKey).trim()
      });
    });
    return clean;
  }, []);

  const instantGroupsData = useMemo(() => {
    const grouped = { owner: [], admin: [], manager: [], employee: [] };
    (provisionedUsers || []).forEach((u, idx) => {
      const r = String(u.roleKey || u.role_key || u.role || 'Employee').trim().toLowerCase();
      const phoneDigits = String(u.phone || '').replace(/\D/g, '');
      const resolvedKey = String(u.userKey || u.user_key || (u.empKey ? `emp:${u.empKey}` : '') || (phoneDigits ? `phone:${phoneDigits}` : `inst:${idx}`)).trim();
      const item = {
        userKey: resolvedKey,
        empKey: u.empKey || '',
        name: u.name || 'Staff',
        phone: u.phone || '',
        punch: u.punch || '',
        role: u.role || 'Employee',
        roleKey: u.roleKey || u.role_key || u.role || 'Employee',
        location: u.location || u.loc || 'HQ',
        dept: u.dept || '',
        desig: u.desig || ''
      };
      if (r === 'owner' || r === 'ceo' || r === 'super_admin') grouped.owner.push(item);
      else if (r === 'admin') grouped.admin.push(item);
      else if (r === 'manager') grouped.manager.push(item);
      else grouped.employee.push(item);
    });
    const deduped = {
      owner: normalizeGroupUsers(grouped.owner, 'owner'),
      admin: normalizeGroupUsers(grouped.admin, 'admin'),
      manager: normalizeGroupUsers(grouped.manager, 'manager'),
      employee: normalizeGroupUsers(grouped.employee, 'employee')
    };
    return {
      ok: true,
      groups: deduped,
      customGroups: [],
      counts: {
        owner: deduped.owner.length,
        admin: deduped.admin.length,
        manager: deduped.manager.length,
        employee: deduped.employee.length,
        total: deduped.owner.length + deduped.admin.length + deduped.manager.length + deduped.employee.length
      }
    };
  }, [provisionedUsers, normalizeGroupUsers]);

  const queryClient = useQueryClient();
  const {
    data: userGroupsRes,
    isLoading: queryGroupsLoading,
    error: queryGroupsError,
    refetch: refetchGroups
  } = useQuery({
    queryKey: QUERY_KEYS.userGroups(currentOrgKey),
    queryFn: async () => {
      const res = await fetchUserGroups(currentOrgKey);
      if (!res || !res.ok || !res.groups) {
        throw new Error(res?.error || 'Failed to load user groups.');
      }
      return res;
    },
    placeholderData: (provisionedUsers && provisionedUsers.length > 0) ? instantGroupsData : undefined,
    staleTime: 5 * 60 * 1000
  });

  useEffect(() => {
    const hasInstant = (provisionedUsers && provisionedUsers.length > 0);
    setLoading(queryGroupsLoading && !hasInstant && !userGroupsRes);
    if (queryGroupsError) {
      setErrorMsg(queryGroupsError.message || 'Failed to load user groups.');
    } else if (userGroupsRes && userGroupsRes.groups) {
      setErrorMsg('');
      const normalizedGroups = {};
      setGroups(normalizedGroups);
      setCustomGroups(Array.isArray(userGroupsRes.customGroups) ? userGroupsRes.customGroups : []);
    }
  }, [userGroupsRes, queryGroupsLoading, queryGroupsError, provisionedUsers, normalizeGroupUsers]);

  const loadGroups = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.userGroups(currentOrgKey) });
    return refetchGroups();
  }, [queryClient, currentOrgKey, refetchGroups]);

  const handleDeleteGroupUser = async (u) => {
    const targetKey = u.empKey || u.punch || u.userKey;
    if (!targetKey) return;
    if (!window.confirm(`Delete employee "${u.name}"? This will remove their record from the system.`)) return;
    try {
      const res = deleteEmployeeMaster ? await deleteEmployeeMaster(targetKey) : { ok: false };
      if (res && res.ok) {
        setGroups(prev => {
          const next = { ...prev };
          for (const gKey of Object.keys(next)) {
            if (Array.isArray(next[gKey])) {
              next[gKey] = next[gKey].filter(item =>
                item.empKey !== targetKey &&
                item.userKey !== targetKey &&
                item.phone !== u.phone
              );
            }
          }
          return next;
        });
        toast(`Employee "${u.name}" deleted.`, 'success');
        await loadGroups();
      } else {
        toast(res?.error || `Failed to delete "${u.name}".`, 'error');
      }
    } catch (err) {
      toast(err?.message || `Error deleting "${u.name}".`, 'error');
    }
  };

  const handleCreateGroup = async (e) => {
    e.preventDefault();
    setGroupFormError('');
    const cleanName = String(groupForm.groupName || '').trim();
    if (cleanName.length < 2) {
      setGroupFormError('Please enter a role / group name (at least 2 characters).');
      return;
    }
    setCreatingGroup(true);
    try {
      const res = await createUserGroup({
        orgKey: currentOrgKey,
        groupName: cleanName,
        description: String(groupForm.description || '').trim()
      });
      if (res && res.ok && res.group) {
        const smartPerms = getSmartPermissionsForRole(res.group.roleName);
        if (typeof setRbacConfig === 'function') {
          setRbacConfig(prev => ({
            ...(prev || {}),
            ...(res.rbacMatrix || {}),
            [res.group.roleName]: (res.rbacMatrix && res.rbacMatrix[res.group.roleName]) || smartPerms
          }));
        }
        toast(res.message || `Created "${res.group.roleName}" group and added to Access screen.`, 'success');
        setShowCreateGroup(false);
        setGroupForm({ groupName: '', description: '' });
        await loadGroups();
        setActiveGroup(res.group.key);
      } else {
        setGroupFormError(res?.error || 'Failed to create group.');
      }
    } catch (err) {
      setGroupFormError(err?.message || 'Failed to create group.');
    } finally {
      setCreatingGroup(false);
    }
  };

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
        role: adminForm.role || 'Admin',
        location: String(adminForm.location || 'All Branches').trim() || 'All Branches',
        desig: String(adminForm.desig || (adminForm.role === 'Admin' ? 'Administrator' : adminForm.role) || 'Administrator').trim(),
        dept: String(adminForm.dept || 'Management').trim() || 'Management'
      });

      if (res && res.ok) {
        toast(res.message || `Created ${adminForm.role || 'Admin'} account for ${cleanName}.`, 'success');
        setShowCreateAdmin(false);
        setAdminForm({
          name: '',
          phone: '',
          password: '',
          role: 'Admin',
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
          <i className="fa-solid fa-users-rectangle"></i>
        </div>
        <h2
          className="font-black text-slate-900 dark:text-white tracking-tight"
          style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
        >
          User Group
        </h2>
      </div>

      {/* Sub-Tab Switcher + Filters */}
      <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-red-200/80 dark:border-white/10 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA' }}
          className="flex items-center gap-1.5 p-1 rounded-xl flex-wrap w-fit"
        >
          {orderedGroupKeys.map(g => (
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
              {(groupMetaMap[g]?.label || g)} ({counts[g] || 0})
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

          <button
            type="button"
            onClick={() => {
              const nextRole =
                activeGroup === 'admin'
                  ? 'Admin'
                  : activeGroup === 'manager'
                    ? 'Manager'
                    : 'Employee';
              openModal('addEmployee', { defaultRole: nextRole });
            }}
            style={{
              background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
              color: '#FFFFFF',
              boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-extrabold transition cursor-pointer inline-flex items-center gap-1.5 hover:opacity-95"
            title={`Add a new ${activeGroup === 'admin' ? 'Admin' : activeGroup === 'manager' ? 'Manager' : 'Employee'}`}
          >
            <i className="fa-solid fa-user-plus"></i>
            <span>
              {activeGroup === 'admin'
                ? '+ Add Admin'
                : activeGroup === 'manager'
                  ? '+ Add Manager'
                  : '+ Add Employee'}
            </span>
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
                <th className="py-2.5 px-3">Punch ID</th>
                <th className="py-2.5 px-3">Name</th>
                <th className="py-2.5 px-3">Mobile</th>
                <th className="py-2.5 px-3">Designation</th>
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3">Branch</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody key={activeGroup} className="divide-y divide-red-100/70 dark:divide-white/5">
              {loading ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-400"><i className="fa-solid fa-spinner fa-spin mr-2 text-red-600"></i>Loading users...</td></tr>
              ) : currentList.length === 0 ? (
                <tr><td colSpan={7} className="py-10 text-center text-slate-400">No users found in {groupMetaMap[activeGroup]?.label || activeGroup}.</td></tr>
              ) : (
                currentList.map((u, idx) => (
                  <tr key={`${activeGroup}::${u.userKey || u.empKey || u.phone || idx}`} className="hover:bg-red-50/35 dark:hover:bg-white/[0.02] transition">
                    <td className="py-2 px-3 font-mono text-[11px] font-bold text-red-700 dark:text-red-300 whitespace-nowrap">
                      {u.punch ? `#${u.punch}` : '—'}
                    </td>
                    <td className="py-2 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                      {u.name}
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {u.phone || '—'}
                    </td>
                    <td className="py-2 px-3 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {u.desig || '—'}
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {u.dept || '—'}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md bg-red-50 dark:bg-red-950/40 border border-red-200/80 text-[10.5px] font-bold text-red-800 dark:text-red-300">
                        {u.location || '—'}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        {u.group === 'owner' ? (
                          (isSuperAdmin || isOwner) ? (
                            <button
                              type="button"
                              onClick={() => handleEditEmployee(u)}
                              style={{
                                backgroundColor: '#FEF3C7',
                                color: '#92400E',
                                border: '1px solid #FDE68A'
                              }}
                              className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold hover:opacity-90 cursor-pointer"
                              title="Update Owner profile & password"
                            >
                              Edit Profile &amp; Password
                            </button>
                          ) : (
                            <span className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold bg-slate-100 text-slate-500 border border-slate-200">
                              Owner Managed
                            </span>
                          )
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleEditEmployee(u)}
                              style={{
                                backgroundColor: '#FFFFFF',
                                color: '#334155',
                                border: '1px solid #CBD5E1'
                              }}
                              className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1"
                              title="Edit employee details"
                            >
                              <i className="fa-solid fa-pen-to-square text-[10px]"></i>
                              <span>Edit</span>
                            </button>
                            {(isOwner || isSuperAdmin) && (
                              <button
                                type="button"
                                onClick={() => handleDeleteGroupUser(u)}
                                style={{
                                  backgroundColor: '#FEE2E2',
                                  color: '#B91C1C',
                                  border: '1px solid #FCA5A5'
                                }}
                                className="px-2.5 py-1 rounded-lg text-[10.5px] font-bold hover:opacity-90 cursor-pointer inline-flex items-center gap-1"
                                title="Delete employee"
                              >
                                <i className="fa-solid fa-trash-can text-[10px]"></i>
                                <span>Delete</span>
                              </button>
                            )}
                          </>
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
        <ModalPortal>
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
                <span className="font-bold text-slate-700 dark:text-slate-300">{groupMetaMap[confirmState.user.group]?.label || confirmState.user.group}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">New Group:</span>
                <span className="font-bold text-red-600">{groupMetaMap[confirmState.targetGroup]?.label || confirmState.targetGroup}</span>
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
        </ModalPortal>
      )}

      {/* Create Admin Modal */}
      {showCreateAdmin && (
        <ModalPortal>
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    Role <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={adminForm.role}
                    onChange={e => setAdminForm(f => ({ ...f, role: e.target.value }))}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-none focus:border-red-500 font-bold"
                  >
                    <option value="Admin">Admin (Full Dashboard Access)</option>
                    <option value="Manager">Manager (Branch / Facility)</option>
                    <option value="Employee">Employee (Self-Service)</option>
                    {(customGroups || []).map(cg => (
                      <option key={cg.key} value={cg.roleName}>
                        {cg.roleName} (Custom Role)
                      </option>
                    ))}
                  </select>
                </div>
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
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  {creatingAdmin ? 'Creating...' : `Create ${adminForm.role || 'Admin'}`}
                </button>
              </div>
            </form>
          </div>
        </div>
        </ModalPortal>
      )}

      {/* Edit Admin / Unlinked User Account Modal */}
      {editingUser && (
        <ModalPortal>
        <div
          onClick={() => setEditingUser(null)}
          style={{ zIndex: 9999 }}
          className="fixed inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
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
        </ModalPortal>
      )}
      {/* Add New Group / Role Modal */}
      {isSovereign && showCreateGroup && (
        <ModalPortal>
        <div style={{ zIndex: 9999 }} className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-white/10 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                  <i className="fa-solid fa-folder-plus text-sm"></i>
                </div>
                <div>
                  <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    Add New Role Group
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Creates a new role group, adds it to the Access screen, and smartly assigns initial permissions you can customize.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="w-8 h-8 rounded-lg text-slate-400 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            {groupFormError && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                {groupFormError}
              </div>
            )}

            <form onSubmit={handleCreateGroup} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Role / Group Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={groupForm.groupName}
                  onChange={(e) => setGroupForm(prev => ({ ...prev, groupName: e.target.value }))}
                  placeholder="e.g. Supervisor, Accountant, Sales Lead"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Description <span className="text-slate-400 font-normal">(optional)</span>
                </label>
                <input
                  type="text"
                  value={groupForm.description}
                  onChange={(e) => setGroupForm(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="e.g. Floor operations and branch attendance"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-black/30 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateGroup(false)}
                  style={{ backgroundColor: '#FFFFFF', color: '#475569', border: '1px solid #CBD5E1' }}
                  className="px-4 py-2 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingGroup}
                  style={{
                    background: 'linear-gradient(135deg, #EA1828 0%, #DC2626 100%)',
                    color: '#FFFFFF',
                    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.28)'
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer disabled:opacity-50 hover:opacity-95"
                >
                  {creatingGroup ? 'Creating…' : 'Create Group & Assign Access'}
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
