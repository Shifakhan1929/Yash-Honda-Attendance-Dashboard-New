// Dedicated Setup Sub-tab: Password Manager
// Allows logged-in users to update their own password and allows Owner/Admin to manage user passwords & resets.

import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useOrgStore, useRealtimeTick } from '../../context/OrgStoreContext';
import { useModal } from '../../context/ModalContext';
import { resetUserPassword, fetchProvisionedUsersList } from '../../api/apiClient';
import ModalPortal from '../common/ModalPortal';

export default function PasswordManagerTab() {
  const { currentUser, changeUserPassword, provisionedUsers, setProvisionedUsers } = useAuth();
  const { allRosterEmployees, currentOrgKey } = useOrgStore();
  // Re-read logins when another admin creates a user, resets a password or edits a role.
  const usersTick = useRealtimeTick(['employee', 'all']);
  const { openModal, toast } = useModal();

  const userRole = String(currentUser?.role || '').trim();
  const isSovereign = ['SUPER_ADMIN', 'Owner', 'CEO', 'Admin'].includes(userRole);
  const isOwnerViewer = ['SUPER_ADMIN', 'Owner', 'CEO'].includes(userRole);

  // Personal Change Password State
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [saving, setSaving] = useState(false);

  // Provisioned User Directory & Password Reset State
  const [searchQuery, setSearchQuery] = useState('');
  const [resettingUserPhone, setResettingUserPhone] = useState(null);
  const [revealedPasswordKeys, setRevealedPasswordKeys] = useState({});
  const [passwordModalUser, setPasswordModalUser] = useState(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [passwordModalError, setPasswordModalError] = useState('');

  useEffect(() => {
    if (!isSovereign) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetchProvisionedUsersList(currentOrgKey || 'yashhonda')
        .then((res) => {
          if (cancelled || !res || !res.ok || !Array.isArray(res.users) || !setProvisionedUsers) return;
          const normalized = res.users.map(u => ({
            id: u.user_key || u.emp_key || u.phone,
            userKey: u.user_key,
            empKey: u.emp_key,
            orgKey: u.org_key,
            name: u.name,
            phone: u.phone,
            punch: u.punch,
            role: u.role,
            location: u.location,
            dept: u.dept,
            desig: u.desig,
            mustChangePassword: Boolean(u.must_change_password),
            adminVisiblePassword: u.adminVisiblePassword ?? null
          }));
          setProvisionedUsers(normalized);
        })
        .catch(() => {});
    }, usersTick ? 800 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isSovereign, currentOrgKey, setProvisionedUsers, usersTick]);

  const mergedUsers = useMemo(() => {
    const normPhone10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);
    const map = new Map();
    const byEmpKey = new Map();
    const byPhone10 = new Map();
    (provisionedUsers || []).forEach(u => {
      const key = String(u.phone || u.id || u.empKey);
      const entry = { ...u, isProvisioned: true };
      map.set(key, entry);
      const ek = String(u.empKey || u.emp_key || '').trim();
      if (ek) byEmpKey.set(ek, key);
      const p10 = normPhone10(u.phone);
      if (p10.length === 10) byPhone10.set(p10, key);
    });
    (allRosterEmployees || []).forEach(emp => {
      const empId = String(emp.empKey || emp.emp_key || emp.id || emp.sl);
      const phone = emp.phone ? String(emp.phone).trim() : '';
      const p10 = normPhone10(phone);
      const matchedKey =
        (empId && byEmpKey.get(empId)) ||
        (p10.length === 10 && byPhone10.get(p10)) ||
        (phone && map.has(phone) ? phone : null) ||
        (map.has(empId) ? empId : null);
      const existing = matchedKey ? map.get(matchedKey) : null;
      if (existing) {
        map.set(matchedKey, {
          ...existing,
          isProvisioned: true,
          name: emp.name || existing.name,
          punch: emp.punc || emp.sl || existing.punch,
          dept: emp._deptName || emp.dept || existing.dept,
          desig: emp.desig || existing.desig,
          location: emp.loc || existing.location
        });
      } else {
        const entryKey = phone || empId;
        map.set(entryKey, {
          id: empId,
          empKey: empId,
          name: emp.name,
          phone: phone || '',
          punch: emp.punc || emp.sl || '—',
          role: emp.role || 'Employee',
          location: emp.loc || 'HQ',
          dept: emp._deptName || emp.dept || 'General',
          desig: emp.desig || 'Staff',
          mustChangePassword: false,
          isProvisioned: false,
          adminVisiblePassword: null,
          orgKey: currentOrgKey || 'yashhonda'
        });
      }
    });

    const viewerRoleUpper = userRole.toUpperCase();
    const canSeeOwner = viewerRoleUpper === 'SUPER_ADMIN' || viewerRoleUpper === 'OWNER' || viewerRoleUpper === 'CEO';
    return Array.from(map.values())
      .filter(u => {
        const r = String(u.role || '').trim().toUpperCase();
        if (r === 'SUPER_ADMIN') return false;
        if (!canSeeOwner && (r === 'OWNER' || r === 'CEO')) return false;
        return true;
      })
      .sort((a, b) => {
        const ra = String(a.role || '').trim().toUpperCase();
        const rb = String(b.role || '').trim().toUpperCase();
        const aIsOwner = (ra === 'OWNER' || ra === 'CEO') ? 0 : 1;
        const bIsOwner = (rb === 'OWNER' || rb === 'CEO') ? 0 : 1;
        if (aIsOwner !== bIsOwner) return aIsOwner - bIsOwner;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
  }, [provisionedUsers, allRosterEmployees, currentOrgKey, userRole]);

  const openUnifiedProfileModal = (u) => {
    if (!openModal) return;
    const uPhone10 = String(u.phone || '').replace(/\D/g, '').slice(-10);
    const matchedRoster = (allRosterEmployees || []).find((emp) => {
      const ek = String(emp.empKey || emp.emp_key || emp.id || '').trim();
      const ep = String(emp.phone || '').replace(/\D/g, '').slice(-10);
      return (u.empKey && ek === String(u.empKey).trim()) || (uPhone10 && ep === uPhone10);
    });
    if (matchedRoster) {
      openModal('staffOverrideEditModal', { employee: matchedRoster });
      return;
    }
    openModal('staffOverrideEditModal', {
      employee: {
        ...u,
        isOwnerAccountOnly: ['OWNER', 'CEO'].includes(String(u.role || '').trim().toUpperCase()),
        loc: u.location || 'All Branches',
        deptName: u.dept || 'Executive',
        punc: u.punch || ''
      }
    });
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return mergedUsers;
    return mergedUsers.filter(u => (
      (u.name && u.name.toLowerCase().includes(q)) ||
      (u.phone && u.phone.toLowerCase().includes(q)) ||
      (u.punch && String(u.punch).toLowerCase().includes(q)) ||
      (u.dept && u.dept.toLowerCase().includes(q)) ||
      (u.desig && u.desig.toLowerCase().includes(q)) ||
      (u.role && u.role.toLowerCase().includes(q)) ||
      (u.location && u.location.toLowerCase().includes(q))
    ));
  }, [mergedUsers, searchQuery]);

  const handleAdminUpdatePassword = async (user, customPassword = '') => {
    if (!isSovereign) {
      toast('Only Owner or Admin can change user passwords.', 'error');
      return;
    }
    if (!user.phone) {
      toast('Please assign a mobile number before managing password.', 'error');
      return;
    }
    const cleanCustom = String(customPassword || '').trim();
    if (cleanCustom && cleanCustom.length < 4) {
      setPasswordModalError('Custom password must be at least 4 characters.');
      return;
    }
    setResettingUserPhone(user.phone);
    setPasswordModalError('');
    try {
      const res = await resetUserPassword({
        targetPhone: user.phone,
        targetName: user.name,
        targetEmpKey: user.empKey || user.id,
        targetPunch: user.punch,
        targetRole: user.role,
        targetLocation: user.location,
        targetDept: user.dept,
        targetDesig: user.desig,
        newPassword: cleanCustom || undefined,
        orgKey: currentOrgKey || 'yashhonda',
        actor: currentUser?.name || 'Administrator'
      });
      if (res && res.ok) {
        const nextMustChange = Boolean(res.mustChangePassword);
        const nextVisible = res.adminVisiblePassword ?? (cleanCustom || user.phone);
        if (setProvisionedUsers) {
          setProvisionedUsers(prev => {
            const list = Array.isArray(prev) ? prev : [];
            const idx = list.findIndex(u => u.phone === user.phone || u.id === user.id || u.empKey === user.empKey);
            if (idx >= 0) {
              return list.map((u, i) => (i === idx ? { ...u, mustChangePassword: nextMustChange, adminVisiblePassword: nextVisible } : u));
            }
            return [...list, { ...user, mustChangePassword: nextMustChange, adminVisiblePassword: nextVisible }];
          });
        }
        toast(
          cleanCustom ? `Custom password updated for ${user.name}.` : `Password for ${user.name} reset to Default (${user.phone}).`,
          'success'
        );
        setPasswordModalUser(null);
        setNewPasswordInput('');
      } else {
        const errText = res?.error || 'Failed to update password on server.';
        setPasswordModalError(errText);
        toast(errText, 'error');
      }
    } catch (err) {
      const errText = err?.message || 'Failed to update user password.';
      setPasswordModalError(errText);
      toast(errText, 'error');
    } finally {
      setResettingUserPhone(null);
    }
  };

  const hasMinLen = newPass.length >= 6;
  const hasLetter = /[a-zA-Z]/.test(newPass);
  const hasDigit = /\d/.test(newPass);
  const matches = newPass.length > 0 && newPass === confirmPass;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!currentPass) {
      toast('Please enter your current password.', 'error');
      return;
    }
    if (!hasMinLen) {
      toast('New password must be at least 6 characters.', 'error');
      return;
    }
    if (!matches) {
      toast('New password and confirmation do not match.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await changeUserPassword(currentPass, newPass);
      if (res && res.ok) {
        toast(res.message || 'Password updated successfully.', 'success');
        setCurrentPass('');
        setNewPass('');
        setConfirmPass('');
      } else {
        toast(res?.error || 'Failed to update password.', 'error');
      }
    } catch (err) {
      toast(err?.message || 'Error updating password.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div id="subtab-password-manager" className="flex-1 overflow-y-auto custom-scrollbar p-4 md:p-6">
      <div className="max-w-6xl mx-auto" style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        <div
          className="bg-white rounded-2xl p-4 sm:p-5 shadow-xs flex items-center gap-3.5"
          style={{ border: '1.5px solid #FECACA', borderTop: '4px solid #DC2626' }}
        >
          <div
            className="w-11 h-11 rounded-2xl flex items-center justify-center text-lg shrink-0"
            style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF' }}
          >
            <i className="fa-solid fa-key"></i>
          </div>
          <div>
            <h2
              className="font-extrabold text-slate-900 tracking-tight"
              style={{ fontSize: '1.37rem', lineHeight: 1.25 }}
            >
              Password Manager
            </h2>
          </div>
        </div>

        {/* Personal Change Password Card */}
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl p-5 shadow-xs space-y-4"
          style={{ border: '1.5px solid #FECACA' }}
        >
          <h3 className="text-sm font-extrabold text-slate-900">
            Change My Password ({currentUser?.name || 'Account'})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Current Password</label>
              <div className="relative">
                <input
                  type={showCurrent ? 'text' : 'password'}
                  value={currentPass}
                  onChange={(e) => setCurrentPass(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3 py-2 pr-10 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Toggle current password visibility"
                >
                  <i className={`fa-solid ${showCurrent ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">New Password</label>
              <div className="relative">
                <input
                  type={showNew ? 'text' : 'password'}
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="Enter new password"
                  className="w-full px-3 py-2 pr-10 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
                />
                <button
                  type="button"
                  onClick={() => setShowNew(v => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Toggle new password visibility"
                >
                  <i className={`fa-solid ${showNew ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Confirm New Password</label>
              <input
                type={showNew ? 'text' : 'password'}
                value={confirmPass}
                onChange={(e) => setConfirmPass(e.target.value)}
                placeholder="Re-enter new password"
                className="w-full px-3 py-2 rounded-xl border border-red-200 text-xs text-slate-900 focus:outline-none focus:border-red-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-red-100">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className={`px-2.5 py-1 rounded-lg border font-semibold ${hasMinLen ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                6+ chars
              </span>
              <span className={`px-2.5 py-1 rounded-lg border font-semibold ${hasLetter ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                Letter
              </span>
              <span className={`px-2.5 py-1 rounded-lg border font-semibold ${hasDigit ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                Number
              </span>
              <span className={`px-2.5 py-1 rounded-lg border font-semibold ${matches ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                Matches
              </span>
            </div>
            <button
              type="submit"
              disabled={saving}
              style={{ backgroundColor: '#DC2626', color: '#FFFFFF' }}
              className="px-5 py-2 rounded-xl text-xs font-extrabold hover:opacity-95 transition cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>

        {/* Provisioned User Accounts & Password Resets Directory (Owner / Admin) */}
        {isSovereign && (
          <div
            className="rounded-3xl p-4 sm:p-5 space-y-4 bg-white"
            style={{ border: '1.5px solid #FECACA', borderTop: '4px solid #DC2626' }}
          >
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3" style={{ borderBottom: '1px solid #FEE2E2' }}>
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: '#FEF2F2', color: '#DC2626', border: '1px solid #FECACA' }}
                >
                  <i className="fa-solid fa-users-gear text-sm"></i>
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 whitespace-nowrap">
                    Provisioned User Accounts &amp; Password Resets
                  </h3>
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0"
                    style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                  >
                    {filteredUsers.length} of {mergedUsers.length}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div
                  className="flex items-center gap-2 rounded-xl text-xs text-slate-900"
                  style={{ backgroundColor: '#FFFBFB', border: '1px solid #FECACA', padding: '0 10px', width: '185px' }}
                >
                  <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs shrink-0" aria-hidden="true"></i>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search user..."
                    className="w-full bg-transparent text-xs text-slate-900 focus:outline-none"
                    style={{ border: 'none', boxShadow: 'none', padding: '6px 0', outline: 'none' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => openModal && openModal('addEmployeeModal')}
                  style={{ background: 'linear-gradient(135deg, #DC2626, #B91C1C)', color: '#FFFFFF', border: '1px solid #B91C1C' }}
                  className="px-3 py-1.5 rounded-xl hover:opacity-95 text-xs font-bold transition shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <i className="fa-solid fa-user-plus text-xs"></i>
                  <span>+ Add &amp; Provision</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="text-xs uppercase font-bold" style={{ backgroundColor: '#FEF2F2', color: '#991B1B', borderBottom: '1px solid #FECACA' }}>
                    <th className="py-2.5 px-3 whitespace-nowrap">Employee Name</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Mobile (Login ID)</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Role</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Location</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan="6" className="py-6 text-center text-slate-400 text-xs">
                        No provisioned users matched your search.
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map(u => {
                      const rowKey = u.phone || u.id || u.empKey;
                      const isRevealed = revealedPasswordKeys[rowKey] !== false;
                      const isProvisioned = u.isProvisioned !== false;
                      const displayPassword = isProvisioned
                        ? (u.adminVisiblePassword || (u.mustChangePassword ? u.phone : 'Custom'))
                        : '';
                      const isCustomHidden = isProvisioned && !u.adminVisiblePassword && !u.mustChangePassword;
                      const isPendingSync = isProvisioned && u.mustChangePassword;
                      const isResetting = resettingUserPhone === u.phone;

                      return (
                        <tr key={rowKey} className="hover:bg-slate-50 transition-colors">
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={() => openUnifiedProfileModal(u)}
                              className="text-left group cursor-pointer"
                              title="Open profile & password settings"
                            >
                              <div className="font-bold text-slate-900 group-hover:text-red-700 transition-colors">
                                {u.name}
                              </div>
                              <div className="text-xs text-slate-400">{u.dept || 'General'} &bull; #{u.punch || '—'}</div>
                            </button>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-700">{u.phone || '—'}</td>
                          <td className="py-2.5 px-3">
                            <span className="px-2 py-0.5 rounded text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {u.role || 'Employee'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600">{u.location || 'HQ'}</td>
                          <td className="py-2.5 px-3">
                            {!u.phone ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-500">
                                No Mobile
                              </span>
                            ) : !isProvisioned ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold"
                                style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                              >
                                Not Provisioned
                              </span>
                            ) : isPendingSync ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                                Default (Phone)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                                Custom Set
                              </span>
                            )}
                            {u.phone && !isProvisioned && (
                              <div className="text-[11px] text-slate-400 mt-1">
                                No login account yet
                              </div>
                            )}
                            {u.phone && isProvisioned && (
                              <div className="flex items-center gap-1.5 mt-1">
                                <span className="text-xs text-slate-400">Pass:</span>
                                <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-xs">
                                  {isRevealed ? displayPassword : (isCustomHidden ? '••••••' : '••••••••')}
                                </code>
                                <button
                                  type="button"
                                  onClick={() => setRevealedPasswordKeys(prev => ({ ...prev, [rowKey]: !prev[rowKey] }))}
                                  className="text-slate-400 hover:text-indigo-500 transition cursor-pointer"
                                  title={isRevealed ? 'Hide Password' : 'Reveal Password'}
                                >
                                  <i className={`fa-solid ${isRevealed ? 'fa-eye-slash' : 'fa-eye'} text-xs`}></i>
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {u.phone ? (
                              <button
                                type="button"
                                disabled={isResetting}
                                onClick={() => openUnifiedProfileModal(u)}
                                style={{ backgroundColor: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' }}
                                className="px-2.5 py-1 rounded-lg hover:opacity-90 text-xs font-bold transition inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                title={isProvisioned ? 'Open Employee Profile to view or change password' : 'Open Employee Profile to create login account'}
                              >
                                <i className={`fa-solid ${isResetting ? 'fa-spinner fa-spin' : (isProvisioned ? 'fa-key' : 'fa-user-plus')} text-xs`}></i>
                                <span>{isResetting ? 'Saving...' : (isProvisioned ? 'Change Password' : 'Create Login')}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openUnifiedProfileModal(u)}
                                style={{ backgroundColor: '#FFF5F5', color: '#B91C1C', border: '1px solid #FECACA' }}
                                className="px-2.5 py-1 rounded-lg hover:bg-red-50 text-xs font-bold transition inline-flex items-center gap-1 cursor-pointer"
                              >
                                <i className="fa-solid fa-plus text-xs"></i>
                                <span>Assign Mobile</span>
                              </button>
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
        )}

        {passwordModalUser && (
          <ModalPortal>
          <div
            style={{ zIndex: 9999 }}
            className="fixed inset-0 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => !resettingUserPhone && setPasswordModalUser(null)}
          >
            <div
              className="w-full max-w-md bg-white rounded-2xl border border-red-200 border-t-4 border-t-red-600 shadow-2xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                    <i className="fa-solid fa-key text-sm"></i>
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900">
                      Manage Password &mdash; {passwordModalUser.name}
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Mobile (Default Password): <span className="font-bold text-slate-700">{passwordModalUser.phone}</span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setPasswordModalUser(null)}
                  className="w-7 h-7 rounded-lg bg-red-50 text-red-700 hover:bg-red-100 flex items-center justify-center cursor-pointer"
                >
                  <i className="fa-solid fa-xmark text-xs"></i>
                </button>
              </div>

              {passwordModalError && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                  {passwordModalError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Set Custom Password (min 4 chars)
                </label>
                <input
                  type="text"
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  placeholder="Enter new custom password..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-red-100">
                <button
                  type="button"
                  disabled={Boolean(resettingUserPhone)}
                  onClick={() => handleAdminUpdatePassword(passwordModalUser, '')}
                  className="px-3 py-2 rounded-xl text-xs font-bold cursor-pointer hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}
                >
                  Reset to Default ({passwordModalUser.phone})
                </button>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    disabled={Boolean(resettingUserPhone)}
                    onClick={() => setPasswordModalUser(null)}
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(resettingUserPhone) || !newPasswordInput.trim()}
                    onClick={() => handleAdminUpdatePassword(passwordModalUser, newPasswordInput)}
                    className="px-4 py-2 rounded-xl text-xs font-extrabold text-white cursor-pointer hover:opacity-95 disabled:opacity-50"
                    style={{ backgroundColor: '#DC2626' }}
                  >
                    {resettingUserPhone ? 'Saving...' : 'Save Custom Password'}
                  </button>
                </div>
              </div>
            </div>
          </div>
          </ModalPortal>
        )}
      </div>
    </div>
  );
}
